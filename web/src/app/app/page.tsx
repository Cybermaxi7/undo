"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DisputeThread, NoteForm } from "@/components/Dispute";
import { HeldCard } from "@/components/HeldCard";
import { MoneyTools } from "@/components/MoneyTools";
import { GetPaid } from "@/components/GetPaid";
import { RepeatPanel } from "@/components/RepeatPanel";
import { RequestPanel } from "@/components/RequestPanel";
import { SendPanel, type Balances, type Sent } from "@/components/SendPanel";
import { Wordmark } from "@/components/Wordmark";
import {
  api,
  IS_PREVIEW,
  Kind,
  RequestStatus,
  Status,
  type DisputeNotes,
  type MoneyRequest,
  type Payment,
  type Schedule,
  type Signer,
} from "@/lib/api";
import { PEOPLE, forgetCast, loadCast, refereeFor, setUpCast, signerFor, type Person, type SetupStep } from "@/lib/cast";
import { CONTRACT_ID, EXPLORER, REFEREE, REPEATS, TOKENS, tokenByContract } from "@/lib/config";
import { loadContacts, saveContact, takePaymentRequest, type Contact, type PaymentRequest } from "@/lib/contacts";
import { formatAmount, formatBalance, formatCountdown, formatWhen, initials, shortAddress } from "@/lib/format";
import { connectFreighter } from "@/lib/wallet";

interface Me {
  address: string;
  name: string;
  signer: Signer;
  kind: "cast" | "wallet";
}

const asMe = (p: Person): Me => ({ address: p.address, name: p.name, signer: signerFor(p), kind: "cast" });

export default function AppPage() {
  const [stage, setStage] = useState<"choose" | "setup" | "ready">("choose");
  const [cast, setCast] = useState<Person[] | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [steps, setSteps] = useState<SetupStep[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const saved = loadCast();
    if (saved) {
      setCast(saved);
      setMe(asMe(saved[0]));
      setStage("ready");
    }
  }, []);

  async function startWithCast() {
    setError(null);
    setStage("setup");
    try {
      const people = await setUpCast(setSteps);
      setCast(people);
      setMe(asMe(people[0]));
      setStage("ready");
    } catch (e) {
      setError(`Setup stopped: ${(e as Error).message} Testnet is sometimes slow; press Try again.`);
    }
  }

  async function startWithWallet() {
    setError(null);
    try {
      const signer = await connectFreighter();
      setMe({ address: signer.address, name: "You", signer, kind: "wallet" });
      setStage("ready");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function reset() {
    forgetCast();
    setCast(null);
    setMe(null);
    setSteps([]);
    setStage("choose");
  }

  if (!CONTRACT_ID && !IS_PREVIEW) {
    return (
      <Shell>
        <section className="gate">
          <h1 className="gate__title">The contract isn&apos;t deployed yet</h1>
          <p>
            Run <code>./scripts/deploy.sh</code> from the project root. It builds the contract, deploys it
            to Stellar testnet and writes its address into <code>web/.env.local</code>. Then restart this
            app.
          </p>
        </section>
      </Shell>
    );
  }

  if (stage === "ready" && me) {
    return (
      <Wallet
        me={me}
        cast={cast}
        onSwitch={(p) => setMe(asMe(p))}
        onReset={reset}
      />
    );
  }

  return (
    <Shell>
      <section className="gate">
        <h1 className="gate__title">Try Undo</h1>
        {stage === "choose" ? (
          <>
            <p>
              The quickest way is with five test people we create for you on Stellar testnet. You can switch
              between them at any time to see each side of a payment.
            </p>
            <ul className="cast-list">
              {PEOPLE.map((p) => (
                <li key={p.role}>
                  <span className="avatar" aria-hidden="true">
                    {initials(p.name)}
                  </span>
                  <span>
                    <strong>{p.name}</strong> <span className="quiet">@{p.handle}</span>
                    <br />
                    <span className="cast-list__about">{p.about}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="gate__fine">Their keys stay in this browser. Everything uses free test money.</p>
            <div className="gate__actions">
              <button className="btn" onClick={startWithCast}>
                Create the test people
              </button>
              <button className="btn btn--ghost" onClick={startWithWallet}>
                Use my own wallet (Freighter)
              </button>
            </div>
            {IS_PREVIEW ? <p className="gate__fine">Preview mode: nothing here touches a network.</p> : null}
          </>
        ) : (
          <>
            <p>This takes under a minute. Every step is a real testnet transaction.</p>
            <ol className="steps" aria-live="polite">
              {steps.map((s) => (
                <li key={s.label} className={`steps__item steps__item--${s.state}`}>
                  <span className="steps__mark" aria-hidden="true" />
                  <span>
                    {s.label}
                    <span className="visually-hidden">
                      {s.state === "done" ? ", done" : s.state === "working" ? ", in progress" : s.state === "failed" ? ", failed" : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
            {error ? (
              <div className="gate__actions">
                <button className="btn" onClick={startWithCast}>
                  Try again
                </button>
              </div>
            ) : null}
          </>
        )}
        {error ? (
          <p className="notice notice--error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="masthead wrap">
        <Wordmark />
      </header>
      <main className="wrap">{children}</main>
    </>
  );
}

type Tab = "send" | "ask" | "repeat" | "paid";
const TABS: { id: Tab; label: string }[] = [
  { id: "send", label: "Send" },
  { id: "ask", label: "Request" },
  { id: "repeat", label: "Repeat" },
  { id: "paid", label: "Get paid" },
];
// Keys for the "working" set, so request and schedule ids don't clash with payment ids.
const REQ = 1_000_000_000;
const SCH = 2_000_000_000;

interface Notice {
  kind: "ok" | "error";
  text: string;
  hash?: string;
}

function Wallet({
  me,
  cast,
  onSwitch,
  onReset,
}: {
  me: Me;
  cast: Person[] | null;
  onSwitch: (p: Person) => void;
  onReset: () => void;
}) {
  const [out, setOut] = useState<Payment[]>([]);
  const [inc, setInc] = useState<Payment[]>([]);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [holdsUsdc, setHoldsUsdc] = useState<boolean | null>(null);
  const [saved, setSaved] = useState<Contact[]>([]);
  const [prefill, setPrefill] = useState<PaymentRequest | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [working, setWorking] = useState<Set<number>>(new Set());
  const [stamped, setStamped] = useState<Set<number>>(new Set());
  // Bumped on every refresh that changes payments, so the send panel re-checks the recipient.
  const [version, setVersion] = useState(0);
  const releasing = useRef<Set<number>>(new Set());
  const [tab, setTab] = useState<Tab>("send");
  const sentToFunding = useRef(false);
  const [asked, setAsked] = useState<MoneyRequest[]>([]);
  const [asking, setAsking] = useState<MoneyRequest[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [disputes, setDisputes] = useState<Payment[]>([]);
  const [handles, setHandles] = useState<Record<string, string | null>>({});
  const running = useRef<Set<string>>(new Set());
  const [notes, setNotes] = useState<Record<number, DisputeNotes | null>>({});
  // Which held card has its note box open: reporting a problem, or the seller replying.
  const [writing, setWriting] = useState<{ id: number; kind: "dispute" | "reply" } | null>(null);

  function onTabKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length].id;
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  }

  // Contacts: the test people plus anyone this account has saved a name for.
  useEffect(() => setSaved(loadContacts(me.address)), [me.address]);
  // A payment link or QR code opened the app: fill in the send form.
  useEffect(() => {
    const req = takePaymentRequest();
    setPrefill(req);
    if (req) {
      sentToFunding.current = true;
      setTab("send");
    }
  }, []);

  const contacts: Contact[] = useMemo(() => {
    const people = (cast ?? []).map((p) => ({ address: p.address, name: p.name }));
    const extra = saved.filter((c) => !people.some((p) => p.address === c.address));
    return [...people, ...extra];
  }, [cast, saved]);

  const unit = (contract: string) => tokenByContract(contract)?.code ?? "";

  const nameOf = useCallback(
    (a: string) => {
      if (a === me.address) return me.kind === "wallet" ? "You" : me.name;
      const known = contacts.find((c) => c.address === a)?.name;
      if (known) return known;
      // A payment link can carry the name its owner goes by.
      if (prefill?.to === a && prefill.name) return prefill.name;
      const h = handles[a];
      return h ? `@${h}` : shortAddress(a);
    },
    [contacts, me, prefill, handles],
  );

  // Requests, schedules and disputes change less often than payments, so
  // they're read on every third tick, and straight after anything you do.
  const tick = useRef(0);
  const refresh = useCallback(async (everything = true) => {
    try {
      const slow = everything || tick.current++ % 3 === 0;
      const extras = slow
        ? Promise.all([
            api.requestsFor(me.address),
            api.requestsBy(me.address),
            api.schedulesBy(me.address),
            api.refereeing(me.address),
          ])
        : null;
      const [o, i, t, h, ...bals] = await Promise.all([
        api.outgoing(me.address),
        api.incoming(me.address),
        api.chainNow(),
        api.canHold(TOKENS[1], me.address),
        ...TOKENS.map((tk) => api.balance(tk, me.address)),
      ]);
      if (extras) {
        const [rf, rb, sc, rr] = await extras;
        setAsked(rf);
        setAsking(rb);
        setSchedules(sc);
        setDisputes(rr.filter((p) => p.status === Status.Disputed));
        // What each side said, for every purchase in dispute that involves this account.
        const ids = [...new Set([...o, ...i, ...rr].filter((p) => p.status === Status.Disputed).map((p) => p.id))];
        if (ids.length) {
          const found = await Promise.all(ids.map((id) => api.disputeNotes(id).catch(() => null)));
          setNotes((n) => ({ ...n, ...Object.fromEntries(ids.map((id, k) => [id, found[k]])) }));
        }
      }
      const sig = (list: Payment[]) => list.map((p) => `${p.id}:${p.status}`).join(",");
      setOut((prev) => {
        if (sig(prev) !== sig(o)) setVersion((v) => v + 1);
        return o;
      });
      setInc((prev) => {
        if (sig(prev) !== sig(i)) setVersion((v) => v + 1);
        return i;
      });
      setBalances(Object.fromEntries(TOKENS.map((tk, n) => [tk.code, bals[n]])) as Balances);
      if (bals[0] < BigInt(10_000_000) && !sentToFunding.current) {
        sentToFunding.current = true;
        setTab("paid");
      }
      setHoldsUsdc(h);
      setOffset(t - Date.now() / 1000);
      setLoaded(true);
    } catch (e) {
      // A missed background read isn't worth hiding the last message for; the next tick retries.
      setNotice((n) => n ?? { kind: "error", text: `Couldn't reach Stellar: ${(e as Error).message}` });
    }
  }, [me.address]);

  // Reset the view when switching people.
  useEffect(() => {
    setOut([]);
    setInc([]);
    setBalances(null);
    setHoldsUsdc(null);
    setLoaded(false);
    setNotice(null);
    setStamped(new Set());
    setAsked([]);
    setAsking([]);
    setSchedules([]);
    setDisputes([]);
    setNotes({});
    setWriting(null);
    tick.current = 0;
    refresh();
    const t = setInterval(() => refresh(false), 5000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000 + offset), 500);
    return () => clearInterval(t);
  }, [offset]);

  const live = (p: Payment) => p.status === Status.Held || p.status === Status.Disputed;
  const heldOut = out.filter(live);
  const heldIn = inc.filter(live);

  // Show @usernames for accounts that aren't in the address book.
  useEffect(() => {
    const seen = new Set<string>();
    for (const p of [...out, ...inc, ...disputes]) [p.from, p.to, p.referee ?? ""].forEach((a) => seen.add(a));
    for (const r of [...asked, ...asking]) [r.requester, r.payer].forEach((a) => seen.add(a));
    for (const x of schedules) seen.add(x.to);
    const unknown = [...seen].filter(
      (a) => a && a !== me.address && !(a in handles) && !contacts.some((c) => c.address === a),
    );
    if (unknown.length === 0) return;
    setHandles((h) => ({ ...h, ...Object.fromEntries(unknown.map((a) => [a, null])) }));
    Promise.all(unknown.map((a) => api.nameOf(a).catch(() => null))).then((names) =>
      setHandles((h) => ({ ...h, ...Object.fromEntries(unknown.map((a, n) => [a, names[n]])) })),
    );
  }, [out, inc, disputes, asked, asking, schedules, contacts, handles, me.address]);

  // When a window closes, the test people release the payment themselves.
  // A wallet user gets a button instead, so their wallet isn't asked to
  // sign something they didn't start. (scripts/keeper.mjs does this for everyone.)
  useEffect(() => {
    if (me.kind !== "cast") return;
    for (const p of [...heldOut, ...heldIn]) {
      if (p.status === Status.Held && now >= p.releaseAt + 1 && !releasing.current.has(p.id)) {
        releasing.current.add(p.id);
        const incoming = p.to === me.address;
        api
          .release(me.signer, p.id)
          .then((r) => {
            setNotice({
              kind: "ok",
              text: incoming
                ? `${formatAmount(p.amount)} ${unit(p.token)} from ${nameOf(p.from)} has landed in your account.`
                : p.kind === Kind.Protected
                  ? `Time's up on your purchase. ${formatAmount(p.amount)} ${unit(p.token)} has gone to ${nameOf(p.to)}.`
                  : `The window closed. ${formatAmount(p.amount)} ${unit(p.token)} has landed with ${nameOf(p.to)}.`,
              hash: r.hash,
            });
            return refresh();
          })
          .catch(() => {
            // Someone else may have released it first; the next refresh shows it.
            releasing.current.delete(p.id);
          });
      }
    }
  }, [now, heldOut, heldIn, me, refresh, nameOf]);

  // Repeating payments: the test people send each one as it falls due.
  // Anyone may run a due schedule; the contract only ever pays the agreed person.
  const due = schedules.filter((x) => x.active && now >= x.nextAt + 1);
  useEffect(() => {
    if (me.kind !== "cast") return;
    for (const x of due) {
      const key = `${x.id}:${x.nextAt}`;
      if (running.current.has(key)) continue;
      running.current.add(key);
      api
        .runSchedule(me.signer, x.id)
        .then((r) => {
          setNotice({
            kind: "ok",
            text: `Repeating payment: ${formatAmount(x.amount)} ${unit(x.token)} to ${nameOf(x.to)} is in the air.${x.left > 1 ? ` ${x.left - 1} to go.` : " That was the last one."}`,
            hash: r.hash,
          });
          return refresh();
        })
        .catch(() => running.current.delete(key));
    }
  }, [due, me, refresh, nameOf]);

  async function act(
    id: number,
    run: () => Promise<{ hash: string }>,
    done: string,
    stamp = false,
    after?: () => void,
  ) {
    setWorking((w) => new Set(w).add(id));
    setNotice(null);
    try {
      const r = await run();
      if (stamp) setStamped((s) => new Set(s).add(id));
      after?.();
      setNotice({ kind: "ok", text: done, hash: r.hash });
      await refresh();
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    } finally {
      setWorking((w) => {
        const n = new Set(w);
        n.delete(id);
        return n;
      });
    }
  }

  const settled = useMemo(() => {
    const all = new Map<number, Payment>();
    for (const p of [...out, ...inc]) if (p.status !== Status.Held && p.status !== Status.Disputed) all.set(p.id, p);
    return [...all.values()].sort((a, b) => b.id - a.id);
  }, [out, inc]);

  const primary = (balances?.USDC ?? BigInt(0)) > BigInt(0) || holdsUsdc ? "USDC" : "XLM";
  const secondary = primary === "USDC" ? "XLM" : "USDC";

  async function onSent(r: Sent) {
    const sum = `${formatAmount(r.amount)} ${r.token.code}`;
    setNotice({
      kind: "ok",
      text:
        r.kind === "now"
          ? `${sum} sent to ${nameOf(r.to)}. It's already there.`
          : r.kind === "protected"
            ? `${sum} is held for ${nameOf(r.to)}. Press "I got it" when your order arrives.`
            : r.kind === "schedule"
              ? `Set up: ${sum} to ${nameOf(r.to)}, ${r.count} times. The first one is going now.`
              : `${sum} is in the air to ${nameOf(r.to)}. You can still take it back.`,
      hash: r.hash,
    });
    await refresh();
    // On a phone the board sits above the form: bring the new payment into view.
    if (window.matchMedia("(max-width: 960px)").matches) {
      document.getElementById("air-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  }

  const meAsPerson = cast?.find((p) => p.address === me.address);
  const referee = me.kind === "cast" ? refereeFor(cast) : REFEREE;
  const openAsked = asked.filter((r) => r.status === RequestStatus.Open);
  const openAsking = asking.filter((r) => r.status === RequestStatus.Open);
  const activeSchedules = schedules.filter((x) => x.active);
  const needsYou = openAsked.length + disputes.length;

  return (
    <>
      <header className="masthead masthead--app wrap">
        <Wordmark />
        <div className="who">
          {cast ? (
            <div className="who__people" role="radiogroup" aria-label="Acting as">
              <span className="who__label">Acting as</span>
              {cast.map((p) => {
                const on = p.address === me.address;
                return (
                  <button
                    key={p.address}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`who__person${on ? " who__person--on" : ""}`}
                    onClick={() => onSwitch(p)}
                    title={p.name}
                  >
                    <span className="avatar">{initials(p.name)}</span>
                    <span className="who__name">{p.name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="who__addr">
              <span className="avatar">{me.address.slice(0, 2)}</span>
              {shortAddress(me.address)}
            </span>
          )}
          <button className="link-button who__reset" onClick={onReset}>
            {cast ? "Start over" : "Disconnect"}
          </button>
        </div>
      </header>

      <main className="desk wrap">
        <div className="desk__main">
          <section className="balance" aria-label="Balance">
            <p className="balance__label">{me.kind === "cast" ? `${me.name}'s balance` : "Your balance"}</p>
            <p className="balance__main money">
              {balances ? formatBalance(balances[primary] ?? BigInt(0)) : "…"}
              <small>{primary}</small>
            </p>
            <p className="balance__other">
              and {balances ? formatBalance(balances[secondary] ?? BigInt(0)) : "…"} {secondary}
            </p>
            {meAsPerson ? (
              <p className="balance__about">
                {meAsPerson.about}. Tap someone at the top to see their side.
              </p>
            ) : null}
            <MoneyTools
              key={`tools-${me.address}`}
              me={me.signer}
              balances={balances}
              holdsUsdc={holdsUsdc}
              onChanged={refresh}
              onNotice={setNotice}
            />
          </section>

          {notice ? (
            <p className={`notice notice--${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
              <span>{notice.text}</span>
              {notice.hash && !IS_PREVIEW ? (
                <a href={`${EXPLORER}/tx/${notice.hash}`} target="_blank" rel="noreferrer">
                  View on Stellar
                </a>
              ) : null}
            </p>
          ) : null}

          {needsYou > 0 ? (
            <section aria-labelledby="needs-title" className="board board--needs">
              <h2 id="needs-title" className="board__title">
                Needs you
                <span className="board__count">{needsYou}</span>
              </h2>
              <ul className="asks">
                {openAsked.map((r) => (
                  <li key={`r${r.id}`} className="ask">
                    <span className="avatar">{initials(nameOf(r.requester))}</span>
                    <span className="ask__main">
                      <span className="ask__who">
                        <strong>{nameOf(r.requester)}</strong> asked you for
                      </span>
                      <span className="ask__amount money">
                        {formatAmount(r.amount)}
                        <small>{unit(r.token)}</small>
                      </span>
                      {r.memo ? <span className="activity__memo">“{r.memo}”</span> : null}
                    </span>
                    <span className="ask__actions">
                      <button
                        className="btn btn--small"
                        disabled={working.has(REQ + r.id)}
                        onClick={() =>
                          act(
                            REQ + r.id,
                            () => api.payRequest(me.signer, r.id, 600),
                            `Paid ${nameOf(r.requester)} ${formatAmount(r.amount)} ${unit(r.token)}. If they aren't trusted, you have 10 minutes to undo it.`,
                          )
                        }
                      >
                        {working.has(REQ + r.id) ? "Paying…" : "Pay"}
                      </button>
                      <button
                        className="btn btn--small btn--ghost"
                        disabled={working.has(REQ + r.id)}
                        onClick={() =>
                          act(REQ + r.id, () => api.declineRequest(me.signer, r.id), `Declined ${nameOf(r.requester)}'s request.`)
                        }
                      >
                        Decline
                      </button>
                    </span>
                  </li>
                ))}
                {disputes.map((p) => (
                  <li key={`d${p.id}`} className="ask ask--dispute">
                    <span className="avatar avatar--blue">{initials(nameOf(p.from))}</span>
                    <span className="ask__main">
                      <span className="ask__who">
                        <strong>{nameOf(p.from)}</strong> says a purchase from <strong>{nameOf(p.to)}</strong> went wrong
                      </span>
                      <span className="ask__amount money">
                        {formatAmount(p.amount)}
                        <small>{unit(p.token)}</small>
                      </span>
                      {p.memo ? <span className="activity__memo">“{p.memo}”</span> : null}
                      <span className="ask__hint">You&apos;re the referee. Read both sides, then decide where the money goes.</span>
                    </span>
                    <span className="ask__actions">
                      <button
                        className="btn btn--small btn--ghost"
                        disabled={working.has(p.id)}
                        onClick={() =>
                          act(p.id, () => api.settle(me.signer, p.id, false), `Refunded. The money went back to ${nameOf(p.from)}.`)
                        }
                      >
                        Refund the buyer
                      </button>
                      <button
                        className="btn btn--small btn--ghost"
                        disabled={working.has(p.id)}
                        onClick={() =>
                          act(p.id, () => api.settle(me.signer, p.id, true), `Settled. The money went to ${nameOf(p.to)}.`)
                        }
                      >
                        Pay the seller
                      </button>
                    </span>
                    <div className="ask__wide">
                      <DisputeThread notes={notes[p.id]} buyer={nameOf(p.from)} seller={nameOf(p.to)} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="air-title" className="board">
            <h2 id="air-title" className="board__title">
              In the air
              {heldOut.length + heldIn.length > 0 ? (
                <span className="board__count">{heldOut.length + heldIn.length}</span>
              ) : null}
            </h2>
            {heldOut.length === 0 && heldIn.length === 0 ? (
              <p className="empty">
                {loaded
                  ? "Nothing in the air. When you pay someone you haven't trusted, the money waits here, and you can take it back until the timer runs out."
                  : "Loading…"}
              </p>
            ) : (
              <div className="helds">
                {heldOut.map((p) => (
                  <HeldCard
                    key={p.id}
                    protect={p.kind === Kind.Protected}
                    disputed={p.status === Status.Disputed}
                    extra={
                      p.status === Status.Disputed ? (
                        <DisputeThread notes={notes[p.id]} buyer="You" seller={nameOf(p.to)} />
                      ) : writing?.id === p.id && writing.kind === "dispute" ? (
                        <NoteForm
                          label="What went wrong?"
                          placeholder="e.g. Paid on Monday, nothing has arrived and the seller stopped replying."
                          submit="Report to Undo Help"
                          busy={working.has(p.id)}
                          onCancel={() => setWriting(null)}
                          onSend={(text) =>
                            act(
                              p.id,
                              () => api.dispute(me.signer, p.id, text),
                              `Reported. The money stays put until Undo Help decides. ${nameOf(p.to)} can reply.`,
                              false,
                              () => setWriting(null),
                            )
                          }
                        />
                      ) : null
                    }
                    direction="out"
                    counterparty={nameOf(p.to)}
                    amount={p.amount}
                    unit={unit(p.token)}
                    memo={p.memo}
                    createdAt={p.createdAt}
                    releaseAt={p.releaseAt}
                    now={now}
                    status={working.has(p.id) ? (p.kind === Kind.Protected ? "Saving…" : "Taking it back…") : undefined}
                    action={
                      p.status === Status.Disputed ? null : p.kind === Kind.Protected && now < p.releaseAt ? (
                        <span className="held__pair">
                          <button
                            className="btn btn--small btn--blue"
                            disabled={working.has(p.id)}
                            onClick={() =>
                              act(
                                p.id,
                                () => api.confirm(me.signer, p.id),
                                `Done. ${formatAmount(p.amount)} ${unit(p.token)} has gone to ${nameOf(p.to)}.`,
                              )
                            }
                          >
                            I got it
                          </button>
                          <button
                            className="btn btn--small btn--ghost"
                            disabled={working.has(p.id)}
                            aria-expanded={writing?.id === p.id}
                            onClick={() => setWriting({ id: p.id, kind: "dispute" })}
                          >
                            Report a problem
                          </button>
                        </span>
                      ) : now < p.releaseAt ? (
                        <button
                          className="btn btn--undo"
                          disabled={working.has(p.id)}
                          onClick={() =>
                            act(
                              p.id,
                              () => api.undo(me.signer, p.id),
                              `Undone. ${formatAmount(p.amount)} ${unit(p.token)} is back in your account.`,
                              true,
                            )
                          }
                        >
                          Undo
                        </button>
                      ) : me.kind === "wallet" ? (
                        <button
                          className="btn btn--small btn--ghost"
                          disabled={working.has(p.id)}
                          onClick={() => act(p.id, () => api.release(me.signer, p.id), `Delivered to ${nameOf(p.to)}.`)}
                        >
                          Deliver now
                        </button>
                      ) : null
                    }
                  />
                ))}
                {heldIn.map((p) => (
                  <HeldCard
                    key={p.id}
                    protect={p.kind === Kind.Protected}
                    disputed={p.status === Status.Disputed}
                    extra={
                      p.status === Status.Disputed ? (
                        <>
                          <DisputeThread notes={notes[p.id]} buyer={nameOf(p.from)} seller="You" />
                          {notes[p.id] && (!notes[p.id]!.reply || (writing?.id === p.id && writing.kind === "reply")) ? (
                            <NoteForm
                              key={`reply-${p.id}`}
                              label="Your side of the story"
                              placeholder="e.g. Sent with GIG on Tuesday, tracking number 12345."
                              submit="Send to Undo Help"
                              initial={notes[p.id]!.reply}
                              busy={working.has(p.id)}
                              onCancel={notes[p.id]!.reply ? () => setWriting(null) : undefined}
                              onSend={(text) =>
                                act(
                                  p.id,
                                  () => api.respond(me.signer, p.id, text),
                                  "Sent. Undo Help will read both sides before deciding.",
                                  false,
                                  () => setWriting(null),
                                )
                              }
                            />
                          ) : notes[p.id]?.reply ? (
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => setWriting({ id: p.id, kind: "reply" })}
                            >
                              Change my reply
                            </button>
                          ) : null}
                        </>
                      ) : null
                    }
                    direction="in"
                    counterparty={nameOf(p.from)}
                    amount={p.amount}
                    unit={unit(p.token)}
                    memo={p.memo}
                    createdAt={p.createdAt}
                    releaseAt={p.releaseAt}
                    now={now}
                    status={working.has(p.id) ? "Sending it back…" : undefined}
                    action={
                      p.kind === Kind.Protected && (now < p.releaseAt || p.status === Status.Disputed) ? (
                        <button
                          className="btn btn--small btn--ghost"
                          disabled={working.has(p.id)}
                          onClick={() =>
                            act(p.id, () => api.sendBack(me.signer, p.id), `Refunded. ${nameOf(p.from)} has the money back.`)
                          }
                        >
                          Refund
                        </button>
                      ) : now < p.releaseAt ? (
                        <button
                          className="btn btn--small btn--ghost"
                          disabled={working.has(p.id)}
                          onClick={() =>
                            act(
                              p.id,
                              () => api.sendBack(me.signer, p.id),
                              `Sent back to ${nameOf(p.from)}. Thanks for being honest.`,
                            )
                          }
                        >
                          Not for me, send it back
                        </button>
                      ) : me.kind === "wallet" ? (
                        <button
                          className="btn btn--small"
                          disabled={working.has(p.id)}
                          onClick={() => act(p.id, () => api.release(me.signer, p.id), "Collected.")}
                        >
                          Collect
                        </button>
                      ) : null
                    }
                  />
                ))}
              </div>
            )}
          </section>

          {openAsking.length + activeSchedules.length > 0 ? (
            <section aria-labelledby="waiting-title" className="board">
              <h2 id="waiting-title" className="board__title">
                Waiting and repeating
              </h2>
              <ul className="asks">
                {activeSchedules.map((x) => {
                  const isDue = now >= x.nextAt;
                  const label = REPEATS.find((r) => r.seconds === x.every)?.label ?? `Every ${formatCountdown(x.every)}`;
                  return (
                    <li key={`s${x.id}`} className="ask ask--repeat">
                      <span className="avatar">{initials(nameOf(x.to))}</span>
                      <span className="ask__main">
                        <span className="ask__who">
                          {label} to <strong>{nameOf(x.to)}</strong>
                        </span>
                        <span className="ask__amount money">
                          {formatAmount(x.amount)}
                          <small>{unit(x.token)}</small>
                        </span>
                        <span className="ask__hint">
                          {x.left} to go. {isDue ? "The next one is going now." : `Next in ${formatCountdown(x.nextAt - now)}.`}
                          {x.memo ? ` “${x.memo}”` : ""}
                        </span>
                      </span>
                      <span className="ask__actions">
                        {me.kind === "wallet" && isDue ? (
                          <button
                            className="btn btn--small"
                            disabled={working.has(SCH + x.id)}
                            onClick={() =>
                              act(SCH + x.id, () => api.runSchedule(me.signer, x.id), `Sent this one to ${nameOf(x.to)}.`)
                            }
                          >
                            Send this one
                          </button>
                        ) : null}
                        <button
                          className="btn btn--small btn--ghost"
                          disabled={working.has(SCH + x.id)}
                          onClick={() =>
                            act(SCH + x.id, () => api.stopSchedule(me.signer, x.id), `Stopped. No more payments to ${nameOf(x.to)}.`)
                          }
                        >
                          Stop
                        </button>
                      </span>
                    </li>
                  );
                })}
                {openAsking.map((r) => (
                  <li key={`q${r.id}`} className="ask">
                    <span className="avatar">{initials(nameOf(r.payer))}</span>
                    <span className="ask__main">
                      <span className="ask__who">
                        You asked <strong>{nameOf(r.payer)}</strong> for
                      </span>
                      <span className="ask__amount money">
                        {formatAmount(r.amount)}
                        <small>{unit(r.token)}</small>
                      </span>
                      <span className="ask__hint">
                        Waiting for them.{r.memo ? ` “${r.memo}”` : ""}
                      </span>
                    </span>
                    <span className="ask__actions">
                      <button
                        className="btn btn--small btn--ghost"
                        disabled={working.has(REQ + r.id)}
                        onClick={() => act(REQ + r.id, () => api.cancelRequest(me.signer, r.id), "Request cancelled.")}
                      >
                        Cancel
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="activity-title" className="board">
            <h2 id="activity-title" className="board__title">
              Activity
            </h2>
            {settled.length === 0 ? (
              <p className="empty">{loaded ? "No payments yet." : "Loading…"}</p>
            ) : (
              <ul className="activity">
                {settled.map((p) => (
                  <ActivityRow key={p.id} p={p} me={me.address} nameOf={nameOf} fresh={stamped.has(p.id)} />
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="desk__side">
          <div className="panel">
            <div className="panel__tabs" role="tablist" aria-label="Send, request, repeat or get paid" onKeyDown={onTabKey}>
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls={`pane-${t.id}`}
                  tabIndex={tab === t.id ? 0 : -1}
                  className="panel__tab"
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" id="pane-send" aria-labelledby="tab-send" hidden={tab !== "send"}>
              <SendPanel
                key={me.address}
                version={version}
                me={me.signer}
                contacts={contacts}
                balances={balances}
                prefill={prefill}
                referee={referee === me.address ? "" : referee}
                onStart={() => setNotice(null)}
                nameOf={nameOf}
                onSaveContact={(c) => {
                  setSaved(saveContact(me.address, c));
                  setNotice({ kind: "ok", text: `Saved ${c.name} to your contacts.` });
                }}
                onError={(text) => setNotice({ kind: "error", text })}
                onSent={onSent}
                onTrustChanged={(c, t, hash) =>
                  setNotice({
                    kind: "ok",
                    text: t
                      ? `${nameOf(c)} is trusted. Payments to them land instantly.`
                      : `${nameOf(c)} is no longer trusted.`,
                    hash,
                  })
                }
              />
            </div>
            <div role="tabpanel" id="pane-ask" aria-labelledby="tab-ask" hidden={tab !== "ask"}>
              <RequestPanel
                key={`ask-${me.address}`}
                me={me.signer}
                contacts={contacts}
                balances={balances}
                nameOf={nameOf}
                onStart={() => setNotice(null)}
                onDone={async (text, hash) => {
                  setNotice({ kind: "ok", text, hash });
                  await refresh();
                }}
                onError={(text) => setNotice({ kind: "error", text })}
              />
            </div>
            <div role="tabpanel" id="pane-repeat" aria-labelledby="tab-repeat" hidden={tab !== "repeat"}>
              <RepeatPanel
                key={`repeat-${me.address}`}
                me={me.signer}
                contacts={contacts}
                balances={balances}
                nameOf={nameOf}
                onStart={() => setNotice(null)}
                onSent={onSent}
                onError={(text) => setNotice({ kind: "error", text })}
              />
            </div>
            <div role="tabpanel" id="pane-paid" aria-labelledby="tab-paid" hidden={tab !== "paid"}>
              <GetPaid
                key={`paid-${me.address}`}
                me={me.signer}
                name={me.kind === "cast" ? me.name : undefined}
                onNotice={setNotice}
              />
            </div>
          </div>
        </aside>
      </main>
    </>
  );
}

function ActivityRow({
  p,
  me,
  nameOf,
  fresh,
}: {
  p: Payment;
  me: string;
  nameOf: (a: string) => string;
  fresh: boolean;
}) {
  const outgoing = p.from === me;
  const who = nameOf(outgoing ? p.to : p.from);
  const moved = p.status === Status.Delivered;
  const sign = moved ? (outgoing ? "−" : "+") : "";
  const code = tokenByContract(p.token)?.code;

  let what: string;
  let tag: string | null = null;
  switch (p.status) {
    case Status.Delivered:
      what =
        p.kind === Kind.Protected
          ? outgoing
            ? "Purchase paid"
            : "Sale paid"
          : p.instant
            ? outgoing
              ? "Paid instantly, trusted"
              : "Arrived instantly"
            : outgoing
              ? "Delivered"
              : "Received";
      if (p.kind === Kind.Protected) tag = "Protected";
      break;
    case Status.Refunded:
      what = outgoing ? "Undo Help refunded you" : "Undo Help refunded the buyer";
      tag = "Refunded";
      break;
    case Status.Undone:
      what = outgoing ? "You took it back" : "They took it back";
      tag = "Undone";
      break;
    case Status.Bounced:
      what = outgoing ? "Couldn't be delivered, came back to you" : "Couldn't reach you, went back";
      tag = "Returned";
      break;
    case Status.Returned:
      what =
        p.kind === Kind.Protected
          ? outgoing
            ? "The seller refunded you"
            : "You refunded the buyer"
          : outgoing
            ? "They sent it back"
            : "You sent it back";
      tag = p.kind === Kind.Protected ? "Refunded" : "Sent back";
      break;
    default:
      what = "";
  }

  return (
    <li className={`activity__row activity__row--${Status[p.status].toLowerCase()}${fresh ? " activity__row--fresh" : ""}`}>
      <span className="avatar">{initials(who)}</span>
      <span className="activity__main">
        <span className="activity__who">
          {outgoing ? "To " : "From "}
          <strong>{who}</strong>
          {tag ? <span className={`tag${p.status === Status.Undone ? " tag--undo" : ""}`}>{tag}</span> : null}
        </span>
        <span className="activity__what">
          {what}, {formatWhen(p.settledAt || p.createdAt)}
          {p.memo ? <span className="activity__memo">“{p.memo}”</span> : null}
        </span>
      </span>
      <span className={`activity__amount money${moved ? (outgoing ? "" : " activity__amount--in") : " activity__amount--void"}`}>
        {sign}
        {formatAmount(p.amount)}
        <small>{code}</small>
      </span>
    </li>
  );
}
