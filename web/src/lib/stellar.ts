import {
  Account,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { CONTRACT_ID, HORIZON_URL, NETWORK_PASSPHRASE, RPC_FALLBACKS, RPC_URL, type Token } from "./config";

/*
  Public testnet servers can be slow, or on some connections simply never
  answer. Every server sees the same ledger, so we ask the one that's been
  answering, and if it hasn't replied within a few seconds we ask the others
  as well and take whichever answers first. The winner is asked first next
  time.
*/
const RPC_URLS = [RPC_URL, ...RPC_FALLBACKS.filter((u) => u !== RPC_URL)];
const servers = RPC_URLS.map((url, k) => {
  const srv = makeServer(url);
  // Some public servers don't allow the SDK's X-Client-* headers from a
  // browser, which blocks every request. The fallbacks don't need them.
  if (k > 0)
    srv.httpClient.interceptors.request.use((config) => {
      const headers = (config.headers ?? {}) as Record<string, unknown>;
      delete headers["X-Client-Name"];
      delete headers["X-Client-Version"];
      return config;
    });
  return srv;
});
let preferred = 0;
const HEDGE_AFTER_MS = 3_000;

function makeServer(url: string) {
  // A real timeout: the SDK aborts the request, so a hung connection is
  // closed instead of blocking the browser's few connections to the server.
  return new rpc.Server(url, { allowHttp: url.startsWith("http://"), timeout: 15_000 });
}

function fastest<T>(call: (s: rpc.Server) => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const order = servers.map((_, k) => (preferred + k) % servers.length);
    let started = 0;
    let failed = 0;
    let done = false;
    let lastError: unknown;
    const start = () => {
      if (done || started >= order.length) return;
      const k = order[started++];
      call(servers[k]).then(
        (v) => {
          if (done) return;
          done = true;
          if (k !== preferred) {
            preferred = k;
            console.warn(`undo: now asking ${RPC_URLS[k]} first`);
          }
          resolve(v);
        },
        (e) => {
          lastError = e;
          failed++;
          console.warn(`undo: ${RPC_URLS[k]} failed:`, (e as Error)?.message ?? e);
          // A real answer ("that's an error") from a server that works is final.
          if (!isNetworkTrouble(e)) {
            if (!done) {
              done = true;
              reject(e);
            }
            return;
          }
          if (failed >= order.length && !done) {
            done = true;
            reject(lastError);
          } else start();
        },
      );
    };
    start();
    // Too slow? Ask the next one too.
    const hedge = () => {
      if (done || started >= order.length) return;
      start();
      setTimeout(hedge, HEDGE_AFTER_MS);
    };
    setTimeout(hedge, HEDGE_AFTER_MS);
  });
}

function isNetworkTrouble(e: unknown): boolean {
  // A malformed reply (a rate-limit page, a cut-off body) surfaces as a TypeError from the SDK.
  if (e instanceof TypeError) return true;
  return /timed out|timeout|network error|failed to fetch|load failed|aborted|ECONN|503|502|504|queue full|too many requests|429|rate limit/i.test(
    String((e as Error)?.message ?? e),
  );
}

/** Anything that can sign a transaction for one account. */
export interface Signer {
  address: string;
  sign(txXdr: string): Promise<string>;
}

export enum Status {
  Held = 0,
  Delivered = 1,
  Undone = 2,
  Returned = 3,
  /** The recipient couldn't hold the token, so the contract sent it home. */
  Bounced = 4,
  /** A protected purchase the buyer disputed; the referee decides. */
  Disputed = 5,
  /** The referee gave a disputed purchase back to the buyer. */
  Refunded = 6,
}

export enum Kind {
  /** Held for an undo window, then delivered. */
  Timed = 0,
  /** Held until the buyer confirms, the deadline passes, or a referee decides. */
  Protected = 1,
}

export enum RequestStatus {
  Open = 0,
  Paid = 1,
  Declined = 2,
  Cancelled = 3,
}

export interface MoneyRequest {
  id: number;
  requester: string;
  payer: string;
  token: string;
  amount: bigint;
  memo: string;
  createdAt: number;
  status: RequestStatus;
  payment: number;
}

export interface Schedule {
  id: number;
  from: string;
  to: string;
  token: string;
  amount: bigint;
  memo: string;
  every: number;
  hold: number;
  nextAt: number;
  left: number;
  active: boolean;
  payments: number[];
}

export interface Payment {
  id: number;
  from: string;
  to: string;
  token: string;
  amount: bigint;
  memo: string;
  createdAt: number;
  releaseAt: number;
  status: Status;
  instant: boolean;
  /** When it was delivered, undone or sent back. 0 while held. */
  settledAt: number;
  kind: Kind;
  /** Who settles a dispute on a protected purchase. */
  referee?: string;
}

export interface Standing {
  senders: number;
  undoers: number;
  delivered: number;
  undone: number;
  returned: number;
  refunded: number;
}

// Readers simulate with a throwaway source; nothing is ever submitted.
const READ_SOURCE = Keypair.random().publicKey();

const addr = (a: string) => nativeToScVal(a, { type: "address" });
const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });

export class TxError extends Error {
  constructor(
    message: string,
    public hash?: string,
  ) {
    super(message);
  }
}

/** The contract's own error codes, in words a person can act on. */
const CONTRACT_ERRORS: Record<number, string> = {
  1: "Enter an amount above zero.",
  2: "You can't send money to yourself.",
  3: "Pick a hold of at least 30 seconds.",
  4: "Holds can't be longer than 7 days.",
  5: "Keep the note under 64 characters.",
  6: "That payment doesn't exist.",
  7: "That payment has already been settled.",
  8: "The undo window has closed. The money is on its way to the recipient.",
  9: "This payment is still in its undo window.",
  10: "Protected purchases can't be undone. Confirm it, or report a problem.",
  11: "Only protected purchases can be confirmed or disputed.",
  12: "The referee has to be someone other than the buyer and the seller.",
  13: "That purchase isn't disputed.",
  14: "Usernames are 3 to 20 characters: lowercase letters, numbers and _.",
  15: "That username is taken. Try another.",
  16: "That request has already been paid, declined or cancelled.",
  17: "Pick at least 1 minute between payments, and at most 120 payments.",
  18: "The next payment in this schedule isn't due yet.",
  19: "This schedule has finished or been stopped.",
  20: "Write between 1 and 200 characters.",
};

function explain(raw: string): string {
  const m = raw.match(/Error\(Contract, #(\d+)\)/);
  if (m && CONTRACT_ERRORS[Number(m[1])]) return CONTRACT_ERRORS[Number(m[1])];
  if (/resulting balance is not within the allowed range|insufficient/i.test(raw))
    return "Not enough money in this account for that payment and its fee.";
  if (/Account not found/i.test(raw))
    return "This account isn't on the network yet. Fund it first.";
  return raw.length > 220 ? `${raw.slice(0, 220)}…` : raw;
}

/*
  The public testnet RPC simulates transactions in one shared queue, and
  turns callers away when it's full ("preflight queue full"). So we keep at
  most a few simulations in flight from this page, and when we're turned
  away, wait a moment and try again instead of failing.
*/
const MAX_IN_FLIGHT = 3;
let inFlight = 0;
const waiting: (() => void)[] = [];

/**
 * A request the server never answers would hold its slot for ever and
 * freeze every read behind it. Give up after a while; the caller retries.
 */
const CALL_TIMEOUT_MS = 20_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Stellar testnet timed out. It may be busy; trying again.")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function gently<T>(run: () => Promise<T>): Promise<T> {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((r) => waiting.push(r));
  inFlight++;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        return await withTimeout(run(), CALL_TIMEOUT_MS);
      } catch (e) {
        const busy = /queue full|too many requests|429|503|rate limit|timed out|timeout|network error|failed to fetch/i.test(String((e as Error)?.message ?? e));
        if (!busy || attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt + Math.random() * 300));
      }
    }
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}

async function simulate(method: string, args: xdr.ScVal[], contractId = CONTRACT_ID) {
  const tx = new TransactionBuilder(new Account(READ_SOURCE, "0"), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await gently(async () => {
    const r = await fastest((srv) => srv.simulateTransaction(tx));
    // A busy server can come back as a simulation error too.
    if (rpc.Api.isSimulationError(r) && /queue full/i.test(r.error)) throw new Error(r.error);
    return r;
  });
  if (rpc.Api.isSimulationError(sim)) throw new TxError(explain(sim.error));
  if (!sim.result) throw new TxError(`No result from ${method}`);
  return scValToNative(sim.result.retval);
}

async function invokeOnce(signer: Signer, method: string, args: xdr.ScVal[]) {
  const account = await fastest((srv) => srv.getAccount(signer.address));
  const built = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(CONTRACT_ID).call(method, ...args))
    .setTimeout(60)
    .build();

  let prepared;
  try {
    prepared = await gently(() => fastest((srv) => srv.prepareTransaction(built)));
  } catch (e) {
    throw new TxError(explain(String((e as Error).message ?? e)));
  }

  const signed = TransactionBuilder.fromXDR(await signer.sign(prepared.toXDR()), NETWORK_PASSPHRASE);
  const sent = await fastest((srv) => srv.sendTransaction(signed));
  if (sent.status === "ERROR" && !(await landedAnyway(sent.hash))) {
    throw new TxError(explain(JSON.stringify(sent.errorResult ?? sent)), sent.hash);
  }

  const done = await waitFor(sent.hash);
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    // Leave the details in the console for whoever is debugging.
    console.warn(`undo: ${method} failed on chain`, sent.hash, done);
    throw new RejectedError("The network rejected this transaction.", sent.hash);
  }
  return {
    hash: sent.hash,
    value: done.returnValue ? scValToNative(done.returnValue) : undefined,
  };
}

/** Accepted by the RPC but failed when applied. Nothing changed on chain. */
class RejectedError extends TxError {}

/**
 * A transaction is priced from a simulation. If someone else changes the
 * same records between our simulation and our turn in the ledger (two people
 * paying one account at once), it can come in over budget and fail. A
 * failed transaction changes nothing, so we price it again and resend once.
 */
async function invoke(signer: Signer, method: string, args: xdr.ScVal[]) {
  try {
    return await invokeOnce(signer, method, args);
  } catch (e) {
    if (!(e instanceof RejectedError)) throw e;
    return await invokeOnce(signer, method, args);
  }
}

function toPayment(raw: Record<string, unknown>): Payment {
  return {
    id: Number(raw.id),
    from: String(raw.from),
    to: String(raw.to),
    token: String(raw.token),
    amount: BigInt(raw.amount as bigint),
    memo: String(raw.memo ?? ""),
    createdAt: Number(raw.created_at),
    releaseAt: Number(raw.release_at),
    status: Number(raw.status) as Status,
    instant: Boolean(raw.instant),
    settledAt: Number(raw.settled_at ?? 0),
    kind: Number(raw.kind ?? 0) as Kind,
    referee: raw.referee ? String(raw.referee) : undefined,
  };
}

function toStanding(raw: Record<string, unknown>): Standing {
  return {
    senders: Number(raw.senders ?? 0),
    undoers: Number(raw.undoers ?? 0),
    delivered: Number(raw.delivered ?? 0),
    undone: Number(raw.undone ?? 0),
    returned: Number(raw.returned ?? 0),
    refunded: Number(raw.refunded ?? 0),
  };
}

function toRequest(raw: Record<string, unknown>): MoneyRequest {
  return {
    id: Number(raw.id),
    requester: String(raw.requester),
    payer: String(raw.payer),
    token: String(raw.token),
    amount: BigInt(raw.amount as bigint),
    memo: String(raw.memo ?? ""),
    createdAt: Number(raw.created_at),
    status: Number(raw.status) as RequestStatus,
    payment: Number(raw.payment ?? 0),
  };
}

function toSchedule(raw: Record<string, unknown>): Schedule {
  return {
    id: Number(raw.id),
    from: String(raw.from),
    to: String(raw.to),
    token: String(raw.token),
    amount: BigInt(raw.amount as bigint),
    memo: String(raw.memo ?? ""),
    every: Number(raw.every),
    hold: Number(raw.hold),
    nextAt: Number(raw.next_at),
    left: Number(raw.left),
    active: Boolean(raw.active),
    payments: ((raw.payments as unknown[]) ?? []).map(Number),
  };
}

// ---- reads ---------------------------------------------------------------

export async function refereeing(referee: string): Promise<Payment[]> {
  const list = (await simulate("refereeing", [addr(referee)])) as Record<string, unknown>[];
  return list.map(toPayment);
}

export async function requestsFor(payer: string): Promise<MoneyRequest[]> {
  const list = (await simulate("requests_for", [addr(payer)])) as Record<string, unknown>[];
  return list.map(toRequest);
}

export async function requestsBy(requester: string): Promise<MoneyRequest[]> {
  const list = (await simulate("requests_by", [addr(requester)])) as Record<string, unknown>[];
  return list.map(toRequest);
}

export async function schedulesBy(from: string): Promise<Schedule[]> {
  const list = (await simulate("schedules_by", [addr(from)])) as Record<string, unknown>[];
  return list.map(toSchedule);
}

/** The account behind a username, or null. */
export async function resolveName(name: string): Promise<string | null> {
  const r = await simulate("resolve", [nativeToScVal(name, { type: "string" })]);
  return r ? String(r) : null;
}

/** The username an account has claimed, or null. */
export async function nameOf(account: string): Promise<string | null> {
  const r = await simulate("name_of", [addr(account)]);
  return r ? String(r) : null;
}

export async function outgoing(owner: string): Promise<Payment[]> {
  const list = (await simulate("outgoing", [addr(owner)])) as Record<string, unknown>[];
  return list.map(toPayment);
}

export async function incoming(owner: string): Promise<Payment[]> {
  const list = (await simulate("incoming", [addr(owner)])) as Record<string, unknown>[];
  return list.map(toPayment);
}

export async function standing(account: string): Promise<Standing> {
  return toStanding((await simulate("standing", [addr(account)])) as Record<string, unknown>);
}

export async function isTrusted(owner: string, contact: string): Promise<boolean> {
  return Boolean(await simulate("is_trusted", [addr(owner), addr(contact)]));
}

export async function historyWith(from: string, to: string): Promise<{ sent: number; undone: number }> {
  const [sent, undone] = (await simulate("history_with", [addr(from), addr(to)])) as [number, number];
  return { sent: Number(sent), undone: Number(undone) };
}

/** Balance of any Stellar Asset Contract token. 0 if the account can't hold it. */
export async function balance(token: Token, account: string): Promise<bigint> {
  try {
    return BigInt(await simulate("balance", [addr(account)], token.contract));
  } catch {
    return BigInt(0);
  }
}

/**
 * Can this account receive the token? XLM always; other assets need the
 * account to have opted in (a trustline). Contract addresses always can.
 */
export async function canHold(token: Token, account: string): Promise<boolean> {
  if (!token.asset || account.startsWith("C")) return true;
  const key = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(account).xdrAccountId(),
      asset: token.asset.toTrustLineXDRObject(),
    }),
  );
  const res = await withTimeout(fastest((srv) => srv.getLedgerEntries(key)), CALL_TIMEOUT_MS);
  return res.entries.length > 0;
}

export async function accountExists(account: string): Promise<boolean> {
  try {
    await fastest((srv) => srv.getAccount(account));
    return true;
  } catch {
    return false;
  }
}

export async function fund(account: string): Promise<void> {
  await servers[0].fundAddress(account);
}

let latestClose = 0;

/**
 * When we ask a second server to submit, it can refuse a transaction the
 * first one already got into a ledger ("bad sequence"). Check before
 * reporting a failure that didn't happen.
 */
async function landedAnyway(hash: string): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    try {
      const r = await fastest((srv) => srv.getTransaction(hash));
      if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return true;
      if (r.status === rpc.Api.GetTransactionStatus.FAILED) return false;
    } catch {
      /* keep looking */
    }
  }
  return false;
}

/**
 * Wait for a submitted transaction to be applied. A transaction is in the
 * same ledger whichever server we ask, so any server that answers will do.
 */
async function waitFor(hash: string) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fastest((srv) => srv.getTransaction(hash));
      if (r.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return r;
    } catch (e) {
      if (!isNetworkTrouble(e)) throw e;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new TxError("Stellar didn't confirm this transaction in time. Check your activity in a minute.", hash);
}

/** Current ledger close time, so countdowns follow the chain, not the laptop clock. */
export async function chainNow(): Promise<number> {
  const l = await withTimeout(fastest((srv) => srv.getLatestLedger()), CALL_TIMEOUT_MS);
  // Servers can be a few ledgers apart; never let the clock run backwards.
  const t = l.closeTime ? Number(l.closeTime) : Math.floor(Date.now() / 1000);
  latestClose = Math.max(latestClose, t);
  return latestClose;
}

// ---- writes --------------------------------------------------------------

export async function send(
  signer: Signer,
  token: Token,
  to: string,
  amount: bigint,
  holdSeconds: number,
  memo: string,
): Promise<{ hash: string; id: number }> {
  const r = await invoke(signer, "send", [
    addr(signer.address),
    addr(to),
    addr(token.contract),
    nativeToScVal(amount, { type: "i128" }),
    u64(holdSeconds),
    nativeToScVal(memo, { type: "string" }),
  ]);
  return { hash: r.hash, id: Number(r.value) };
}

export async function sendProtected(
  signer: Signer,
  token: Token,
  to: string,
  amount: bigint,
  deadlineSeconds: number,
  referee: string,
  memo: string,
): Promise<{ hash: string; id: number }> {
  const r = await invoke(signer, "send_protected", [
    addr(signer.address),
    addr(to),
    addr(token.contract),
    nativeToScVal(amount, { type: "i128" }),
    u64(deadlineSeconds),
    addr(referee),
    nativeToScVal(memo, { type: "string" }),
  ]);
  return { hash: r.hash, id: Number(r.value) };
}

export const confirm = (signer: Signer, id: number) => invoke(signer, "confirm", [u64(id)]);
export const dispute = (signer: Signer, id: number, reason: string) =>
  invoke(signer, "dispute", [u64(id), nativeToScVal(reason, { type: "string" })]);
export const respond = (signer: Signer, id: number, reply: string) =>
  invoke(signer, "respond", [u64(id), nativeToScVal(reply, { type: "string" })]);

export interface DisputeNotes {
  reason: string;
  openedAt: number;
  /** Empty until the seller answers. */
  reply: string;
  repliedAt: number;
}

export async function disputeNotes(id: number): Promise<DisputeNotes | null> {
  const r = (await simulate("dispute_notes", [u64(id)])) as Record<string, unknown> | null;
  if (!r) return null;
  return {
    reason: String(r.reason ?? ""),
    openedAt: Number(r.opened_at ?? 0),
    reply: String(r.reply ?? ""),
    repliedAt: Number(r.replied_at ?? 0),
  };
}
export const settle = (signer: Signer, id: number, toSeller: boolean) =>
  invoke(signer, "settle", [u64(id), nativeToScVal(toSeller)]);

export const setName = (signer: Signer, name: string) =>
  invoke(signer, "set_name", [addr(signer.address), nativeToScVal(name, { type: "string" })]);

export async function request(
  signer: Signer,
  token: Token,
  payer: string,
  amount: bigint,
  memo: string,
): Promise<{ hash: string; id: number }> {
  const r = await invoke(signer, "request", [
    addr(signer.address),
    addr(payer),
    addr(token.contract),
    nativeToScVal(amount, { type: "i128" }),
    nativeToScVal(memo, { type: "string" }),
  ]);
  return { hash: r.hash, id: Number(r.value) };
}

export async function payRequest(signer: Signer, id: number, hold: number) {
  const r = await invoke(signer, "pay_request", [u64(id), u64(hold)]);
  return { hash: r.hash, id: Number(r.value) };
}
export const declineRequest = (signer: Signer, id: number) => invoke(signer, "decline_request", [u64(id)]);
export const cancelRequest = (signer: Signer, id: number) => invoke(signer, "cancel_request", [u64(id)]);

export async function schedule(
  signer: Signer,
  token: Token,
  to: string,
  amount: bigint,
  every: number,
  count: number,
  hold: number,
  memo: string,
): Promise<{ hash: string; id: number }> {
  const r = await invoke(signer, "schedule", [
    addr(signer.address),
    addr(to),
    addr(token.contract),
    nativeToScVal(amount, { type: "i128" }),
    u64(every),
    nativeToScVal(count, { type: "u32" }),
    u64(hold),
    nativeToScVal(memo, { type: "string" }),
  ]);
  return { hash: r.hash, id: Number(r.value) };
}
export const runSchedule = (signer: Signer, id: number) => invoke(signer, "run_schedule", [u64(id)]);
export const stopSchedule = (signer: Signer, id: number) => invoke(signer, "stop_schedule", [u64(id)]);

export const undo = (signer: Signer, id: number) => invoke(signer, "undo", [u64(id)]);
export const release = (signer: Signer, id: number) => invoke(signer, "release", [u64(id)]);
export const sendBack = (signer: Signer, id: number) => invoke(signer, "send_back", [u64(id)]);
export const setTrusted = (signer: Signer, contact: string, trusted: boolean) =>
  invoke(signer, "set_trusted", [addr(signer.address), addr(contact), nativeToScVal(trusted)]);

/** Submit ordinary (non-contract) Stellar operations, e.g. a trustline or a swap. */
async function submitClassic(signer: Signer, ops: xdr.Operation[], memo?: Memo): Promise<{ hash: string }> {
  const account = await fastest((srv) => srv.getAccount(signer.address));
  const builder = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 10),
    networkPassphrase: NETWORK_PASSPHRASE,
    memo,
  });
  for (const op of ops) builder.addOperation(op);
  const tx = builder.setTimeout(60).build();
  const signed = TransactionBuilder.fromXDR(await signer.sign(tx.toXDR()), NETWORK_PASSPHRASE);
  const sent = await fastest((srv) => srv.sendTransaction(signed));
  if (sent.status === "ERROR" && !(await landedAnyway(sent.hash)))
    throw new TxError("The network refused this transaction.", sent.hash);
  const done = await waitFor(sent.hash);
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new TxError("The network rejected this transaction.", sent.hash);
  }
  return { hash: sent.hash };
}

function base64ToHex(b64: string): string {
  return Array.from(atob(b64), (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

/** A plain Stellar payment with a memo, the way anchors expect to be paid. */
export function payAnchor(
  signer: Signer,
  token: Token,
  to: string,
  amount: string,
  memo: { type: "text" | "id" | "hash"; value: string } | null,
) {
  const m = !memo
    ? undefined
    : memo.type === "id"
      ? Memo.id(memo.value)
      : memo.type === "hash"
        ? Memo.hash(base64ToHex(memo.value))
        : Memo.text(memo.value);
  return submitClassic(
    signer,
    [Operation.payment({ destination: to, asset: token.asset ?? Asset.native(), amount })],
    m,
  );
}

/** Opt this account in to holding the token. */
export function enableToken(signer: Signer, token: Token) {
  if (!token.asset) return Promise.resolve({ hash: "" });
  return submitClassic(signer, [Operation.changeTrust({ asset: token.asset })]);
}

/**
 * Swap XLM for the token on Stellar's built-in exchange, into the same
 * account. On testnet this is how test people get test USDC.
 */
export function swapXlmFor(signer: Signer, token: Token, xlm: string) {
  if (!token.asset) throw new Error("Nothing to swap for XLM itself.");
  return submitClassic(signer, [
    Operation.pathPaymentStrictSend({
      sendAsset: Asset.native(),
      sendAmount: xlm,
      destination: signer.address,
      destAsset: token.asset,
      destMin: "0.0000001",
      path: [],
    }),
  ]);
}

/**
 * How much XLM it takes to end up with exactly `amount` of `token`, from
 * Stellar's built-in exchange. Null if there's no route.
 */
type PathRecord = {
  source_amount: string;
  path: { asset_type: string; asset_code?: string; asset_issuer?: string }[];
};

/** Horizon's cheapest way to pay `amount` of `token` with XLM, best first. */
async function bestPath(token: Token, amount: bigint): Promise<PathRecord | null> {
  if (!token.asset) return null;
  const url = `${HORIZON_URL}/paths/strict-receive?source_assets=native&destination_asset_type=credit_alphanum4&destination_asset_code=${token.asset.getCode()}&destination_asset_issuer=${token.asset.getIssuer()}&destination_amount=${toDecimal(amount)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const body = (await res.json()) as { _embedded?: { records?: PathRecord[] } };
  return body._embedded?.records?.[0] ?? null;
}

export async function quoteXlmFor(token: Token, amount: bigint): Promise<bigint | null> {
  if (!token.asset) return amount;
  const best = await bestPath(token, amount);
  if (!best) return null;
  return BigInt(Math.round(Number(best.source_amount) * 1e7));
}

/**
 * Buy exactly `amount` of `token` with XLM, spending at most `maxXlm`. It takes
 * the same route the quote priced: often that hops through another asset, and
 * the direct XLM to USDC market alone can cost several times more.
 */
export async function buyExact(signer: Signer, token: Token, amount: bigint, maxXlm: bigint) {
  if (!token.asset) throw new Error("Nothing to buy for XLM itself.");
  const best = await bestPath(token, amount);
  const path = (best?.path ?? []).map((a) =>
    a.asset_type === "native" ? Asset.native() : new Asset(a.asset_code!, a.asset_issuer!),
  );
  return submitClassic(signer, [
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: toDecimal(maxXlm),
      destination: signer.address,
      destAsset: token.asset,
      destAmount: toDecimal(amount),
      path,
    }),
  ]);
}

function toDecimal(stroops: bigint): string {
  const s = stroops.toString().padStart(8, "0");
  return `${s.slice(0, -7)}.${s.slice(-7)}`;
}

export function keypairSigner(secret: string): Signer {
  const kp = Keypair.fromSecret(secret);
  return {
    address: kp.publicKey(),
    async sign(txXdr) {
      const tx = TransactionBuilder.fromXDR(txXdr, NETWORK_PASSPHRASE);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
}

export function isAccountAddress(a: string): boolean {
  try {
    Keypair.fromPublicKey(a.trim());
    return true;
  } catch {
    return false;
  }
}
