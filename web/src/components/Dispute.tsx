"use client";

import { useId, useState } from "react";
import type { DisputeNotes } from "@/lib/api";
import { formatWhen } from "@/lib/format";

const MAX = 200;
const PUBLIC =
  "Everyone on Stellar can read this, so leave out phone numbers, addresses and bank details.";

/** A short note box: what went wrong, or the seller's side of it. */
export function NoteForm({
  label,
  placeholder,
  submit,
  busy,
  onSend,
  onCancel,
  initial = "",
}: {
  label: string;
  placeholder: string;
  submit: string;
  busy: boolean;
  onSend: (text: string) => void;
  onCancel?: () => void;
  initial?: string;
}) {
  const id = useId();
  const [text, setText] = useState(initial);
  const clean = text.trim();
  // The contract counts bytes; this is close enough for the counter.
  const left = MAX - new TextEncoder().encode(clean).length;

  return (
    <form
      className="note-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (clean && left >= 0) onSend(clean);
      }}
    >
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className="input note-form__text"
        rows={3}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby={`${id}-help`}
        aria-invalid={left < 0}
        autoFocus
      />
      <p id={`${id}-help`} className="field__help">
        {left < 0 ? `${-left} characters too long.` : `${left} characters left. ${PUBLIC}`}
      </p>
      <div className="note-form__actions">
        {onCancel ? (
          <button type="button" className="btn btn--small btn--ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        ) : null}
        <button type="submit" className="btn btn--small" disabled={busy || !clean || left < 0}>
          {busy ? "Sending…" : submit}
        </button>
      </div>
    </form>
  );
}

/** Both sides of a dispute, as the referee will read them. */
export function DisputeThread({
  notes,
  buyer,
  seller,
}: {
  notes: DisputeNotes | null | undefined;
  buyer: string;
  seller: string;
}) {
  if (notes === undefined) return <p className="field__help">Loading what each side said…</p>;
  if (notes === null) return null;
  return (
    <ol className="thread" aria-label="What each side said">
      <li className="thread__note">
        <span className="thread__who">
          {buyer}, the buyer <span className="quiet">{formatWhen(notes.openedAt)}</span>
        </span>
        <span className="thread__text">{notes.reason}</span>
      </li>
      <li className={`thread__note thread__note--seller${notes.reply ? "" : " thread__note--waiting"}`}>
        <span className="thread__who">
          {seller}, the seller {notes.reply ? <span className="quiet">{formatWhen(notes.repliedAt)}</span> : null}
        </span>
        <span className="thread__text">{notes.reply || "Hasn't replied yet."}</span>
      </li>
    </ol>
  );
}
