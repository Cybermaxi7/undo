"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { api, type Signer, type Standing } from "@/lib/api";
import { HOLDS, TOKENS, type Token } from "@/lib/config";
import type { Contact, PaymentRequest } from "@/lib/contacts";
import { formatAmount, formatBalance, holdLabel, initials, shortAddress, toStroops } from "@/lib/format";
import { isAccountAddress } from "@/lib/stellar";

export type Balances = Partial<Record<Token["code"], bigint>>;

interface Check {
  address: string;
  token: Token["code"];
  trusted: boolean;
  sent: number;
  undoneByMe: number;
  standing: Standing;
  /** Can the recipient hold the chosen token? */
  receives: boolean;
}

/** Is this account one other people keep pulling money back from? */
export function isFlagged(s: Standing): boolean {
  return s.undoers >= 2 && s.undoers * 2 >= s.senders;
}

export function SendPanel({
  me,
  contacts,
  balances,
  nameOf,
  prefill,
  onSent,
  onError,
  onTrustChanged,
  onSaveContact,
  version,
}: {
  me: Signer;
  contacts: Contact[];
  balances: Balances | null;
  nameOf: (address: string) => string;
  /** From a payment link or QR code. */
  prefill?: PaymentRequest | null;
  onSent: (r: { hash: string; id: number; instant: boolean; to: string; amount: bigint; token: Token }) => void;
  onError: (message: string) => void;
  onTrustChanged: (contact: string, trusted: boolean, hash: string) => void;
  onSaveContact: (contact: Contact) => void;
  /** Changes whenever payments change, so the recipient check stays current. */
  version: number;
}) {
  const ids = {
    to: useId(),
    amount: useId(),
    memo: useId(),
    hold: useId(),
    check: useId(),
    save: useId(),
  };
  const [to, setTo] = useState(prefill?.to ?? "");
  const [amount, setAmount] = useState(prefill?.amount ?? "");
  const [code, setCode] = useState<Token["code"] | null>(
    prefill?.token === "XLM" || prefill?.token === "USDC" ? prefill.token : null,
  );
  const [hold, setHold] = useState<number>(600);
  const [memo, setMemo] = useState("");
  const [saveName, setSaveName] = useState(prefill?.name ?? "");
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState<"send" | "trust" | null>(null);

  // A payment link or QR code can arrive after the form is on screen.
  useEffect(() => {
    if (!prefill) return;
    setTo(prefill.to);
    if (prefill.amount) setAmount(prefill.amount);
    if (prefill.token === "XLM" || prefill.token === "USDC") setCode(prefill.token);
    if (prefill.name) setSaveName(prefill.name);
  }, [prefill]);

  // Default to dollars when the account has any, otherwise lumens.
  const usdcBalance = balances?.USDC ?? BigInt(0);
  const tokenCode: Token["code"] = code ?? (usdcBalance > BigInt(0) ? "USDC" : "XLM");
  const token = TOKENS.find((t) => t.code === tokenCode)!;
  const balance = balances ? (balances[tokenCode] ?? BigInt(0)) : null;

  const target = to.trim();
  const validTarget = isAccountAddress(target) && target !== me.address;
  const stroops = toStroops(amount);
  const others = contacts.filter((c) => c.address !== me.address);
  const isContact = others.some((c) => c.address === target);

  // Look the recipient up whenever it, the token or the payments change.
  useEffect(() => {
    if (!validTarget) {
      setCheck(null);
      return;
    }
    let live = true;
    setCheck((c) => (c && c.address === target && c.token === tokenCode ? c : null));
    Promise.all([
      api.isTrusted(me.address, target),
      api.historyWith(me.address, target),
      api.standing(target),
      api.canHold(token, target),
    ])
      .then(([trusted, h, standing, receives]) => {
        if (live)
          setCheck({
            address: target,
            token: tokenCode,
            trusted,
            sent: h.sent,
            undoneByMe: h.undone,
            standing,
            receives,
          });
      })
      .catch(() => live && setCheck(null));
    return () => {
      live = false;
    };
  }, [target, validTarget, me.address, version, token, tokenCode]);

  const known = check !== null && check.address === target && check.token === tokenCode;
  const trusted = known && check.trusted;
  const receives = !known || check.receives;
  const name = validTarget ? nameOf(target) : "";
  const tooMuch = stroops !== null && balance !== null && stroops > balance;
  const canSend = validTarget && stroops !== null && !tooMuch && busy === null && known && receives;

  const buttonLabel = useMemo(() => {
    if (busy === "send") return trusted ? "Sending…" : "Putting it in the air…";
    if (!validTarget || stroops === null) return "Send";
    if (!receives) return `${name} can't receive ${tokenCode} yet`;
    return trusted
      ? `Send ${formatAmount(stroops)} ${tokenCode} now`
      : `Send ${formatAmount(stroops)} ${tokenCode} with ${holdLabel(hold)} to undo`;
  }, [busy, trusted, validTarget, stroops, hold, receives, name, tokenCode]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSend || stroops === null) return;
    setBusy("send");
    try {
      const r = await api.send(me, token, target, stroops, trusted ? 0 : hold, memo.trim());
      onSent({ ...r, instant: Boolean(trusted), to: target, amount: stroops, token });
      setAmount("");
      setMemo("");
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function toggleTrust() {
    if (!check) return;
    setBusy("trust");
    try {
      const next = !check.trusted;
      const r = await api.setTrusted(me, check.address, next);
      setCheck({ ...check, trusted: next });
      onTrustChanged(check.address, next, r.hash);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function save(e: React.FormEvent | React.MouseEvent) {
    e.preventDefault();
    if (!saveName.trim() || !validTarget) return;
    onSaveContact({ address: target, name: saveName.trim() });
    setSaveName("");
  }

  return (
    <form className="send" onSubmit={submit} aria-labelledby="send-title" noValidate>
      <h2 id="send-title" className="panel-title">
        Send money
      </h2>

      <div className="field">
        <label htmlFor={ids.to}>To</label>
        {others.length > 0 ? (
          <div className="people" role="group" aria-label="Your contacts">
            {others.map((c) => (
              <button
                type="button"
                key={c.address}
                className={`person${target === c.address ? " person--on" : ""}`}
                aria-pressed={target === c.address}
                onClick={() => setTo(c.address)}
              >
                <span className="avatar" aria-hidden="true">
                  {initials(c.name)}
                </span>
                {c.name}
              </button>
            ))}
          </div>
        ) : null}
        <input
          id={ids.to}
          className="input input--address"
          placeholder="Paste a Stellar address (starts with G)"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          aria-describedby={ids.check}
          aria-invalid={target !== "" && !validTarget}
        />
      </div>

      {validTarget && !isContact ? (
        <div className="save-contact">
          <label htmlFor={ids.save}>Save this address as</label>
          <div className="save-contact__row">
            <input
              id={ids.save}
              className="input"
              placeholder="A name, e.g. Landlord"
              maxLength={40}
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") save(e as unknown as React.FormEvent);
              }}
            />
            <button type="button" className="btn btn--small btn--ghost" onClick={save} disabled={!saveName.trim()}>
              Save contact
            </button>
          </div>
        </div>
      ) : null}

      <div id={ids.check} className="check" aria-live="polite">
        {target === "" ? null : !isAccountAddress(target) ? (
          <p className="check__line">That isn&apos;t a Stellar account address yet.</p>
        ) : target === me.address ? (
          <p className="check__line">That&apos;s your own account.</p>
        ) : !known ? (
          <p className="check__line quiet">Checking {shortAddress(target)}…</p>
        ) : (
          <Verdict
            check={check}
            name={name}
            tokenCode={tokenCode}
            busy={busy === "trust"}
            onToggleTrust={toggleTrust}
          />
        )}
      </div>

      <div className="field">
        <div className="field__label-row">
          <label htmlFor={ids.amount}>Amount</label>
          <div className="tokens" role="radiogroup" aria-label="Currency">
            {TOKENS.map((t) => (
              <button
                type="button"
                role="radio"
                key={t.code}
                aria-checked={t.code === tokenCode}
                className={`token${t.code === tokenCode ? " token--on" : ""}`}
                onClick={() => setCode(t.code)}
              >
                {t.code}
              </button>
            ))}
          </div>
        </div>
        <div className="amount">
          <input
            id={ids.amount}
            className="input amount__input money"
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
            aria-invalid={tooMuch}
          />
          <span className="amount__unit">{tokenCode}</span>
        </div>
        <p className="field__help">
          {tooMuch
            ? "That's more than you have."
            : balance !== null
              ? `You have ${formatBalance(balance)} ${tokenCode}.`
              : " "}
        </p>
      </div>

      <fieldset className="field holds" disabled={trusted} aria-describedby={ids.hold}>
        <legend>Time to undo</legend>
        <div className="holds__row">
          {HOLDS.map((h) => (
            <label key={h.seconds} className={`hold${hold === h.seconds && !trusted ? " hold--on" : ""}`}>
              <input
                type="radio"
                name="hold"
                value={h.seconds}
                checked={hold === h.seconds}
                onChange={() => setHold(h.seconds)}
              />
              {h.label}
            </label>
          ))}
        </div>
        <p id={ids.hold} className="field__help">
          {trusted
            ? `${name} is trusted, so there's no window. The money lands at once.`
            : "How long you can take it back. After that it lands for good."}
        </p>
      </fieldset>

      <div className="field">
        <label htmlFor={ids.memo}>
          Note <span className="quiet">(optional)</span>
        </label>
        <input
          id={ids.memo}
          className="input"
          maxLength={64}
          placeholder="What it's for"
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
        />
      </div>

      <button className="btn send__go" type="submit" disabled={!canSend}>
        {buttonLabel}
      </button>
    </form>
  );
}

function Verdict({
  check,
  name,
  tokenCode,
  busy,
  onToggleTrust,
}: {
  check: Check;
  name: string;
  tokenCode: string;
  busy: boolean;
  onToggleTrust: () => void;
}) {
  const s = check.standing;
  const flagged = isFlagged(s);

  return (
    <div className={`verdict${flagged ? " verdict--flag" : ""}${check.trusted ? " verdict--trusted" : ""}`}>
      {flagged ? (
        <p className="verdict__head">
          <strong>
            {s.undoers} of the {s.senders} people
          </strong>{" "}
          who paid this account took their money back.
        </p>
      ) : null}
      {!check.receives ? (
        <p className="verdict__line verdict__line--stop">
          This account hasn&apos;t turned on {tokenCode}, so it can&apos;t receive it. Send XLM instead, or ask{" "}
          {name} to turn {tokenCode} on.
        </p>
      ) : null}
      <p className="verdict__line">
        {check.trusted
          ? `${name} is trusted. Payments land instantly and can't be undone.`
          : check.sent === 0
            ? `You've never paid ${name}.`
            : `You've paid ${name} ${check.sent} time${check.sent === 1 ? "" : "s"}${
                check.undoneByMe ? `, and took ${check.undoneByMe} back` : ""
              }.`}
        {!flagged && !check.trusted && s.senders > 0
          ? ` ${s.senders} ${s.senders === 1 ? "person has" : "people have"} paid this account through Undo${
              s.undoers ? `; ${s.undoers} took money back` : ""
            }.`
          : ""}
        {s.returned > 0 && !flagged
          ? ` They've sent back ${s.returned} payment${s.returned === 1 ? "" : "s"} that weren't theirs.`
          : ""}
      </p>
      {!flagged || check.trusted ? (
        <button type="button" className="link-button verdict__trust" onClick={onToggleTrust} disabled={busy}>
          {busy ? "Saving…" : check.trusted ? `Stop trusting ${name}` : `Trust ${name} from now on`}
        </button>
      ) : null}
    </div>
  );
}
