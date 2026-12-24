"use client";

import { useEffect, useId, useState } from "react";
import { api, type Signer } from "@/lib/api";
import { paymentLink } from "@/lib/contacts";
import { shortAddress } from "@/lib/format";
import { QrCode } from "./QrCode";


/**
 * Your own account: the address people pay, a link and QR code that open
 * Undo ready to pay you, and the @username people can type instead.
 */
export function GetPaid({
  me,
  name,
  onNotice,
}: {
  me: Signer;
  name?: string;
  onNotice: (n: { kind: "ok" | "error"; text: string; hash?: string }) => void;
}) {
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState<"address" | "link" | null>(null);
  const [busy, setBusy] = useState<"name" | null>(null);
  const [handle, setHandle] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const nameId = useId();

  useEffect(() => {
    let live = true;
    api
      .nameOf(me.address)
      .then((h) => live && setHandle(h))
      .catch(() => live && setHandle(null));
    return () => {
      live = false;
    };
  }, [me.address]);

  const cleaned = draft.trim().replace(/^@/, "").toLowerCase();
  const draftOk = /^[a-z0-9_]{3,20}$/.test(cleaned);

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    if (!draftOk) return;
    setBusy("name");
    try {
      const taken = await api.resolveName(cleaned);
      if (taken && taken !== me.address) throw new Error(`@${cleaned} is taken. Try another.`);
      const r = await api.setName(me, cleaned);
      setHandle(cleaned);
      setEditing(false);
      setDraft("");
      onNotice({ kind: "ok", text: `You're @${cleaned}. People can now pay you by typing that.`, hash: r.hash });
    } catch (err) {
      onNotice({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }
  const link = typeof window === "undefined" ? "" : paymentLink(me.address, name);


  async function copy(what: "address" | "link") {
    try {
      await navigator.clipboard.writeText(what === "address" ? me.address : link);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      onNotice({ kind: "error", text: "Your browser blocked copying. Select the address and copy it yourself." });
    }
  }

  return (
    <section className="getpaid" aria-labelledby="getpaid-title">
      <h2 id="getpaid-title" className="panel-title">
        Get paid
      </h2>
      <div className="handle">
        {handle && !editing ? (
          <p className="handle__line">
            <span className="handle__name">@{handle}</span>
            <span className="quiet">People can pay you by typing this.</span>
            <button type="button" className="link-button" onClick={() => setEditing(true)}>
              Change
            </button>
          </p>
        ) : handle === undefined ? (
          <p className="quiet">Checking your username…</p>
        ) : (
          <form onSubmit={claim} className="handle__form">
            <label htmlFor={nameId}>{handle ? "New username" : "Claim a username"}</label>
            <p className="field__help">So people can pay @you instead of copying a long address.</p>
            <div className="save-contact__row">
              <span className="handle__at" aria-hidden="true">
                @
              </span>
              <input
                id={nameId}
                className="input handle__input"
                placeholder="yourname"
                maxLength={21}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="off"
                aria-invalid={draft !== "" && !draftOk}
              />
              <button className="btn btn--small" type="submit" disabled={!draftOk || busy !== null}>
                {busy === "name" ? "Claiming…" : "Claim"}
              </button>
            </div>
            <p className="field__help">
              {draft !== "" && !draftOk ? "3 to 20 characters: lowercase letters, numbers and _." : " "}
              {handle ? (
                <button type="button" className="link-button" onClick={() => setEditing(false)}>
                  Keep @{handle}
                </button>
              ) : null}
            </p>
          </form>
        )}
      </div>

      <p className="getpaid__lede">
        This is your Stellar address. Anyone can pay you with it, like an account number.
      </p>

      <div className="getpaid__address">
        <code>{me.address}</code>
      </div>

      <div className="getpaid__actions">
        <button type="button" className="btn btn--small btn--ghost" onClick={() => copy("address")}>
          {copied === "address" ? "Copied" : "Copy address"}
        </button>
        <button type="button" className="btn btn--small btn--ghost" onClick={() => copy("link")}>
          {copied === "link" ? "Copied" : "Copy payment link"}
        </button>
        <button
          type="button"
          className="btn btn--small btn--ghost"
          aria-expanded={showQr}
          onClick={() => setShowQr((v) => !v)}
        >
          {showQr ? "Hide QR code" : "Show QR code"}
        </button>
      </div>

      {showQr ? (
        <figure className="getpaid__qr">
          <QrCode value={link} label={`QR code that opens Undo to pay ${name ?? shortAddress(me.address)}`} />
          <figcaption>
            Scan with a phone camera. It opens Undo with {name ? `${name}'s` : "your"} address already filled in.
          </figcaption>
        </figure>
      ) : null}

    </section>
  );
}
