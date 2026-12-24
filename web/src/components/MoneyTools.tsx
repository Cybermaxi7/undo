"use client";

import { useState } from "react";
import { api, type Signer } from "@/lib/api";
import { IS_TESTNET, TOKENS } from "@/lib/config";
import { CashOut } from "./CashOut";
import type { Balances } from "./SendPanel";

const USDC = TOKENS.find((t) => t.code === "USDC")!;
const ONE_XLM = BigInt(10_000_000);

type Open = "cashout" | "test" | "closed" | null;

/**
 * Things you do with your balance itself, under the balance: cash it out to
 * a bank, or (on testnet) top it up with test money. Each opens on its own,
 * so only one thing is on screen at a time.
 */
export function MoneyTools({
  me,
  balances,
  holdsUsdc,
  onChanged,
  onNotice,
}: {
  me: Signer;
  balances: Balances | null;
  holdsUsdc: boolean | null;
  onChanged: () => void;
  onNotice: (n: { kind: "ok" | "error"; text: string; hash?: string }) => void;
}) {
  const xlm = balances?.XLM ?? null;
  const usdc = balances?.USDC ?? BigInt(0);
  const empty = xlm !== null && xlm < ONE_XLM;
  // A brand-new wallet with nothing in it gets the test money open straight away.
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState<"fund" | "usdc" | null>(null);
  const shown: Open = open ?? (IS_TESTNET && empty ? "test" : null);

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

  const toggle = (what: "cashout" | "test") => setOpen(shown === what ? "closed" : what);

  return (
    <div className="tools">
      <div className="tools__row">
        {holdsUsdc ? (
          <button
            type="button"
            className={`btn btn--small btn--ghost${shown === "cashout" ? " btn--on" : ""}`}
            aria-expanded={shown === "cashout"}
            onClick={() => toggle("cashout")}
          >
            Cash out to a bank
          </button>
        ) : null}
        {IS_TESTNET ? (
          <button
            type="button"
            className={`btn btn--small btn--ghost${shown === "test" ? " btn--on" : ""}`}
            aria-expanded={shown === "test"}
            onClick={() => toggle("test")}
          >
            Get test money
          </button>
        ) : null}
      </div>

      {shown === "cashout" && holdsUsdc ? (
        <div className="tools__panel">
          <CashOut me={me} usdc={usdc} onChanged={onChanged} onNotice={onNotice} />
        </div>
      ) : null}

      {shown === "test" ? (
        <div className="tools__panel getpaid__test">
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
    </div>
  );
}
