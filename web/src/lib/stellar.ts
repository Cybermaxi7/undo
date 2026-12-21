import {
  Account,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { CONTRACT_ID, NETWORK_PASSPHRASE, RPC_URL, type Token } from "./config";

export const server = new rpc.Server(RPC_URL, { allowHttp: RPC_URL.startsWith("http://") });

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
}

export interface Standing {
  senders: number;
  undoers: number;
  delivered: number;
  undone: number;
  returned: number;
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

async function simulate(method: string, args: xdr.ScVal[], contractId = CONTRACT_ID) {
  const tx = new TransactionBuilder(new Account(READ_SOURCE, "0"), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new TxError(explain(sim.error));
  if (!sim.result) throw new TxError(`No result from ${method}`);
  return scValToNative(sim.result.retval);
}

async function invokeOnce(signer: Signer, method: string, args: xdr.ScVal[]) {
  const account = await server.getAccount(signer.address);
  const built = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(CONTRACT_ID).call(method, ...args))
    .setTimeout(60)
    .build();

  let prepared;
  try {
    prepared = await server.prepareTransaction(built);
  } catch (e) {
    throw new TxError(explain(String((e as Error).message ?? e)));
  }

  const signed = TransactionBuilder.fromXDR(await signer.sign(prepared.toXDR()), NETWORK_PASSPHRASE);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") {
    throw new TxError(explain(JSON.stringify(sent.errorResult ?? sent)), sent.hash);
  }

  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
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
  };
}

function toStanding(raw: Record<string, unknown>): Standing {
  return {
    senders: Number(raw.senders ?? 0),
    undoers: Number(raw.undoers ?? 0),
    delivered: Number(raw.delivered ?? 0),
    undone: Number(raw.undone ?? 0),
    returned: Number(raw.returned ?? 0),
  };
}

// ---- reads ---------------------------------------------------------------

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
  const res = await server.getLedgerEntries(key);
  return res.entries.length > 0;
}

export async function accountExists(account: string): Promise<boolean> {
  try {
    await server.getAccount(account);
    return true;
  } catch {
    return false;
  }
}

export async function fund(account: string): Promise<void> {
  await server.fundAddress(account);
}

/** Current ledger close time, so countdowns follow the chain, not the laptop clock. */
export async function chainNow(): Promise<number> {
  const l = await server.getLatestLedger();
  return l.closeTime ? Number(l.closeTime) : Math.floor(Date.now() / 1000);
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

export const undo = (signer: Signer, id: number) => invoke(signer, "undo", [u64(id)]);
export const release = (signer: Signer, id: number) => invoke(signer, "release", [u64(id)]);
export const sendBack = (signer: Signer, id: number) => invoke(signer, "send_back", [u64(id)]);
export const setTrusted = (signer: Signer, contact: string, trusted: boolean) =>
  invoke(signer, "set_trusted", [addr(signer.address), addr(contact), nativeToScVal(trusted)]);

/** Submit ordinary (non-contract) Stellar operations, e.g. a trustline or a swap. */
async function submitClassic(signer: Signer, ops: xdr.Operation[]): Promise<{ hash: string }> {
  const account = await server.getAccount(signer.address);
  const builder = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 10),
    networkPassphrase: NETWORK_PASSPHRASE,
  });
  for (const op of ops) builder.addOperation(op);
  const tx = builder.setTimeout(60).build();
  const signed = TransactionBuilder.fromXDR(await signer.sign(tx.toXDR()), NETWORK_PASSPHRASE);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") throw new TxError("The network refused this transaction.", sent.hash);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new TxError("The network rejected this transaction.", sent.hash);
  }
  return { hash: sent.hash };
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
