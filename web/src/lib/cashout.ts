import { NETWORK_PASSPHRASE, type Token } from "./config";
import type { Signer } from "./stellar";

/*
  Cash out to a bank through a Stellar anchor, the standard way:
    SEP-10  prove you own the account and get a session token,
    SEP-24  open the anchor's own form, where you give your bank details,
            then send the anchor the money with the memo it asks for.
  On testnet the anchor is Stellar's reference test anchor. It pretends to
  pay a bank, so nothing real happens, but every step is the real protocol
  a live anchor (MoneyGram, a local bank partner) uses.
*/
export const ANCHOR_DOMAIN = "testanchor.stellar.org";

interface Toml {
  auth: string;
  sep24: string;
}

async function discover(): Promise<Toml> {
  const text = await (await fetch(`https://${ANCHOR_DOMAIN}/.well-known/stellar.toml`)).text();
  const get = (key: string) => text.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m"))?.[1] ?? "";
  const toml = { auth: get("WEB_AUTH_ENDPOINT"), sep24: get("TRANSFER_SERVER_SEP0024") };
  if (!toml.auth || !toml.sep24) throw new Error("The bank partner's details couldn't be read.");
  return toml;
}

/** SEP-10: sign the anchor's challenge to get a session token. */
async function signIn(signer: Signer, toml: Toml): Promise<string> {
  const res = await fetch(`${toml.auth}?account=${signer.address}`);
  const { transaction, network_passphrase } = (await res.json()) as {
    transaction: string;
    network_passphrase?: string;
  };
  if (!transaction) throw new Error("The bank partner didn't send a sign-in challenge.");
  if (network_passphrase && network_passphrase !== NETWORK_PASSPHRASE)
    throw new Error("The bank partner is on a different Stellar network.");
  const signed = await signer.sign(transaction);
  const ok = await fetch(toml.auth, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transaction: signed }),
  });
  const body = (await ok.json()) as { token?: string; error?: string };
  if (!body.token) throw new Error(`Sign-in to the bank partner failed: ${body.error ?? ok.status}`);
  return body.token;
}

/** The smallest and largest amount the anchor will cash out, if it says. */
export async function cashOutLimits(asset: Token): Promise<{ min: number | null; max: number | null }> {
  const toml = await discover();
  const info = (await (await fetch(`${toml.sep24}/info`)).json()) as {
    withdraw?: Record<string, { enabled?: boolean; min_amount?: number; max_amount?: number }>;
  };
  const code = asset.asset?.getCode() ?? asset.code;
  const w = info.withdraw?.[code];
  return { min: w?.min_amount ?? null, max: w?.max_amount ?? null };
}

export interface Withdrawal {
  id: string;
  /** The anchor's form, where you enter bank details. */
  url: string;
  token: string;
  sep24: string;
}

/** Start a withdrawal and get the anchor's form. */
export async function startCashOut(signer: Signer, asset: Token, amount: string): Promise<Withdrawal> {
  if (!asset.asset) throw new Error("Cash-out works with USDC.");
  const toml = await discover();
  const token = await signIn(signer, toml);
  const res = await fetch(`${toml.sep24}/transactions/withdraw/interactive`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      asset_code: asset.asset.getCode(),
      asset_issuer: asset.asset.getIssuer(),
      account: signer.address,
      amount,
    }),
  });
  const body = (await res.json()) as { id?: string; url?: string; error?: string };
  if (!body.id || !body.url) throw new Error(`The bank partner refused: ${body.error ?? res.status}`);
  return { id: body.id, url: body.url, token, sep24: toml.sep24 };
}

export interface WithdrawalStatus {
  status: string;
  /** Where to send the money, once the form is done. */
  payTo?: string;
  memo?: { type: "text" | "id" | "hash"; value: string } | null;
  amount?: string;
  amountOut?: string;
  fee?: string;
  moreInfo?: string;
  message?: string;
}

export async function checkCashOut(w: Withdrawal): Promise<WithdrawalStatus> {
  const res = await fetch(`${w.sep24}/transaction?id=${encodeURIComponent(w.id)}`, {
    headers: { Authorization: `Bearer ${w.token}` },
  });
  const { transaction: t } = (await res.json()) as { transaction: Record<string, string | undefined> };
  return {
    status: t.status ?? "unknown",
    payTo: t.withdraw_anchor_account,
    memo: t.withdraw_memo
      ? { type: (t.withdraw_memo_type as "text" | "id" | "hash") ?? "text", value: t.withdraw_memo }
      : null,
    amount: t.amount_in,
    amountOut: t.amount_out,
    fee: t.amount_fee,
    moreInfo: t.more_info_url,
    message: t.message,
  };
}

/** Plain words for the anchor's status codes. */
export function describe(status: string): string {
  switch (status) {
    case "incomplete":
      return "Waiting for you to finish the bank partner's form.";
    case "pending_user_transfer_start":
      return "Form done. Sending your USDC to the bank partner…";
    case "pending_anchor":
    case "pending_stellar":
    case "pending_external":
    case "pending_user_transfer_complete":
      return "The bank partner has your USDC and is paying it out.";
    case "completed":
      return "Paid out to your bank.";
    case "refunded":
      return "The bank partner refunded you.";
    case "expired":
      return "This cash-out expired before it was finished.";
    case "error":
      return "The bank partner hit an error.";
    default:
      return `Status: ${status.replaceAll("_", " ")}.`;
  }
}
