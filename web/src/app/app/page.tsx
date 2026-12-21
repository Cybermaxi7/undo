"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Envelope } from "@/components/Envelope";
import { Guide, useGuide } from "@/components/Guide";
import { Postmark } from "@/components/Postmark";
import { GetPaid } from "@/components/GetPaid";
import { SendPanel, type Balances } from "@/components/SendPanel";
import { Wordmark } from "@/components/Wordmark";
import { api, IS_PREVIEW, Status, type Payment, type Signer } from "@/lib/api";
import { forgetCast, loadCast, setUpCast, signerFor, type Person, type SetupStep } from "@/lib/cast";
import { CONTRACT_ID, EXPLORER, TOKENS, tokenByContract } from "@/lib/config";
import { loadContacts, saveContact, takePaymentRequest, type Contact, type PaymentRequest } from "@/lib/contacts";
import { formatAmount, formatBalance, formatWhen, shortAddress } from "@/lib/format";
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
              The quickest way is with four test people we create for you on Stellar testnet: you, your
              mum, a shoe seller you&apos;ve never paid, and an account two people have already pulled
              money back from. Their keys stay in this browser.
            </p>
            <div className="gate__actions">
              <button className="btn" onClick={startWithCast}>
                Create the test people
              </button>
              <button className="btn btn--line" onClick={startWithWallet}>
                Use my Freighter wallet
              </button>
            </div>
            {IS_PREVIEW ? <p className="gate__fine">Preview mode: nothing here touches a network.</p> : null}
          </>
        ) : (
          <>
            <p>This takes about half a minute. Every step is a real testnet transaction.</p>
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
  const guide = useGuide();
  const [tab, setTab] = useState<"send" | "paid">("send");
  const sentToFunding = useRef(false);

  function onTabKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const next = tab === "send" ? "paid" : "send";
    setTab(next);
    document.getElementById(next === "send" ? "tab-send" : "tab-paid")?.focus();
  }
  const roleOf = useCallback(
    (a: string) => cast?.find((p) => p.address === a)?.role,
    [cast],
  );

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
      return shortAddress(a);
    },
    [contacts, me, prefill],
  );

  const refresh = useCallback(async () => {
    try {
      const [o, i, t, h, ...bals] = await Promise.all([
        api.outgoing(me.address),
        api.incoming(me.address),
        api.chainNow(),
        api.canHold(TOKENS[1], me.address),
        ...TOKENS.map((tk) => api.balance(tk, me.address)),
      ]);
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
      setNotice({ kind: "error", text: `Couldn't reach Stellar: ${(e as Error).message}` });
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
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000 + offset), 500);
    return () => clearInterval(t);
  }, [offset]);

  const heldOut = out.filter((p) => p.status === Status.Held);
  const heldIn = inc.filter((p) => p.status === Status.Held);

  // When a window closes, the test people release the payment themselves.
  // A wallet user gets a button instead, so their wallet isn't asked to
  // sign something they didn't start. (scripts/keeper.mjs does this for everyone.)
  useEffect(() => {
    if (me.kind !== "cast") return;
    for (const p of [...heldOut, ...heldIn]) {
      if (now >= p.releaseAt + 1 && !releasing.current.has(p.id)) {
        releasing.current.add(p.id);
        const incoming = p.to === me.address;
        api
          .release(me.signer, p.id)
          .then((r) => {
            if (!incoming) guide.mark("landed");
            setNotice({
              kind: "ok",
              text: incoming
                ? `${formatAmount(p.amount)} ${unit(p.token)} from ${nameOf(p.from)} has landed in your account.`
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
  }, [now, heldOut, heldIn, me, refresh, nameOf, guide]);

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
    for (const p of [...out, ...inc]) if (p.status !== Status.Held) all.set(p.id, p);
    return [...all.values()].sort((a, b) => b.id - a.id);
  }, [out, inc]);

  return (
    <>
      <header className="masthead wrap">
        <Wordmark />
        <div className="who">
          {cast ? (
            <label className="who__switch">
              <span className="quiet">Acting as</span>
              <select
                value={me.address}
                onChange={(e) => {
                  const p = cast.find((c) => c.address === e.target.value);
                  if (p) {
                    if (p.role !== "you") guide.mark("switched");
                    onSwitch(p);
                  }
                }}
              >
                {cast.map((p) => (
                  <option key={p.address} value={p.address}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="who__addr">{shortAddress(me.address)}</span>
          )}
          <span className="who__balances" aria-label="Balances">
            {TOKENS.map((t) => (
              <span key={t.code} className="who__balance money num">
                {balances ? formatBalance(balances[t.code] ?? BigInt(0)) : "…"}
                <small>{t.code}</small>
              </span>
            ))}
          </span>
          <button className="link-button who__reset" onClick={onReset}>
            {cast ? "Start over" : "Disconnect"}
          </button>
        </div>
      </header>

      {cast ? (
        guide.hidden ? (
          <p className="guide-toggle wrap">
            <button className="link-button" onClick={guide.show}>
              Show the guide
            </button>
          </p>
        ) : (
          <Guide done={guide.done} onHide={guide.hide} onReset={guide.reset} />
        )
      ) : null}

      <main className="desk wrap">
        <aside className="desk__send">
          {cast ? (
            <p className="about">
              {cast.find((p) => p.address === me.address)?.about}. Switch people at the top to see the
              other side.
            </p>
          ) : null}
          <div className="panel">
            <div className="panel__tabs" role="tablist" aria-label="Send money or get paid" onKeyDown={onTabKey}>
              <button
                type="button"
                role="tab"
                id="tab-send"
                aria-selected={tab === "send"}
                aria-controls="pane-send"
                tabIndex={tab === "send" ? 0 : -1}
                className="panel__tab"
                onClick={() => setTab("send")}
              >
                Send money
              </button>
              <button
                type="button"
                role="tab"
                id="tab-paid"
                aria-selected={tab === "paid"}
                aria-controls="pane-paid"
                tabIndex={tab === "paid" ? 0 : -1}
                className="panel__tab"
                onClick={() => setTab("paid")}
              >
                Get paid
              </button>
            </div>
            <div role="tabpanel" id="pane-send" aria-labelledby="tab-send" hidden={tab !== "send"}>
              <SendPanel
                key={me.address}
                version={version}
                me={me.signer}
                contacts={contacts}
                balances={balances}
                prefill={prefill}
                nameOf={nameOf}
                onSaveContact={(c) => {
                  setSaved(saveContact(me.address, c));
                  setNotice({ kind: "ok", text: `Saved ${c.name} to your contacts.` });
                }}
                onError={(text) => setNotice({ kind: "error", text })}
                onSent={async (r) => {
                  const role = roleOf(r.to);
                  if (role === "quick") guide.mark("warned");
                  if (r.instant) guide.mark("instant");
                  setNotice({
                    kind: "ok",
                    text: r.instant
                      ? `${formatAmount(r.amount)} ${r.token.code} sent to ${nameOf(r.to)}. It's already there.`
                      : `${formatAmount(r.amount)} ${r.token.code} is in the air to ${nameOf(r.to)}. You can still take it back.`,
                    hash: r.hash,
                  });
                  await refresh();
                  // On a phone the board sits below the form: bring the new payment into view.
                  if (window.matchMedia("(max-width: 960px)").matches) {
                    document.getElementById("air-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }
                }}
                onTrustChanged={(c, t, hash) =>
                  setNotice({
                    kind: "ok",
                    text: t ? `${nameOf(c)} is trusted. Payments to them land instantly.` : `${nameOf(c)} is no longer trusted.`,
                    hash,
                  })
                }
              />
            </div>
            <div role="tabpanel" id="pane-paid" aria-labelledby="tab-paid" hidden={tab !== "paid"}>
              <GetPaid
                key={`paid-${me.address}`}
                me={me.signer}
                name={me.kind === "cast" ? me.name : undefined}
                balances={balances}
                holdsUsdc={holdsUsdc}
                onChanged={refresh}
                onNotice={setNotice}
              />
            </div>
          </div>
        </aside>

        <div className="desk__board">
          {notice ? (
            <p className={`notice notice--${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
              {notice.text}
              {notice.hash && !IS_PREVIEW ? (
                <>
                  {" "}
                  <a href={`${EXPLORER}/tx/${notice.hash}`} target="_blank" rel="noreferrer">
                    See the transaction
                  </a>
                </>
              ) : null}
            </p>
          ) : null}

          <section aria-labelledby="air-title" className="board">
            <h2 id="air-title" className="panel-title">
              In the air
            </h2>
            {heldOut.length === 0 && heldIn.length === 0 ? (
              <p className="empty">
                {loaded
                  ? "Nothing in the air. Payments you send to people you haven't trusted wait here until their window closes."
                  : "Loading…"}
              </p>
            ) : (
              <div className="envelopes">
                {heldOut.map((p) => (
                  <Envelope
                    key={p.id}
                    direction="out"
                    counterparty={nameOf(p.to)}
                    amount={p.amount}
                    unit={unit(p.token)}
                    memo={p.memo}
                    createdAt={p.createdAt}
                    releaseAt={p.releaseAt}
                    now={now}
                    status={working.has(p.id) ? "Taking it back…" : undefined}
                    action={
                      now < p.releaseAt ? (
                        <button
                          className="btn btn--undo"
                          disabled={working.has(p.id)}
                          onClick={() =>
                            act(
                              p.id,
                              () => api.undo(me.signer, p.id),
                              `Undone. ${formatAmount(p.amount)} ${unit(p.token)} is back in your account.`,
                              true,
                              () => guide.mark("undone"),
                            )
                          }
                        >
                          Undo
                        </button>
                      ) : me.kind === "wallet" ? (
                        <button
                          className="btn btn--small btn--line"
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
                  <Envelope
                    key={p.id}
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
                      now < p.releaseAt ? (
                        <button
                          className="btn btn--small btn--line"
                          disabled={working.has(p.id)}
                          onClick={() =>
                            act(p.id, () => api.sendBack(me.signer, p.id), `Sent back to ${nameOf(p.from)}. Thanks for being honest.`)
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

          <section aria-labelledby="ledger-title" className="board">
            <h2 id="ledger-title" className="panel-title">
              Settled
            </h2>
            {settled.length === 0 ? (
              <p className="empty">{loaded ? "Nothing settled yet." : "Loading…"}</p>
            ) : (
              <ul className="ledger">
                {settled.map((p) => (
                  <LedgerRow key={p.id} p={p} me={me.address} nameOf={nameOf} fresh={stamped.has(p.id)} />
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
    </>
  );
}

function LedgerRow({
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

  let what: string;
  switch (p.status) {
    case Status.Delivered:
      what = p.instant ? (outgoing ? "Paid instantly, trusted" : "Arrived instantly") : outgoing ? "Delivered" : "Received";
      break;
    case Status.Undone:
      what = outgoing ? "You took it back" : "They took it back";
      break;
    case Status.Bounced:
      what = outgoing ? "Couldn't be delivered, came back to you" : "Couldn't reach you, went back";
      break;
    case Status.Returned:
      what = outgoing ? "They sent it back" : "You sent it back";
      break;
    default:
      what = "";
  }

  return (
    <li className={`ledger__row ledger__row--${Status[p.status].toLowerCase()}`}>
      <span className="ledger__when num">{formatWhen(p.settledAt || p.createdAt)}</span>
      <span className="ledger__who">
        {outgoing ? "To" : "From"} <strong>{who}</strong>
        <span className="ledger__what">
          {what}
          {p.memo ? <span className="ledger__memo">“{p.memo}”</span> : null}
        </span>
      </span>
      <span className={`ledger__amount money${moved ? "" : " ledger__amount--void"}`}>
        {sign}
        {formatAmount(p.amount)}
        <small>{tokenByContract(p.token)?.code}</small>
      </span>
      {p.status === Status.Undone ? (
        <span className="ledger__stamp">
          <Postmark ring="RETURNED TO SENDER" date={new Date((p.settledAt || p.createdAt) * 1000)} size={64} fresh={fresh} />
        </span>
      ) : null}
    </li>
  );
}
