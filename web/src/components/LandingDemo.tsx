"use client";

import { useEffect, useRef, useState } from "react";
import { HeldCard } from "./HeldCard";

const HOLD = 20;
const AMOUNT = BigInt(50) * BigInt(10_000_000);

type Phase = "held" | "undone" | "landed";

/** A rehearsal of the real thing, running in the page with no network calls. */
export function LandingDemo() {
  const [phase, setPhase] = useState<Phase>("held");
  const [start, setStart] = useState(() => Date.now() / 1000);
  const [now, setNow] = useState(start);
  const undoRef = useRef<HTMLButtonElement>(null);
  const replayRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (phase !== "held") return;
    const t = setInterval(() => {
      const n = Date.now() / 1000;
      setNow(n);
      if (n >= start + HOLD) setPhase("landed");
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
    setPhase("held");
    requestAnimationFrame(() => undoRef.current?.focus({ preventScroll: true }));
  }

  return (
    <div className="demo">
      <p className="demo__label">Try it</p>
      {phase === "held" ? (
        <HeldCard
          direction="out"
          counterparty="Quick Deals NG"
          amount={AMOUNT}
          unit="USDC"
          memo="Deposit for the iPhone"
          createdAt={start}
          releaseAt={start + HOLD}
          now={now}
          action={
            <button ref={undoRef} className="btn btn--undo" onClick={() => setPhase("undone")}>
              Undo
            </button>
          }
        />
      ) : (
        <div className={`outcome outcome--${phase}`} role="status">
          <p className="outcome__title">{phase === "undone" ? "Back in your account" : "Delivered"}</p>
          <p className={`outcome__amount money${phase === "undone" ? " outcome__amount--back" : ""}`}>
            50.00<small>USDC</small>
          </p>
          <p className="outcome__note">
            {phase === "undone"
              ? "Quick Deals NG never got it. One tap, and the money came home."
              : "The window closed, so Quick Deals NG has it now. That's why you pick a window you'll notice in."}
          </p>
          <button ref={replayRef} className="link-button outcome__again" onClick={replay}>
            Send it again
          </button>
        </div>
      )}
      <p className="demo__hint">
        The seller stopped replying. Here you have {HOLD} seconds; in the app you choose the window.
      </p>
    </div>
  );
}
