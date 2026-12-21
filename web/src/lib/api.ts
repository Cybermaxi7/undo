import { Keypair } from "@stellar/stellar-sdk";
import { tokenByContract, type Token } from "./config";
import * as chain from "./stellar";
import { Status, type Payment, type Signer, type Standing } from "./stellar";

export { Status };
export type { Payment, Signer, Standing };

export interface Api {
  outgoing(owner: string): Promise<Payment[]>;
  incoming(owner: string): Promise<Payment[]>;
  standing(account: string): Promise<Standing>;
  isTrusted(owner: string, contact: string): Promise<boolean>;
  historyWith(from: string, to: string): Promise<{ sent: number; undone: number }>;
  balance(token: Token, account: string): Promise<bigint>;
  canHold(token: Token, account: string): Promise<boolean>;
  accountExists(account: string): Promise<boolean>;
  fund(account: string): Promise<void>;
  chainNow(): Promise<number>;
  send(
    signer: Signer,
    token: Token,
    to: string,
    amount: bigint,
    hold: number,
    memo: string,
  ): Promise<{ hash: string; id: number }>;
  undo(signer: Signer, id: number): Promise<{ hash: string }>;
  release(signer: Signer, id: number): Promise<{ hash: string }>;
  sendBack(signer: Signer, id: number): Promise<{ hash: string }>;
  setTrusted(signer: Signer, contact: string, trusted: boolean): Promise<{ hash: string }>;
  enableToken(signer: Signer, token: Token): Promise<{ hash: string }>;
  swapXlmFor(signer: Signer, token: Token, xlm: string): Promise<{ hash: string }>;
}

const live: Api = {
  outgoing: chain.outgoing,
  incoming: chain.incoming,
  standing: chain.standing,
  isTrusted: chain.isTrusted,
  historyWith: chain.historyWith,
  balance: chain.balance,
  canHold: chain.canHold,
  accountExists: chain.accountExists,
  fund: chain.fund,
  chainNow: chain.chainNow,
  send: chain.send,
  undo: chain.undo,
  release: chain.release,
  sendBack: chain.sendBack,
  setTrusted: chain.setTrusted,
  enableToken: chain.enableToken,
  swapXlmFor: chain.swapXlmFor,
};

/**
 * Preview mode: the same rules as the Soroban contract, kept in memory.
 * Only used when NEXT_PUBLIC_UNDO_MOCK=1, to work on the interface without
 * a network. The deployed app never loads it.
 */
function preview(): Api {
  const STROOP = BigInt(10_000_000);
  const balances = new Map<string, bigint>();
  const holders = new Set<string>();
  const payments: Payment[] = [];
  const trusted = new Set<string>();
  const pairs = new Map<string, { sent: number; undone: number }>();
  const standings = new Map<string, Standing>();
  const blank = (): Standing => ({ senders: 0, undoers: 0, delivered: 0, undone: 0, returned: 0 });
  const st = (a: string) => standings.get(a) ?? (standings.set(a, blank()), standings.get(a)!);
  const now = () => Math.floor(Date.now() / 1000);
  const hash = () => Keypair.random().publicKey().slice(1, 65).toLowerCase().padEnd(64, "0");
  const wait = (ms = 450) => new Promise((r) => setTimeout(r, ms));
  const k = (token: string, a: string) => `${token}:${a}`;
  const bal = (token: string, a: string) => balances.get(k(token, a)) ?? BigInt(0);
  const ESCROW = "CONTRACT";
  const move = (token: string, from: string, to: string, amt: bigint) => {
    if (bal(token, from) < amt) throw new chain.TxError("Not enough money in this account for that payment and its fee.");
    balances.set(k(token, from), bal(token, from) - amt);
    balances.set(k(token, to), bal(token, to) + amt);
  };
  const holds = (token: string, a: string) => a === ESCROW || token === "XLM" || holders.has(k(token, a));
  const get = (id: number) => {
    const p = payments.find((x) => x.id === id);
    if (!p) throw new chain.TxError("That payment doesn't exist.");
    return p;
  };
  // Preview balances are keyed by token code.
  const code = (t: Token) => t.code;

  return {
    async outgoing(o) {
      return payments.filter((p) => p.from === o).slice().reverse().slice(0, 50).map((p) => ({ ...p }));
    },
    async incoming(o) {
      return payments.filter((p) => p.to === o).slice().reverse().slice(0, 50).map((p) => ({ ...p }));
    },
    async standing(a) {
      return { ...st(a) };
    },
    async isTrusted(o, c) {
      return trusted.has(`${o}>${c}`);
    },
    async historyWith(f, t) {
      return { ...(pairs.get(`${f}>${t}`) ?? { sent: 0, undone: 0 }) };
    },
    async balance(t, a) {
      return bal(code(t), a);
    },
    async canHold(t, a) {
      return holds(code(t), a);
    },
    async accountExists(a) {
      return balances.has(k("XLM", a));
    },
    async fund(a) {
      await wait(700);
      balances.set(k("XLM", a), bal("XLM", a) + BigInt(10_000) * STROOP);
    },
    async chainNow() {
      return now();
    },
    async send(s, t, to, amount, hold, memo) {
      await wait();
      if (s.address === to) throw new chain.TxError("You can't send money to yourself.");
      const instant = trusted.has(`${s.address}>${to}`);
      if (!instant && hold < 30) throw new chain.TxError("Pick a hold of at least 30 seconds.");
      move(code(t), s.address, instant ? to : ESCROW, amount);
      const now0 = now();
      const p: Payment = {
        id: payments.length + 1,
        from: s.address,
        to,
        token: t.contract,
        amount,
        memo,
        createdAt: now0,
        releaseAt: instant ? now0 : now0 + hold,
        status: instant ? Status.Delivered : Status.Held,
        instant,
        settledAt: instant ? now0 : 0,
      };
      payments.push(p);
      const key = `${s.address}>${to}`;
      const pair = pairs.get(key) ?? { sent: 0, undone: 0 };
      if (pair.sent === 0) st(to).senders++;
      pair.sent++;
      pairs.set(key, pair);
      if (instant) st(to).delivered++;
      return { hash: hash(), id: p.id };
    },
    async undo(_s, id) {
      await wait();
      const p = get(id);
      if (p.status !== Status.Held) throw new chain.TxError("That payment has already been settled.");
      if (now() >= p.releaseAt) throw new chain.TxError("The undo window has closed. The money is on its way to the recipient.");
      move(tokenCode(p.token), ESCROW, p.from, p.amount);
      p.status = Status.Undone;
      p.settledAt = now();
      const pair = pairs.get(`${p.from}>${p.to}`)!;
      if (pair.undone === 0) st(p.to).undoers++;
      pair.undone++;
      st(p.to).undone++;
      return { hash: hash() };
    },
    async release(_s, id) {
      await wait();
      const p = get(id);
      if (p.status !== Status.Held) throw new chain.TxError("That payment has already been settled.");
      if (now() < p.releaseAt) throw new chain.TxError("This payment is still in its undo window.");
      const c = tokenCode(p.token);
      if (holds(c, p.to)) {
        move(c, ESCROW, p.to, p.amount);
        p.status = Status.Delivered;
        st(p.to).delivered++;
      } else {
        move(c, ESCROW, p.from, p.amount);
        p.status = Status.Bounced;
      }
      p.settledAt = now();
      return { hash: hash() };
    },
    async sendBack(_s, id) {
      await wait();
      const p = get(id);
      if (p.status !== Status.Held) throw new chain.TxError("That payment has already been settled.");
      move(tokenCode(p.token), ESCROW, p.from, p.amount);
      p.status = Status.Returned;
      p.settledAt = now();
      st(p.to).returned++;
      return { hash: hash() };
    },
    async setTrusted(s, c, t) {
      await wait();
      const key = `${s.address}>${c}`;
      if (t) trusted.add(key);
      else trusted.delete(key);
      return { hash: hash() };
    },
    async enableToken(s, t) {
      await wait();
      holders.add(k(code(t), s.address));
      return { hash: hash() };
    },
    async swapXlmFor(s, t, xlm) {
      await wait();
      const spend = BigInt(Math.round(Number(xlm) * 1e7));
      // Roughly the testnet rate: 1 XLM buys about 0.12 USDC.
      const get = (spend * BigInt(12)) / BigInt(100);
      move("XLM", s.address, "MARKET", spend);
      balances.set(k(code(t), s.address), bal(code(t), s.address) + get);
      return { hash: hash() };
    },
  };

  function tokenCode(contract: string) {
    return tokenByContract(contract)?.code ?? "XLM";
  }
}

export const IS_PREVIEW = process.env.NEXT_PUBLIC_UNDO_MOCK === "1";
export const api: Api = IS_PREVIEW ? preview() : live;
