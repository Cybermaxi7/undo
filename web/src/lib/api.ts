import { Keypair } from "@stellar/stellar-sdk";
import { tokenByContract, type Token } from "./config";
import * as chain from "./stellar";
import {
  Kind,
  RequestStatus,
  Status,
  type DisputeNotes,
  type MoneyRequest,
  type Payment,
  type Schedule,
  type Signer,
  type Standing,
} from "./stellar";

export { Kind, RequestStatus, Status };
export type { DisputeNotes, MoneyRequest, Payment, Schedule, Signer, Standing };

type Done = Promise<{ hash: string }>;
type Made = Promise<{ hash: string; id: number }>;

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

  // Protected purchases
  sendProtected(
    signer: Signer,
    token: Token,
    to: string,
    amount: bigint,
    deadline: number,
    referee: string,
    memo: string,
  ): Made;
  confirm(signer: Signer, id: number): Done;
  dispute(signer: Signer, id: number, reason: string): Done;
  respond(signer: Signer, id: number, reply: string): Done;
  disputeNotes(id: number): Promise<DisputeNotes | null>;
  settle(signer: Signer, id: number, toSeller: boolean): Done;
  refereeing(referee: string): Promise<Payment[]>;

  // Usernames
  setName(signer: Signer, name: string): Done;
  resolveName(name: string): Promise<string | null>;
  nameOf(account: string): Promise<string | null>;

  // Requests
  request(signer: Signer, token: Token, payer: string, amount: bigint, memo: string): Made;
  payRequest(signer: Signer, id: number, hold: number): Made;
  declineRequest(signer: Signer, id: number): Done;
  cancelRequest(signer: Signer, id: number): Done;
  requestsFor(payer: string): Promise<MoneyRequest[]>;
  requestsBy(requester: string): Promise<MoneyRequest[]>;

  // Schedules
  schedule(
    signer: Signer,
    token: Token,
    to: string,
    amount: bigint,
    every: number,
    count: number,
    hold: number,
    memo: string,
  ): Made;
  runSchedule(signer: Signer, id: number): Done;
  stopSchedule(signer: Signer, id: number): Done;
  schedulesBy(from: string): Promise<Schedule[]>;

  // Paying in another currency
  quoteXlmFor(token: Token, amount: bigint): Promise<bigint | null>;
  buyExact(signer: Signer, token: Token, amount: bigint, maxXlm: bigint): Done;
  payAnchor(
    signer: Signer,
    token: Token,
    to: string,
    amount: string,
    memo: { type: "text" | "id" | "hash"; value: string } | null,
  ): Done;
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
  sendProtected: chain.sendProtected,
  confirm: chain.confirm,
  dispute: chain.dispute,
  respond: chain.respond,
  disputeNotes: chain.disputeNotes,
  settle: chain.settle,
  refereeing: chain.refereeing,
  setName: chain.setName,
  resolveName: chain.resolveName,
  nameOf: chain.nameOf,
  request: chain.request,
  payRequest: chain.payRequest,
  declineRequest: chain.declineRequest,
  cancelRequest: chain.cancelRequest,
  requestsFor: chain.requestsFor,
  requestsBy: chain.requestsBy,
  schedule: chain.schedule,
  runSchedule: chain.runSchedule,
  stopSchedule: chain.stopSchedule,
  schedulesBy: chain.schedulesBy,
  quoteXlmFor: chain.quoteXlmFor,
  buyExact: chain.buyExact,
  payAnchor: chain.payAnchor,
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
  const blank = (): Standing => ({ senders: 0, undoers: 0, delivered: 0, undone: 0, returned: 0, refunded: 0 });
  const names = new Map<string, string>();
  const requests: MoneyRequest[] = [];
  const schedules: Schedule[] = [];
  const notes = new Map<number, DisputeNotes>();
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
        kind: Kind.Timed,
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
      if (p.kind === Kind.Protected) throw new chain.TxError("Protected purchases can't be undone. Confirm it, or report a problem.");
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
      if (p.status !== Status.Held && p.status !== Status.Disputed) throw new chain.TxError("That payment has already been settled.");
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
    async sendProtected(s, t, to, amount, deadline, referee, memo) {
      await wait();
      if (referee === s.address || referee === to)
        throw new chain.TxError("The referee has to be someone other than the buyer and the seller.");
      move(code(t), s.address, ESCROW, amount);
      const t0 = now();
      const p: Payment = {
        id: payments.length + 1,
        from: s.address,
        to,
        token: t.contract,
        amount,
        memo,
        createdAt: t0,
        releaseAt: t0 + deadline,
        status: Status.Held,
        instant: false,
        settledAt: 0,
        kind: Kind.Protected,
        referee,
      };
      payments.push(p);
      const key = `${s.address}>${to}`;
      const pair = pairs.get(key) ?? { sent: 0, undone: 0 };
      if (pair.sent === 0) st(to).senders++;
      pair.sent++;
      pairs.set(key, pair);
      return { hash: hash(), id: p.id };
    },
    async confirm(_s, id) {
      await wait();
      const p = get(id);
      if (p.status !== Status.Held) throw new chain.TxError("That payment has already been settled.");
      move(tokenCode(p.token), ESCROW, p.to, p.amount);
      p.status = Status.Delivered;
      p.settledAt = now();
      st(p.to).delivered++;
      return { hash: hash() };
    },
    async dispute(_s, id, reason) {
      await wait();
      const p = get(id);
      if (p.status !== Status.Held) throw new chain.TxError("That payment has already been settled.");
      p.status = Status.Disputed;
      notes.set(id, { reason, openedAt: now(), reply: "", repliedAt: 0 });
      return { hash: hash() };
    },
    async respond(_s, id, reply) {
      await wait();
      const n = notes.get(id);
      if (!n || get(id).status !== Status.Disputed) throw new chain.TxError("That purchase isn't disputed.");
      notes.set(id, { ...n, reply, repliedAt: now() });
      return { hash: hash() };
    },
    async disputeNotes(id) {
      const n = notes.get(id);
      return n ? { ...n } : null;
    },
    async settle(_s, id, toSeller) {
      await wait();
      const p = get(id);
      if (p.status !== Status.Disputed) throw new chain.TxError("That purchase isn't disputed.");
      move(tokenCode(p.token), ESCROW, toSeller ? p.to : p.from, p.amount);
      p.status = toSeller ? Status.Delivered : Status.Refunded;
      p.settledAt = now();
      if (!toSeller) st(p.to).refunded++;
      return { hash: hash() };
    },
    async refereeing(r) {
      return payments.filter((p) => p.referee === r).slice().reverse().map((p) => ({ ...p }));
    },
    async setName(s, name) {
      await wait();
      if (!/^[a-z0-9_]{3,20}$/.test(name))
        throw new chain.TxError("Usernames are 3 to 20 characters: lowercase letters, numbers and _.");
      for (const [a, n] of names) if (n === name && a !== s.address) throw new chain.TxError("That username is taken. Try another.");
      names.set(s.address, name);
      return { hash: hash() };
    },
    async resolveName(name) {
      for (const [a, n] of names) if (n === name) return a;
      return null;
    },
    async nameOf(a) {
      return names.get(a) ?? null;
    },
    async request(s, t, payer, amount, memo) {
      await wait();
      const r: MoneyRequest = {
        id: requests.length + 1,
        requester: s.address,
        payer,
        token: t.contract,
        amount,
        memo,
        createdAt: now(),
        status: RequestStatus.Open,
        payment: 0,
      };
      requests.push(r);
      return { hash: hash(), id: r.id };
    },
    async payRequest(s, id, hold) {
      const r = requests.find((x) => x.id === id)!;
      if (r.status !== RequestStatus.Open) throw new chain.TxError("That request has already been paid, declined or cancelled.");
      const t = { code: tokenCode(r.token), contract: r.token } as Token;
      const res = await this.send(s, t, r.requester, r.amount, hold, r.memo);
      r.status = RequestStatus.Paid;
      r.payment = res.id;
      return res;
    },
    async declineRequest(_s, id) {
      await wait();
      requests.find((x) => x.id === id)!.status = RequestStatus.Declined;
      return { hash: hash() };
    },
    async cancelRequest(_s, id) {
      await wait();
      requests.find((x) => x.id === id)!.status = RequestStatus.Cancelled;
      return { hash: hash() };
    },
    async requestsFor(payer) {
      return requests.filter((r) => r.payer === payer).slice().reverse().map((r) => ({ ...r }));
    },
    async requestsBy(req) {
      return requests.filter((r) => r.requester === req).slice().reverse().map((r) => ({ ...r }));
    },
    async schedule(s, t, to, amount, every, count, hold, memo) {
      await wait();
      const sc: Schedule = {
        id: schedules.length + 1,
        from: s.address,
        to,
        token: t.contract,
        amount,
        memo,
        every,
        hold,
        nextAt: now(),
        left: count,
        active: true,
        payments: [],
      };
      schedules.push(sc);
      return { hash: hash(), id: sc.id };
    },
    async runSchedule(s, id) {
      const sc = schedules.find((x) => x.id === id)!;
      if (!sc.active) throw new chain.TxError("This schedule has finished or been stopped.");
      if (now() < sc.nextAt) throw new chain.TxError("The next payment in this schedule isn't due yet.");
      const t = { code: tokenCode(sc.token), contract: sc.token } as Token;
      const from = { address: sc.from, sign: s.sign };
      const res = await this.send(from, t, sc.to, sc.amount, sc.hold, sc.memo);
      sc.payments.unshift(res.id);
      sc.left--;
      sc.nextAt += sc.every;
      if (sc.left === 0) sc.active = false;
      return { hash: res.hash };
    },
    async stopSchedule(_s, id) {
      await wait();
      schedules.find((x) => x.id === id)!.active = false;
      return { hash: hash() };
    },
    async schedulesBy(from) {
      return schedules.filter((x) => x.from === from).slice().reverse().map((x) => ({ ...x, payments: [...x.payments] }));
    },
    async quoteXlmFor(_t, amount) {
      // Roughly the testnet rate: 1 USDC costs about 8.3 XLM.
      return (amount * BigInt(83)) / BigInt(10);
    },
    async buyExact(s, t, amount, maxXlm) {
      await wait();
      move("XLM", s.address, "MARKET", (amount * BigInt(83)) / BigInt(10) > maxXlm ? maxXlm : (amount * BigInt(83)) / BigInt(10));
      balances.set(k(code(t), s.address), bal(code(t), s.address) + amount);
      return { hash: hash() };
    },
    async payAnchor(s, t, _to, amount) {
      await wait();
      move(code(t), s.address, "ANCHOR", BigInt(Math.round(Number(amount) * 1e7)));
      return { hash: hash() };
    },
  };

  function tokenCode(contract: string) {
    return tokenByContract(contract)?.code ?? "XLM";
  }
}

export const IS_PREVIEW = process.env.NEXT_PUBLIC_UNDO_MOCK === "1";
export const api: Api = IS_PREVIEW ? preview() : live;
