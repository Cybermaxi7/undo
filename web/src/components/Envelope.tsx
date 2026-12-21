import type { ReactNode } from "react";
import { formatAmount, formatCountdown } from "@/lib/format";

function postageFor(holdSeconds: number): { value: string; unit: string } {
  if (holdSeconds >= 86400) return { value: String(Math.round(holdSeconds / 86400)), unit: "DAY HOLD" };
  if (holdSeconds >= 3600) return { value: String(Math.round(holdSeconds / 3600)), unit: "HR HOLD" };
  if (holdSeconds >= 60) return { value: String(Math.round(holdSeconds / 60)), unit: "MIN HOLD" };
  return { value: String(holdSeconds), unit: "SEC HOLD" };
}

/**
 * Money that is still in the air. The airmail border drains clockwise as
 * the undo window runs out; when it is gone, the payment lands.
 */
export function Envelope({
  direction,
  counterparty,
  amount,
  unit = "XLM",
  memo,
  createdAt,
  releaseAt,
  now,
  action,
  status,
}: {
  direction: "out" | "in";
  counterparty: ReactNode;
  amount: bigint;
  unit?: string;
  memo?: string;
  createdAt: number;
  releaseAt: number;
  now: number;
  action?: ReactNode;
  status?: ReactNode;
}) {
  const total = Math.max(1, releaseAt - createdAt);
  const left = Math.max(0, releaseAt - now);
  const fraction = Math.min(1, left / total);
  const stamp = postageFor(total);
  const landed = left <= 0;

  return (
    <article
      className={`envelope${direction === "in" ? " envelope--incoming" : ""}${landed ? " envelope--landed" : ""}`}
      style={{ ["--left" as string]: `${(fraction * 360).toFixed(2)}deg` }}
      aria-label={`${direction === "out" ? "Payment you sent" : "Payment coming to you"}, ${formatAmount(amount)} ${unit}`}
    >
      <div className="envelope__body">
        <p className="envelope__to">
          {direction === "out" ? "To " : "From "}
          <strong>{counterparty}</strong>
        </p>
        <p className="envelope__amount money">
          {formatAmount(amount)}
          <small>{unit}</small>
        </p>
        {memo ? <p className="envelope__memo">“{memo}”</p> : null}

        <div className="postage" aria-hidden="true">
          <div className="postage__inner">
            <span className="postage__value">{stamp.value}</span>
            <span className="postage__unit">{stamp.unit}</span>
          </div>
        </div>

        <div className="envelope__foot">
          <p className="envelope__clock" aria-live="off">
            {status ??
              (landed ? (
                "Landing now"
              ) : direction === "out" ? (
                <>
                  Yours to take back for <b>{formatCountdown(left)}</b>
                </>
              ) : (
                <>
                  Arrives in <b>{formatCountdown(left)}</b>
                </>
              ))}
          </p>
          {action}
        </div>
      </div>
    </article>
  );
}
