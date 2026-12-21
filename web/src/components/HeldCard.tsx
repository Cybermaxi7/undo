import type { ReactNode } from "react";
import { formatAmount, formatCountdown, formatRing, holdLabel } from "@/lib/format";

/**
 * A payment still in its undo window. The ring drains as the window runs
 * out; when it empties, the payment lands.
 */
export function HeldCard({
  direction,
  counterparty,
  amount,
  unit,
  memo,
  createdAt,
  releaseAt,
  now,
  action,
  status,
  protect = false,
  disputed = false,
  extra,
}: {
  direction: "out" | "in";
  counterparty: ReactNode;
  amount: bigint;
  unit: string;
  memo?: string;
  createdAt: number;
  releaseAt: number;
  now: number;
  action?: ReactNode;
  status?: ReactNode;
  /** A protected purchase: held until the buyer confirms, not for an undo window. */
  protect?: boolean;
  /** The buyer reported a problem; the clock no longer matters. */
  disputed?: boolean;
  /** Anything that needs the card's full width: a note form, the dispute thread. */
  extra?: ReactNode;
}) {
  const total = Math.max(1, releaseAt - createdAt);
  const left = Math.max(0, releaseAt - now);
  const fraction = disputed ? 1 : Math.min(1, left / total);
  const landed = left <= 0 && !disputed;

  // The ring: a circle whose stroke shrinks with the time left.
  const R = 34;
  const C = 2 * Math.PI * R;

  return (
    <article
      className={`held${direction === "in" ? " held--in" : ""}${protect ? " held--protect" : ""}${disputed ? " held--disputed" : ""}`}
      aria-label={`${direction === "out" ? "Payment you sent" : "Payment coming to you"}, ${formatAmount(amount)} ${unit}`}
    >
      <div
        className="ring"
        role="timer"
        aria-label={disputed ? "Paused while the referee decides" : landed ? "Landing now" : `${formatCountdown(left)} left`}
      >
        <svg width="100%" height="100%" viewBox="0 0 80 80" aria-hidden="true">
          <circle className="ring__track" cx="40" cy="40" r={R} fill="none" strokeWidth="6" />
          <circle
            className="ring__fill"
            cx="40"
            cy="40"
            r={R}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - fraction)}
          />
        </svg>
        <span className={`ring__time${left >= 3600 && !disputed ? " ring__time--long" : ""}`} aria-hidden="true">
          {disputed ? "Paused" : landed ? "0:00" : formatRing(left)}
        </span>
      </div>

      <div>
        <p className="held__who">
          {direction === "out" ? "To " : "From "}
          <strong>{counterparty}</strong>
        </p>
        <p className="held__amount money">
          {formatAmount(amount)}
          <small>{unit}</small>
        </p>
        {memo ? <p className="held__memo">“{memo}”</p> : null}
        <p className="held__note">
          {status ??
            (disputed
              ? direction === "out"
                ? "You reported a problem. Undo Help will decide where it goes."
                : "The buyer reported a problem. Undo Help will decide, or you can refund."
              : landed
                ? "Landing now"
                : protect
                  ? direction === "out"
                    ? "Held until you say it arrived. Paid anyway when the time runs out."
                    : "Yours when the buyer says it arrived, or when the time runs out."
                  : direction === "out"
                    ? `${holdLabel(total)} to undo`
                    : `They have ${holdLabel(total)} to undo, then it's yours`)}
        </p>
      </div>

      {action ? <div className="held__action">{action}</div> : null}
      {extra ? <div className="held__extra">{extra}</div> : null}
    </article>
  );
}
