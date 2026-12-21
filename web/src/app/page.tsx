import Link from "next/link";
import { LandingDemo } from "@/components/LandingDemo";
import { Wordmark } from "@/components/Wordmark";
import { CONTRACT_ID, EXPLORER } from "@/lib/config";
import { shortAddress } from "@/lib/format";

const REPO = "https://github.com/Cybermaxi7/undo";

export default function Home() {
  return (
    <>
      <header className="masthead wrap">
        <Wordmark />
        <nav className="masthead__nav">
          <a href="#how">How it works</a>
          <a href={REPO}>Source</a>
          <Link className="btn btn--small" href="/app">
            Open the app
          </Link>
        </nav>
      </header>

      <main>
        <section className="hero wrap">
          <div className="hero__text">
            <h1 className="hero__title">Sent money to the wrong person? Take it back.</h1>
            <p className="hero__lede">
              Undo holds a payment for a few minutes before it lands. If you typed the wrong
              account, or the seller suddenly stops replying, you press Undo and the money comes
              home. People you trust still get paid instantly.
            </p>
            <div className="hero__actions">
              <Link className="btn" href="/app">
                Try it with test accounts
              </Link>
              <a className="btn btn--line" href="#how">
                How it works
              </a>
            </div>
            <p className="hero__fine">Runs on Stellar with USDC or XLM. No sign-up, no wallet needed to try it.</p>
          </div>
          <div className="hero__demo">
            <LandingDemo />
          </div>
        </section>

        <section id="how" className="route wrap" aria-labelledby="route-title">
          <h2 id="route-title" className="section-title">
            How a payment travels
          </h2>
          <ol className="route__steps">
            <li>
              <h3>You send it</h3>
              <p>
                The money leaves your account and waits in the Undo contract, not with us and not
                with them. The other person sees it coming.
              </p>
            </li>
            <li>
              <h3>It stays in the air</h3>
              <p>
                For the window you picked, from one minute to seven days, only you can pull it
                back. One tap, and it&apos;s back in your account in about five seconds.
              </p>
            </li>
            <li>
              <h3>It lands</h3>
              <p>
                When the window closes it goes to them, and it&apos;s final. Anyone can trigger
                the release, but the money can only ever go to the person you paid.
              </p>
            </li>
          </ol>
        </section>

        <section className="pair wrap">
          <div className="pair__item">
            <h2 className="section-title">People you trust skip the wait</h2>
            <p>
              Mark your mum, your landlord or your barber as trusted, and payments to them land
              the moment you send. The undo window is only for people you haven&apos;t vouched
              for.
            </p>
          </div>
          <div className="pair__item">
            <h2 className="section-title">Other people&apos;s undos warn you</h2>
            <p>
              Every time someone takes a payment back, the contract counts it against the
              account they were paying. Before you pay, Undo shows you what happened to everyone
              else&apos;s money.
            </p>
            <div className="warning-sample" aria-label="Example warning">
              <p>
                <strong>4 of the 5 people</strong> who paid this account took their money back.
              </p>
            </div>
          </div>
        </section>

        <section className="chain wrap" aria-labelledby="chain-title">
          <h2 id="chain-title" className="section-title">
            Where the rules live
          </h2>
          <p>
            The hold, the undo, the release and the count of undos are all enforced by one
            Soroban contract on Stellar. Nobody, including us, can move held money anywhere except
            back to the sender or on to the recipient.
          </p>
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
        <p>Undo is a working prototype on Stellar testnet. Test money only.</p>
      </footer>
    </>
  );
}
