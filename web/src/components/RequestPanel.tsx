"use client";

import { useId, useState } from "react";
import { api, type Signer } from "@/lib/api";
import { TOKENS, type Token } from "@/lib/config";
import type { Contact } from "@/lib/contacts";
import { formatAmount, initials, shortAddress, toStroops } from "@/lib/format";
import { isAccountAddress } from "@/lib/stellar";
import { useRecipient, type Balances } from "./SendPanel";

/**
 * Ask someone for money, or split a bill between several people. Each
 * person gets a request they can pay (with the usual undo window) or
 * decline.
 */
export function RequestPanel({
  me,
  contacts,
  balances,
  nameOf,
  onStart,
  onDone,
  onError,
}: {
  me: Signer;
  contacts: Contact[];
  balances: Balances | null;
  nameOf: (address: string) => string;
  onStart: () => void;
  onDone: (text: string, hash: string) => void;
  onError: (message: string) => void;
}) {
  const ids = { who: useId(), amount: useId(), memo: useId(), me: useId() };
  const [split, setSplit] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [amount, setAmount] = useState("");
  const [code, setCode] = useState<Token["code"] | null>(null);
  const [memo, setMemo] = useState("");
  const [includeMe, setIncludeMe] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const tokenCode: Token["code"] = code ?? ((balances?.USDC ?? BigInt(0)) > BigInt(0) ? "USDC" : "XLM");
  const token = TOKENS.find((t) => t.code === tokenCode)!;
  const others = contacts.filter((c) => c.address !== me.address);
  const typedWho = useRecipient(typed);
  const typedOk = isAccountAddress(typedWho.address) && typedWho.address !== me.address;

  // Everyone this request goes to.
  const payers = split
    ? [...new Set([...picked, ...(typedOk ? [typedWho.address] : [])])]
    : typedOk
      ? [typedWho.address]
      : picked.slice(0, 1);

  const total = toStroops(amount);
  const shares = payers.length + (split && includeMe ? 1 : 0);
  const each = total !== null && shares > 0 ? total / BigInt(shares) : null;
  const canAsk = payers.length > 0 && each !== null && each > BigInt(0) && busy === null;

  function pick(address: string) {
    setTyped("");
    if (!split) {
      setPicked([address]);
      return;
    }
    setPicked((p) => (p.includes(address) ? p.filter((a) => a !== address) : [...p, address]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canAsk || each === null) return;
    onStart();
    let last = "";
    try {
      // One at a time: each request is its own transaction from the same account.
      for (const [n, payer] of payers.entries()) {
        setBusy(payers.length > 1 ? `Asking ${n + 1} of ${payers.length}…` : "Sending the request…");
        const r = await api.request(me, token, payer, each, memo.trim());
        last = r.hash;
      }
      const sum = `${formatAmount(each)} ${tokenCode}`;
      onDone(
        payers.length === 1
          ? `Asked ${nameOf(payers[0])} for ${sum}. They'll see it next time they open Undo.`
          : `Split sent. ${payers.length} people were each asked for ${sum}.`,
        last,
      );
      setAmount("");
      setMemo("");
      setPicked([]);
      setTyped("");
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const label = busy
    ? busy
    : each === null || payers.length === 0
      ? split
        ? "Split the bill"
        : "Ask for money"
      : payers.length === 1 && !split
        ? `Ask ${nameOf(payers[0])} for ${formatAmount(each)} ${tokenCode}`
        : `Ask ${payers.length} ${payers.length === 1 ? "person" : "people"} for ${formatAmount(each)} ${tokenCode} each`;

  return (
    <form className="send" onSubmit={submit} aria-labelledby="ask-title" noValidate>
      <h2 id="ask-title" className="panel-title">
        Request money
      </h2>

      <div className="modes modes--slim" role="radiogroup" aria-label="Request from">
        <label className={`mode${!split ? " mode--on" : ""}`}>
          <input
            type="radio"
            name="split"
            checked={!split}
            onChange={() => {
              setSplit(false);
              setPicked((p) => p.slice(0, 1));
            }}
          />
          <span className="mode__title">One person</span>
        </label>
        <label className={`mode${split ? " mode--on" : ""}`}>
          <input type="radio" name="split" checked={split} onChange={() => setSplit(true)} />
          <span className="mode__title">Split a bill</span>
        </label>
      </div>

      <div className="field">
        <label htmlFor={ids.who}>{split ? "Split with" : "From"}</label>
        {others.length > 0 ? (
          <div className="people" role="group" aria-label="Your contacts">
            {others.map((c) => {
              const on = payers.includes(c.address);
              return (
                <button
                  type="button"
                  key={c.address}
                  className={`person${on ? " person--on" : ""}`}
                  aria-pressed={on}
                  onClick={() => pick(c.address)}
                >
                  <span className="avatar" aria-hidden="true">
                    {initials(c.name)}
                  </span>
                  {c.name}
                </button>
              );
            })}
          </div>
        ) : null}
        <input
          id={ids.who}
          className="input input--address"
          placeholder={split ? "Add someone else: @username or address" : "@username or a Stellar address"}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            if (!split) setPicked([]);
          }}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
        />
        <p className="field__help" aria-live="polite">
          {typed.trim() === ""
            ? " "
            : typedWho.looking
              ? `Looking up @${typedWho.handle}…`
              : typedWho.missing
                ? `Nobody has claimed @${typedWho.handle} yet.`
                : typedOk
                  ? `${nameOf(typedWho.address) === shortAddress(typedWho.address) && typedWho.handle ? `@${typedWho.handle}` : nameOf(typedWho.address)} will get the request.`
                  : "Type @ and a username, or paste a Stellar address."}
        </p>
      </div>

      <div className="field">
        <div className="field__label-row">
          <label htmlFor={ids.amount}>{split ? "Total bill" : "Amount"}</label>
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
          />
          <span className="amount__unit">{tokenCode}</span>
        </div>
        {split ? (
          <label className="check-row" htmlFor={ids.me}>
            <input id={ids.me} type="checkbox" checked={includeMe} onChange={(e) => setIncludeMe(e.target.checked)} />
            I&apos;m paying a share too
          </label>
        ) : null}
        <p className="field__help">
          {split && each !== null && shares > 0 && payers.length > 0
            ? `${shares} ${shares === 1 ? "share" : "shares"} of ${formatAmount(each)} ${tokenCode}.${includeMe ? " Yours stays with you." : ""}`
            : " "}
        </p>
      </div>

      <div className="field">
        <label htmlFor={ids.memo}>
          What it&apos;s for <span className="quiet">(optional)</span>
        </label>
        <input
          id={ids.memo}
          className="input"
          maxLength={64}
          placeholder={split ? "Dinner at Yellow Chilli" : "Rent, half"}
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
        />
      </div>

      <button className="btn send__go" type="submit" disabled={!canAsk}>
        {label}
      </button>
      <p className="field__help send__fine">
        They choose whether to pay. When they do, it reaches you with the usual undo window on their side.
      </p>
    </form>
  );
}
