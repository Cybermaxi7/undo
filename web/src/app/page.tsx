import Link from "next/link";
import { LandingDemo } from "@/components/LandingDemo";
import { Wordmark } from "@/components/Wordmark";
import { CONTRACT_ID, EXPLORER } from "@/lib/config";
import { shortAddress } from "@/lib/format";

const REPO = "https://github.com/Cybermaxi7/undo";

/** A small static ring for the "how it travels" steps: full, half, empty. */
function StepRing({ fill, done = false }: { fill: number; done?: boolean }) {
  const R = 20;
  const C = 2 * Math.PI * R;
  return (
    <svg className="step-ring" width="52" height="52" viewBox="0 0 52 52" aria-hidden="true">
      <circle cx="26" cy="26" r={R} fill="none" strokeWidth="5" className="step-ring__track" />
      <circle
        cx="26"
        cy="26"
        r={R}
        fill="none"
        strokeWidth="5"
        strokeLinecap="round"
        className="step-ring__fill"
        strokeDasharray={C}
        strokeDashoffset={C * (1 - fill)}
        transform="rotate(-90 26 26)"
      />
      {done ? <path d="M18 26.5l5.5 5.5L34 21" fill="none" stroke="#fff" strokeWidth="3" /> : null}
    </svg>
  );
}

export default function Home() {
  return (
    <>
      <header className="masthead wrap">
        <Wordmark />
        <nav className="masthead__nav" aria-label="Main">
          <a href="#how">How it works</a>
          <a href="#features">Features</a>
          <a href={REPO}>Source</a>
          <Link className="btn btn--small" href="/app">
            Open the app
          </Link>
        </nav>
      </header>

      <main>
        <section className="hero wrap">
          <div className="hero__text">
            <h1 className="hero__title">
              Sent money to the wrong person?
              <span className="hero__title-2">Take it back.</span>
            </h1>
            <p className="hero__lede">
              Undo holds a payment for a few minutes before it lands. Typed the wrong account? The
              seller stopped replying? Press Undo and the money comes home. People you trust still
              get paid instantly.
            </p>
            <div className="hero__actions">
              <Link className="btn" href="/app">
                Try it with test accounts
              </Link>
              <a className="btn btn--ghost" href="#how">
                How it works
              </a>
            </div>
            <p className="hero__fine">Runs on Stellar, in USDC or XLM. No sign-up and no wallet needed to try it.</p>
          </div>
          <LandingDemo />
        </section>

        <section id="how" className="travel wrap" aria-labelledby="travel-title">
          <h2 id="travel-title" className="section-title">
            How a payment travels
          </h2>
          <ol className="travel__steps">
            <li>
              <StepRing fill={1} />
              <h3>You send it</h3>
              <p>
                The money leaves your account and waits in the Undo contract, not with us and not
                with them. They can see it coming.
              </p>
            </li>
            <li>
              <StepRing fill={0.45} />
              <h3>It stays in the air</h3>
              <p>
                For the window you picked, one minute to seven days, only you can pull it back. One
                tap and it&apos;s home in about five seconds.
              </p>
            </li>
            <li>
              <StepRing fill={0} done />
              <h3>It lands</h3>
              <p>
                When the window closes it goes to them, for good. If their account can&apos;t
                receive it, it comes back to you instead of getting stuck.
              </p>
            </li>
          </ol>
        </section>

        <section id="features" className="kit wrap" aria-labelledby="kit-title">
          <h2 id="kit-title" className="section-title">
            Everything else a payments app needs
          </h2>
          <p className="kit__lede">The same safety runs through all of it. Each one is a few taps in the app.</p>
          <div className="kit__groups">
            <div className="kit__group">
              <h3 className="kit__group-title">Pay safely</h3>
              <dl className="kit__list">
                <div>
                  <dt>People you trust skip the wait</dt>
                  <dd>Mark your mum or your landlord as trusted and your money reaches them at once.</dd>
                </div>
                <div>
                  <dt>Other people&apos;s undos warn you</dt>
                  <dd>
                    Before you pay, Undo tells you how many people took their money back from that account.
                    <span className="kit__sample">
                      <strong>4 of the 5 people</strong> who paid this account took their money back.
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>Hold it until it arrives</dt>
                  <dd>
                    Buying from a stranger online? The seller is paid when you say the item came. If it never
                    does, report it and a referee decides.
                  </dd>
                </div>
              </dl>
            </div>
            <div className="kit__group">
              <h3 className="kit__group-title">Ask and share</h3>
              <dl className="kit__list">
                <div>
                  <dt>Request money, split bills</dt>
                  <dd>Ask a friend for their half of dinner, or split a bill three ways in one go.</dd>
                </div>
                <div>
                  <dt>@usernames</dt>
                  <dd>Get paid at @yourname instead of a 56-character address.</dd>
                </div>
                <div>
                  <dt>Links and QR codes</dt>
                  <dd>Share a link or show a code. It opens Undo with your details already filled in.</dd>
                </div>
              </dl>
            </div>
            <div className="kit__group">
              <h3 className="kit__group-title">Everyday money</h3>
              <dl className="kit__list">
                <div>
                  <dt>Repeating payments</dt>
                  <dd>Pocket money every week, rent every month. Each one can still be undone, and you can stop any time.</dd>
                </div>
                <div>
                  <dt>Dollars or lumens</dt>
                  <dd>Send USDC, the digital dollar, or XLM. Short on dollars? Pay with XLM and they still get dollars.</dd>
                </div>
                <div>
                  <dt>Cash out to a bank</dt>
                  <dd>Move dollars to your bank through a Stellar bank partner, who takes your bank details, not us.</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section className="chain wrap" aria-labelledby="chain-title">
          <div>
            <h2 id="chain-title" className="section-title">
              The rules live on Stellar
            </h2>
            <p>
              The hold, the undo, the release and the count of undos are enforced by one Soroban
              contract. Nobody, including us, can move held money anywhere except back to the sender
              or on to the person they paid.
            </p>
          </div>
          <dl className="chain__facts">
            <div>
              <dt>Contract</dt>
              <dd>
                {CONTRACT_ID ? (
                  <a href={`${EXPLORER}/contract/${CONTRACT_ID}`}>{shortAddress(CONTRACT_ID)}</a>
                ) : (
                  "Not deployed yet"
                )}
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>Stellar testnet</dd>
            </div>
            <div>
              <dt>Code</dt>
              <dd>
                <a href={REPO}>github.com/Cybermaxi7/undo</a>
              </dd>
            </div>
          </dl>
        </section>
      </main>

      <footer className="colophon wrap">
        <Wordmark />
        <p>A working prototype on Stellar testnet. Test money only.</p>
      </footer>
    </>
  );
}
