"use client";

import { useEffect, useId, useRef, useState } from "react";
import { api, IS_PREVIEW, type Signer } from "@/lib/api";
import { ANCHOR_DOMAIN, cashOutLimits, checkCashOut, describe, startCashOut, type Withdrawal, type WithdrawalStatus } from "@/lib/cashout";
import { TOKENS } from "@/lib/config";
import { formatBalance, toStroops } from "@/lib/format";

const USDC = TOKENS.find((t) => t.code === "USDC")!;
const DONE = new Set(["completed", "refunded", "expired", "error"]);

/**
 * Cash USDC out to a bank account through a Stellar anchor. The anchor
 * collects the bank details on its own page; Undo never sees them.
 */
export function CashOut({
  me,
  usdc,
  onChanged,
  onNotice,
}: {
  me: Signer;
  usdc: bigint;
  onChanged: () => void;
  onNotice: (n: { kind: "ok" | "error"; text: string; hash?: string }) => void;
}) {
  const amountId = useId();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [w, setW] = useState<Withdrawal | null>(null);
  const [state, setState] = useState<WithdrawalStatus | null>(null);
  const [blocked, setBlocked] = useState(false);
  const paying = useRef(false);
  const popup = useRef<Window | null>(null);

  const [limits, setLimits] = useState<{ min: number | null; max: number | null }>({ min: null, max: null });
  useEffect(() => {
    if (IS_PREVIEW) return;
    let live = true;
    cashOutLimits(USDC)
      .then((l) => live && setLimits(l))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const min = limits.min ?? 1;
  const max = limits.max;

  const stroops = toStroops(amount);
  const value = stroops === null ? null : Number(stroops) / 1e7;
  const tooMuch = stroops !== null && stroops > usdc;
  const overLimit = value !== null && max !== null && value > max;
  const underLimit = value !== null && value < min;
  const canStart = stroops !== null && !underLimit && !overLimit && !tooMuch && !busy && !w;

  async function start() {
    if (!canStart) return;
    // Open the window now, while the click still counts, so it isn't blocked.
    popup.current = IS_PREVIEW ? null : window.open("", "undo-anchor", "width=480,height=760");
    setBusy(true);
    setBlocked(false);
    try {
      const value = amount.replace(",", ".");
      const started = await startCashOut(me, USDC, value);
      setW(started);
      setState({ status: "incomplete" });
      if (popup.current && !popup.current.closed) popup.current.location.href = started.url;
      else setBlocked(true);
    } catch (e) {
      popup.current?.close();
      onNotice({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  // Follow the withdrawal. When the form is done, pay the anchor what it asked for.
  useEffect(() => {
    if (!w) return;
    let live = true;
    const t = setInterval(async () => {
      try {
        const s = await checkCashOut(w);
        if (!live) return;
        setState(s);
        if (s.status === "pending_user_transfer_start" && s.payTo && !paying.current) {
          paying.current = true;
          popup.current?.close();
          const r = await api.payAnchor(me, USDC, s.payTo, s.amount ?? amount, s.memo ?? null);
          onNotice({ kind: "ok", text: `Sent ${s.amount ?? amount} USDC to the bank partner.`, hash: r.hash });
          onChanged();
        }
        if (DONE.has(s.status)) {
          clearInterval(t);
          if (s.status === "completed") {
            const sent = Number(s.amount ?? amount);
            const out = Number(s.amountOut ?? sent);
            const fee = sent - out;
            onNotice({
              kind: "ok",
              text: `Cashed out ${sent.toFixed(2)} USDC. The bank partner is paying ${out.toFixed(2)} into your bank${fee > 0.004 ? ` after its ${fee.toFixed(2)} fee` : ""}.`,
            });
          }
        }
      } catch (e) {
        if (paying.current && live) {
          onNotice({ kind: "error", text: (e as Error).message });
          clearInterval(t);
        }
      }
    }, 3000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [w, me, amount, onChanged, onNotice]);

  function reset() {
    setW(null);
    setState(null);
    setAmount("");
    paying.current = false;
  }

  return (
    <div className="cashout">
      <p className="getpaid__test-title cashout__title">Cash out to a bank</p>
      {!w ? (
        <>
          <p className="field__help">
            Turn USDC into money in your bank account through a Stellar bank partner. You give your bank details on
            their page, not ours.
          </p>
          <div className="save-contact__row">
            <label htmlFor={amountId} className="visually-hidden">
              Amount of USDC to cash out
            </label>
            <input
              id={amountId}
              className="input"
              inputMode="decimal"
              placeholder="USDC amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
              aria-invalid={tooMuch}
            />
            <button className="btn btn--small" type="button" onClick={start} disabled={!canStart}>
              {busy ? "Connecting…" : "Cash out"}
            </button>
          </div>
          <p className="field__help">
            {tooMuch
              ? "That's more USDC than you have."
              : overLimit
                ? `The bank partner takes at most ${max} USDC at a time.`
                : underLimit
                  ? `The minimum is ${min} USDC.`
                  : `You have ${formatBalance(usdc)} USDC.${max !== null ? ` The bank partner takes ${min} to ${max} USDC at a time.` : ""}`}
          </p>
        </>
      ) : (
        <div className="cashout__live" aria-live="polite">
          <p className={`cashout__status${state?.status === "completed" ? " cashout__status--done" : ""}`}>
            {describe(state?.status ?? "incomplete")}
          </p>
          {state?.status === "incomplete" ? (
            <p className="field__help">
              {blocked ? "Your browser blocked the window. " : "Fill in the form in the window that opened. "}
              <a href={w.url} target="undo-anchor" rel="noreferrer">
                {blocked ? "Open the form" : "Open it again"}
              </a>
            </p>
          ) : null}
          {state?.moreInfo && state.status !== "incomplete" ? (
            <p className="field__help">
              <a href={state.moreInfo} target="_blank" rel="noreferrer">
                Receipt from the bank partner
              </a>
            </p>
          ) : null}
          {state && DONE.has(state.status) ? (
            <button type="button" className="link-button" onClick={reset}>
              Cash out more
            </button>
          ) : state?.status === "incomplete" ? (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                popup.current?.close();
                reset();
              }}
            >
              Cancel
            </button>
          ) : null}
        </div>
      )}
      <p className="getpaid__fine">
        On testnet the partner is Stellar&apos;s test anchor ({ANCHOR_DOMAIN}). It goes through every real step but
        pays no real bank.
      </p>
    </div>
  );
}
