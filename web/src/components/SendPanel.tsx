"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { api, type Signer, type Standing } from "@/lib/api";
import { DEADLINES, HOLDS, REPEATS, TOKENS, type Token } from "@/lib/config";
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

export type Sent = {
  hash: string;
  kind: "now" | "held" | "protected" | "schedule";
  to: string;
  amount: bigint;
  token: Token;
  every?: number;
  count?: number;
};

/** Normalise "@Ada_Shoes " to "ada_shoes", or null if it isn't a username. */
export function asHandle(text: string): string | null {
  const t = text.trim();
  if (!t.startsWith("@")) return null;
  const h = t.slice(1).toLowerCase();
  return /^[a-z0-9_]{3,20}$/.test(h) ? h : null;
}

/** Turn "@name" into an address. Plain addresses pass straight through. */
export function useRecipient(text: string) {
  const handle = asHandle(text);
  const [found, setFound] = useState<{ handle: string; address: string | null } | null>(null);
  useEffect(() => {
    if (!handle) return;
    let live = true;
    const t = setTimeout(() => {
      api
        .resolveName(handle)
        .then((address) => live && setFound({ handle, address }))
        .catch(() => live && setFound({ handle, address: null }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [handle]);
  if (!handle) return { address: text.trim(), handle: null, looking: false, missing: false };
  const done = found?.handle === handle;
  return {
    address: done && found.address ? found.address : "",
    handle,
    looking: !done,
    missing: done && !found.address,
  };
}

const SWAP_SLACK = BigInt(102); // pay up to 2% more than the quote
const XLM_KEEP = BigInt(5) * BigInt(10_000_000); // leave some lumens for fees and reserves

export function SendPanel({
  me,
  contacts,
  balances,
  nameOf,
  prefill,
  referee,
  onStart,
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
  /** Who settles disputes on protected purchases. Empty turns protection off. */
  referee: string;
  onStart: () => void;
  onSent: (r: Sent) => void;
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
    count: useId(),
  };
  const [to, setTo] = useState(prefill?.to ?? "");
  const [amount, setAmount] = useState(prefill?.amount ?? "");
  const [code, setCode] = useState<Token["code"] | null>(
    prefill?.token === "XLM" || prefill?.token === "USDC" ? prefill.token : null,
  );
  const [mode, setMode] = useState<"undo" | "protect">("undo");
  const [hold, setHold] = useState<number>(600);
  const [deadline, setDeadline] = useState<number>(86400);
  const [every, setEvery] = useState<number>(0);
  const [count, setCount] = useState("3");
  const [memo, setMemo] = useState("");
  const [saveName, setSaveName] = useState(prefill?.name ?? "");
  const [check, setCheck] = useState<Check | null>(null);
  const [quote, setQuote] = useState<{ missing: bigint; xlm: bigint | null } | null>(null);
  const [busy, setBusy] = useState<"send" | "swap" | "trust" | null>(null);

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
  const xlmBalance = balances?.XLM ?? BigInt(0);
  const tokenCode: Token["code"] = code ?? (usdcBalance > BigInt(0) ? "USDC" : "XLM");
  const token = TOKENS.find((t) => t.code === tokenCode)!;
  const balance = balances ? (balances[tokenCode] ?? BigInt(0)) : null;

  const recipient = useRecipient(to);
  const target = recipient.address;
  const validTarget = isAccountAddress(target) && target !== me.address;
  const stroops = toStroops(amount);
  const others = contacts.filter((c) => c.address !== me.address);
  const isContact = others.some((c) => c.address === target);
  const repeating = mode === "undo" && every > 0;
  const times = Math.max(1, Math.min(120, Number.parseInt(count, 10) || 0));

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
  // Trust skips the undo window. A protected purchase is held whoever it's to.
  const instant = trusted && mode === "undo";
  const receives = !known || check.receives;
  const name = validTarget ? nameOf(target) : "";
  // A schedule only takes out the first instalment now; the rest is drawn as each falls due.
  const tooMuch = stroops !== null && balance !== null && stroops > balance;

  // Short on dollars but holding lumens? Buy the difference on Stellar's exchange first.
  const missing = tooMuch && tokenCode === "USDC" && !repeating && stroops !== null ? stroops - usdcBalance : null;
  useEffect(() => {
    if (missing === null) {
      setQuote(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api
        .quoteXlmFor(token, missing)
        .then((xlm) => live && setQuote({ missing, xlm }))
        .catch(() => live && setQuote({ missing, xlm: null }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [missing, token]);
  const quoted = quote !== null && missing !== null && quote.missing === missing ? quote.xlm : null;
  const maxXlm = quoted !== null ? (quoted * SWAP_SLACK) / BigInt(100) : null;
  const canSwap = maxXlm !== null && maxXlm + XLM_KEEP <= xlmBalance;
  const short = tooMuch && !canSwap;

  const scheduleHold = Math.min(hold, Math.max(30, Math.floor(every / 2)));
  const canSend = validTarget && stroops !== null && !short && busy === null && known && receives && (mode === "undo" || referee !== "");

  const buttonLabel = useMemo(() => {
    if (busy === "swap") return `Swapping lumens for ${tokenCode}…`;
    if (busy === "send") return instant ? "Sending…" : repeating ? "Setting it up…" : "Putting it in the air…";
    if (!validTarget || stroops === null) return "Send";
    if (!receives) return `${name} can't receive ${tokenCode} yet`;
    const sum = `${formatAmount(stroops)} ${tokenCode}`;
    const lead = canSwap && tooMuch ? `Swap about ${formatBalance(quoted!)} XLM and send ${sum}` : `Send ${sum}`;
    if (mode === "protect") return `${lead}, held until it arrives`;
    if (repeating) {
      const label = REPEATS.find((r) => r.seconds === every)?.label.toLowerCase() ?? "";
      return `Send ${sum} ${label}, ${times} time${times === 1 ? "" : "s"}`;
    }
    return instant ? `${lead} now` : `${lead} with ${holdLabel(hold)} to undo`;
  }, [busy, instant, validTarget, stroops, hold, receives, name, tokenCode, mode, repeating, every, times, canSwap, tooMuch, quoted]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSend || stroops === null) return;
    onStart();
    try {
      if (tooMuch && canSwap && missing !== null && maxXlm !== null) {
        setBusy("swap");
        await api.buyExact(me, token, missing, maxXlm);
      }
      setBusy("send");
      const note = memo.trim();
      let r: Sent;
      if (mode === "protect") {
        const res = await api.sendProtected(me, token, target, stroops, deadline, referee, note);
        r = { hash: res.hash, kind: "protected", to: target, amount: stroops, token };
      } else if (repeating) {
        const res = await api.schedule(me, token, target, stroops, every, times, scheduleHold, note);
        r = { hash: res.hash, kind: "schedule", to: target, amount: stroops, token, every, count: times };
      } else {
        const res = await api.send(me, token, target, stroops, instant ? 0 : hold, note);
        r = { hash: res.hash, kind: instant ? "now" : "held", to: target, amount: stroops, token };
      }
      onSent(r);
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
          placeholder="@username or a Stellar address"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          aria-describedby={ids.check}
          aria-invalid={to.trim() !== "" && !recipient.looking && !validTarget}
        />
      </div>

      {validTarget && !isContact ? (
        <div className="save-contact">
          <label htmlFor={ids.save}>Save this {recipient.handle ? "person" : "address"} as</label>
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
        {to.trim() === "" ? null : recipient.handle && recipient.looking ? (
          <p className="check__line quiet">Looking up @{recipient.handle}…</p>
        ) : recipient.missing ? (
          <p className="check__line">Nobody has claimed @{recipient.handle} yet.</p>
        ) : !recipient.handle && to.trim().startsWith("@") ? (
          <p className="check__line">Usernames are 3 to 20 letters, numbers or _.</p>
        ) : !isAccountAddress(target) ? (
          <p className="check__line">Type @ and a username, or paste a Stellar address (it starts with G).</p>
        ) : target === me.address ? (
          <p className="check__line">That&apos;s your own account.</p>
        ) : !known ? (
          <p className="check__line quiet">Checking {recipient.handle ? `@${recipient.handle}` : shortAddress(target)}…</p>
        ) : (
          <>
            {recipient.handle ? (
              <p className="check__line quiet">
                @{recipient.handle} is {shortAddress(target)}
              </p>
            ) : null}
            <Verdict
              check={check}
              name={name}
              tokenCode={tokenCode}
              busy={busy === "trust"}
              onToggleTrust={toggleTrust}
            />
          </>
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
            aria-invalid={short}
          />
          <span className="amount__unit">{tokenCode}</span>
        </div>
        <p className="field__help">
          {!tooMuch
            ? balance !== null
              ? `You have ${formatBalance(balance)} ${tokenCode}.`
              : " "
            : canSwap
              ? `You have ${formatBalance(usdcBalance)} USDC. We'll swap about ${formatBalance(quoted!)} of your XLM for the other ${formatAmount(missing!)} USDC first. ${name || "They"} still receive${name ? "s" : ""} USDC.`
              : missing !== null && quote === null
                ? "That's more USDC than you have. Checking what it costs in XLM…"
                : repeating
                  ? "You need enough for the first payment now."
                  : "That's more than you have."}
        </p>
      </div>

      <fieldset className="field">
        <legend>How it&apos;s held</legend>
        <div className="modes" role="radiogroup" aria-label="How it's held">
          <label className={`mode${mode === "undo" ? " mode--on" : ""}`}>
            <input type="radio" name="mode" checked={mode === "undo"} onChange={() => setMode("undo")} />
            <span className="mode__title">Undo window</span>
            <span className="mode__text">Take it back for a while, then it lands.</span>
          </label>
          <label className={`mode mode--protect${mode === "protect" ? " mode--on" : ""}${referee ? "" : " mode--off"}`}>
            <input
              type="radio"
              name="mode"
              checked={mode === "protect"}
              disabled={!referee}
              onChange={() => setMode("protect")}
            />
            <span className="mode__title">Until it arrives</span>
            <span className="mode__text">
              {referee ? "For buying things. The seller is paid when you say you got it." : "Needs a referee: someone other than you and the seller. Undo Help plays this part for the test people."}
            </span>
          </label>
        </div>
      </fieldset>

      {mode === "undo" ? (
        <>
          <fieldset className="field holds" disabled={instant} aria-describedby={ids.hold}>
            <legend>Time to undo</legend>
            <div className="holds__row">
              {HOLDS.map((h) => (
                <label key={h.seconds} className={`hold${hold === h.seconds && !instant ? " hold--on" : ""}`}>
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
              {instant
                ? `${name} is trusted, so there's no window. The money lands at once.`
                : repeating && scheduleHold < hold
                  ? `Each payment gets ${holdLabel(scheduleHold)} to undo, so it lands before the next one starts.`
                  : repeating
                    ? "Each payment gets its own window."
                    : "How long you can take it back. After that it lands for good."}
            </p>
          </fieldset>

          <fieldset className="field holds">
            <legend>Repeat</legend>
            <div className="holds__row holds__row--wrap">
              {REPEATS.map((r) => (
                <label key={r.seconds} className={`hold${every === r.seconds ? " hold--on" : ""}`}>
                  <input type="radio" name="every" checked={every === r.seconds} onChange={() => setEvery(r.seconds)} />
                  {r.label}
                </label>
              ))}
            </div>
            {repeating ? (
              <div className="times">
                <label htmlFor={ids.count}>How many payments</label>
                <input
                  id={ids.count}
                  className="input times__input"
                  inputMode="numeric"
                  value={count}
                  onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 3))}
                />
                <p className="field__help">
                  {stroops !== null
                    ? `${formatAmount(stroops * BigInt(times))} ${tokenCode} in all. The first goes now; stop it any time.`
                    : "The first goes now; stop it any time."}
                </p>
              </div>
            ) : null}
          </fieldset>
        </>
      ) : (
        <fieldset className="field holds">
          <legend>Wait for it until</legend>
          <div className="holds__row">
            {DEADLINES.map((d) => (
              <label key={d.seconds} className={`hold hold--blue${deadline === d.seconds ? " hold--on" : ""}`}>
                <input type="radio" name="deadline" checked={deadline === d.seconds} onChange={() => setDeadline(d.seconds)} />
                {d.label}
              </label>
            ))}
          </div>
          <p className="field__help">
            {name || "The seller"} can see the money is there but can&apos;t touch it. Press &ldquo;I got it&rdquo; and it&apos;s
            theirs. If nothing arrives, report a problem before the time is up and Undo Help decides. Say nothing and
            it&apos;s paid when the time runs out.
          </p>
        </fieldset>
      )}

      <div className="field">
        <label htmlFor={ids.memo}>
          Note <span className="quiet">(optional)</span>
        </label>
        <input
          id={ids.memo}
          className="input"
          maxLength={64}
          placeholder={mode === "protect" ? "What you're buying" : "What it's for"}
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
