"use client";

import { useEffect, useId, useState } from "react";
import { api, type Signer } from "@/lib/api";
import { REPEATS, TOKENS, type Token } from "@/lib/config";
import type { Contact } from "@/lib/contacts";
import { formatAmount, formatBalance, holdLabel, initials, toStroops } from "@/lib/format";
import { isAccountAddress } from "@/lib/stellar";
import { useRecipient, type Balances, type Sent } from "./SendPanel";

/** How often a payment can repeat. "Once" lives in the Send tab. */
const EVERY = REPEATS.filter((r) => r.seconds > 0);
/** Each instalment is a normal held payment; this is its undo window. */
const HOLD = 600;

/**
 * Repeating payments: pocket money every week, rent every month. Each
 * instalment is an ordinary Undo payment, so it still has its own undo window.
 */
export function RepeatPanel({
  me,
  contacts,
  balances,
  nameOf,
  onStart,
  onSent,
  onError,
}: {
  me: Signer;
  contacts: Contact[];
  balances: Balances | null;
  nameOf: (address: string) => string;
  onStart: () => void;
  onSent: (r: Sent) => void;
  onError: (message: string) => void;
}) {
  const ids = { to: useId(), amount: useId(), count: useId(), memo: useId() };
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [code, setCode] = useState<Token["code"] | null>(null);
  const [every, setEvery] = useState<number>(7 * 86400);
  const [count, setCount] = useState("4");
  const [memo, setMemo] = useState("");
  const [receives, setReceives] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const usdcBalance = balances?.USDC ?? BigInt(0);
  const tokenCode: Token["code"] = code ?? (usdcBalance > BigInt(0) ? "USDC" : "XLM");
  const token = TOKENS.find((t) => t.code === tokenCode)!;
  const balance = balances ? (balances[tokenCode] ?? BigInt(0)) : null;
  const recipient = useRecipient(to);
  const target = recipient.address;
  const valid = isAccountAddress(target) && target !== me.address;
  const stroops = toStroops(amount);
  const times = Math.max(1, Math.min(120, Number.parseInt(count, 10) || 0));
  // Each one must land before the next starts.
  const hold = Math.min(HOLD, Math.max(30, Math.floor(every / 2)));
  const others = contacts.filter((c) => c.address !== me.address);
  const tooMuch = stroops !== null && balance !== null && stroops > balance;
  const label = EVERY.find((r) => r.seconds === every)?.label.toLowerCase() ?? "";

  // Can they hold this currency at all?
  useEffect(() => {
    if (!valid) {
      setReceives(null);
      return;
    }
    let live = true;
    api
      .canHold(token, target)
      .then((ok) => live && setReceives(ok))
      .catch(() => live && setReceives(null));
    return () => {
      live = false;
    };
  }, [valid, target, token]);

  const canGo = valid && stroops !== null && !tooMuch && receives === true && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canGo || stroops === null) return;
    onStart();
    setBusy(true);
    try {
      const r = await api.schedule(me, token, target, stroops, every, times, hold, memo.trim());
      onSent({ hash: r.hash, kind: "schedule", to: target, amount: stroops, token, every, count: times });
      setAmount("");
      setMemo("");
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="send" onSubmit={submit} aria-labelledby="repeat-title" noValidate>
      <h2 id="repeat-title" className="panel-title">
        Repeating payment
      </h2>
      <p className="field__help panel-lede">
        Pocket money every week, rent every month. Each payment still gets {holdLabel(hold)} to undo, and you can stop
        the whole thing any time.
      </p>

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
        />
        <p className="field__help" aria-live="polite">
          {to.trim() === ""
            ? " "
            : recipient.looking
              ? `Looking up @${recipient.handle}…`
              : recipient.missing
                ? `Nobody has claimed @${recipient.handle} yet.`
                : !valid
                  ? "Type @ and a username, or paste a Stellar address."
                  : receives === false
                    ? `${nameOf(target)} can't receive ${tokenCode} yet. Try XLM.`
                    : `Paying ${nameOf(target)}.`}
        </p>
      </div>

      <div className="field">
        <div className="field__label-row">
          <label htmlFor={ids.amount}>Each payment</label>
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
            ? "You need enough for the first payment now."
            : balance !== null
              ? `You have ${formatBalance(balance)} ${tokenCode}.`
              : " "}
        </p>
      </div>

      <fieldset className="field holds">
        <legend>How often</legend>
        <div className="holds__row holds__row--two">
          {EVERY.map((r) => (
            <label key={r.seconds} className={`hold${every === r.seconds ? " hold--on" : ""}`}>
              <input type="radio" name="every" checked={every === r.seconds} onChange={() => setEvery(r.seconds)} />
              {r.label}
            </label>
          ))}
        </div>
        {every === 60 ? <p className="field__help">Every minute is there so you can watch it work.</p> : null}
      </fieldset>

      <div className="field times">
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
            ? `${formatAmount(stroops * BigInt(times))} ${tokenCode} in all. The first one goes now.`
            : "The first one goes now."}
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
          placeholder="Pocket money"
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
        />
      </div>

      <button className="btn send__go" type="submit" disabled={!canGo}>
        {busy
          ? "Setting it up…"
          : valid && stroops !== null
            ? `Send ${formatAmount(stroops)} ${tokenCode} ${label}, ${times} time${times === 1 ? "" : "s"}`
            : "Set it up"}
      </button>
    </form>
  );
}
