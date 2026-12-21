"use client";

import { useEffect, useRef, useState } from "react";
import { Envelope } from "./Envelope";
import { Postmark } from "./Postmark";

const HOLD = 20;
const AMOUNT = BigInt(50) * BigInt(10_000_000);

type Phase = "held" | "undone" | "landed";

/** A rehearsal of the real thing, running in the page with no network calls. */
export function LandingDemo() {
  const [phase, setPhase] = useState<Phase>("held");
  const [start, setStart] = useState(() => Date.now() / 1000);
  const [now, setNow] = useState(start);
  const [stampedAt, setStampedAt] = useState<Date | null>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const replayRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (phase !== "held") return;
    const t = setInterval(() => {
      const n = Date.now() / 1000;
      setNow(n);
      if (n >= start + HOLD) {
        setPhase("landed");
        setStampedAt(new Date());
      }
    }, 250);
    return () => clearInterval(t);
  }, [phase, start]);

  useEffect(() => {
    if (phase !== "held") replayRef.current?.focus({ preventScroll: true });
  }, [phase]);

  function replay() {
    const s = Date.now() / 1000;
    setStart(s);
    setNow(s);
    setStampedAt(null);
    setPhase("held");
    requestAnimationFrame(() => undoRef.current?.focus({ preventScroll: true }));
  }

  if (phase === "held") {
    return (
      <div className="demo">
        <Envelope
          direction="out"
          counterparty="Quick Deals NG"
          amount={AMOUNT}
          unit="USDC"
          memo="Deposit for the iPhone"
          createdAt={start}
          releaseAt={start + HOLD}
          now={now}
          action={
            <button
              ref={undoRef}
              className="btn btn--undo"
              onClick={() => {
                setPhase("undone");
                setStampedAt(new Date());
              }}
            >
              Undo
            </button>
          }
        />
        <p className="demo__hint">The seller stopped replying. You have {HOLD} seconds here; in the app you choose the window.</p>
      </div>
    );
  }

  const undone = phase === "undone";
  return (
    <div className="demo">
      <div className={`slip ${undone ? "slip--undone" : "slip--landed"}`}>
        <div className="slip__text">
          <p className="slip__title">{undone ? "Returned to you" : "Delivered"}</p>
          <p className="money slip__amount">
            50.00<small>USDC</small>
          </p>
          <p className="slip__note">
            {undone
              ? "The money never reached Quick Deals NG. It's back in your account."
              : "The window closed, so Quick Deals NG has the money now. That's the point of choosing a window you'll notice in."}
          </p>
        </div>
        {stampedAt ? (
          <Postmark
            ring={undone ? "RETURNED TO SENDER" : "DELIVERED"}
            tone={undone ? "red" : "blue"}
            date={stampedAt}
            fresh
          />
        ) : null}
      </div>
      <p className="demo__hint">
        <button ref={replayRef} className="link-button" onClick={replay}>
          Send it again
        </button>
      </p>
    </div>
  );
}
