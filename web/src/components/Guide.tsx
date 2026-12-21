"use client";

import { useCallback, useState } from "react";

export type Step = "warned" | "undone" | "instant" | "landed" | "switched";

const STEPS: { key: Step; title: string; how: React.ReactNode }[] = [
  {
    key: "warned",
    title: "Pay the risky seller",
    how: (
      <>
        Under <b>To</b>, click <b>Quick Deals NG</b>. Read the red warning, then type an amount and press{" "}
        <b>Send</b> anyway.
      </>
    ),
  },
  {
    key: "undone",
    title: "Take it back",
    how: (
      <>
        The payment waits under <b>In the air</b>. Press the red <b>Undo</b> before the timer runs out.
      </>
    ),
  },
  {
    key: "instant",
    title: "Pay someone you trust",
    how: (
      <>
        Click <b>Mum</b> and send. She&apos;s trusted, so there&apos;s no waiting: it lands at once.
      </>
    ),
  },
  {
    key: "landed",
    title: "Let one land",
    how: (
      <>
        Click <b>Ada</b>, pick the <b>1 min</b> window and send. Don&apos;t touch it; when the timer ends
        she has the money.
      </>
    ),
  },
  {
    key: "switched",
    title: "See the other side",
    how: (
      <>
        At the top, change <b>Acting as</b> to <b>Ada</b>. Payments coming to her show up with a{" "}
        <b>send it back</b> button.
      </>
    ),
  },
];

const KEY = "undo.guide.v1";

interface Saved {
  done: Step[];
  hidden: boolean;
}

/** Progress through the guide, kept in this browser. */
export function useGuide() {
  // Read saved progress up front, so nothing can be marked against an empty
  // list and then saved over the real one.
  const [state, setState] = useState<Saved>(() => {
    try {
      const raw = typeof window === "undefined" ? null : localStorage.getItem(KEY);
      return raw ? (JSON.parse(raw) as Saved) : { done: [], hidden: false };
    } catch {
      return { done: [], hidden: false };
    }
  });

  const save = useCallback((next: (s: Saved) => Saved) => {
    setState((s) => {
      const n = next(s);
      try {
        localStorage.setItem(KEY, JSON.stringify(n));
      } catch {
        /* private mode: progress lasts until reload */
      }
      return n;
    });
  }, []);

  return {
    done: state.done,
    hidden: state.hidden,
    mark: useCallback(
      (step: Step) => save((s) => (s.done.includes(step) ? s : { ...s, done: [...s.done, step] })),
      [save],
    ),
    hide: useCallback(() => save((s) => ({ ...s, hidden: true })), [save]),
    show: useCallback(() => save((s) => ({ ...s, hidden: false })), [save]),
    reset: useCallback(() => save(() => ({ done: [], hidden: false })), [save]),
  };
}

export function Guide({
  done,
  onHide,
  onReset,
}: {
  done: Step[];
  onHide: () => void;
  onReset: () => void;
}) {
  const next = STEPS.find((s) => !done.includes(s.key))?.key;
  const finished = !next;
  // On a phone only the current step shows, unless the person opens them all.
  const [open, setOpen] = useState(false);

  return (
    <section className={`guide wrap${open ? " guide--open" : ""}`} aria-labelledby="guide-title">
      <div className="guide__head">
        <h2 id="guide-title" className="panel-title">
          {finished ? "That's everything Undo does" : "Try this first"}
        </h2>
        <p className="guide__count" aria-live="polite">
          {done.length} of {STEPS.length} done
        </p>
        <div className="guide__actions">
          {done.length > 0 ? (
            <button className="link-button" onClick={onReset}>
              Start the guide again
            </button>
          ) : null}
          <button className="link-button" onClick={onHide}>
            Hide guide
          </button>
        </div>
      </div>
      <ol className="guide__steps">
        {STEPS.map((s, i) => {
          const isDone = done.includes(s.key);
          const isNext = s.key === next;
          return (
            <li
              key={s.key}
              className={`guide__step${isDone ? " guide__step--done" : ""}${isNext ? " guide__step--next" : ""}`}
              aria-current={isNext ? "step" : undefined}
            >
              <span className="guide__num" aria-hidden="true">
                {isDone ? "" : i + 1}
              </span>
              <h3>
                {s.title}
                {isDone ? <span className="visually-hidden"> (done)</span> : null}
              </h3>
              <p>{s.how}</p>
            </li>
          );
        })}
      </ol>
      <button type="button" className="link-button guide__more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "Show only the next step" : `Show all ${STEPS.length} steps`}
      </button>
    </section>
  );
}
