"use client";

import { useEffect, useId, useState } from "react";
import { api, type Signer } from "@/lib/api";
import { IS_TESTNET, TOKENS } from "@/lib/config";
import { paymentLink } from "@/lib/contacts";
import { shortAddress } from "@/lib/format";
import type { Balances } from "./SendPanel";
import { CashOut } from "./CashOut";
import { QrCode } from "./QrCode";

const USDC = TOKENS.find((t) => t.code === "USDC")!;
const ONE_XLM = BigInt(10_000_000);

/**
 * Your own account: the address people pay, a link and QR code that open
 * Undo ready to pay you, and, on testnet, ways to get test money.
 */
export function GetPaid({
  me,
  name,
  balances,
  holdsUsdc,
  onChanged,
  onNotice,
}: {
  me: Signer;
  name?: string;
  balances: Balances | null;
  holdsUsdc: boolean | null;
  onChanged: () => void;
  onNotice: (n: { kind: "ok" | "error"; text: string; hash?: string }) => void;
}) {
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState<"address" | "link" | null>(null);
  const [busy, setBusy] = useState<"fund" | "usdc" | "name" | null>(null);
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

  const xlm = balances?.XLM ?? null;
  const usdc = balances?.USDC ?? BigInt(0);
  const empty = xlm !== null && xlm < ONE_XLM;

  async function copy(what: "address" | "link") {
    try {
      await navigator.clipboard.writeText(what === "address" ? me.address : link);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      onNotice({ kind: "error", text: "Your browser blocked copying. Select the address and copy it yourself." });
    }
  }

  async function fund() {
    setBusy("fund");
    try {
      await api.fund(me.address);
      onNotice({ kind: "ok", text: "10,000 test XLM is in your account." });
      onChanged();
    } catch (e) {
      onNotice({ kind: "error", text: `Friendbot didn't fund this account: ${(e as Error).message}` });
    } finally {
      setBusy(null);
    }
  }

  async function getUsdc() {
    setBusy("usdc");
    try {
      if (!holdsUsdc) await api.enableToken(me, USDC);
      const r = await api.swapXlmFor(me, USDC, "500");
      onNotice({ kind: "ok", text: "Swapped 500 test XLM for test USDC on Stellar's exchange.", hash: r.hash });
      onChanged();
    } catch (e) {
      onNotice({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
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

      {holdsUsdc ? <CashOut me={me} usdc={usdc} onChanged={onChanged} onNotice={onNotice} /> : null}

      {IS_TESTNET ? (
        <div className="getpaid__test">
          <p className="getpaid__test-title">Test money</p>
          {empty ? (
            <p>
              This account has no test XLM yet.{" "}
              <button className="link-button" onClick={fund} disabled={busy !== null}>
                {busy === "fund" ? "Asking Friendbot…" : "Get 10,000 test XLM"}
              </button>
            </p>
          ) : (
            <p>
              {usdc > BigInt(0) ? "Need more test dollars? " : "No test USDC yet. "}
              <button className="link-button" onClick={getUsdc} disabled={busy !== null || xlm === null}>
                {busy === "usdc"
                  ? "Swapping…"
                  : holdsUsdc
                    ? "Swap 500 XLM for test USDC"
                    : "Turn on USDC and swap 500 XLM for it"}
              </button>
            </p>
          )}
          <p className="getpaid__fine">Testnet money has no value. It&apos;s here so you can try everything.</p>
        </div>
      ) : null}
    </section>
  );
}
