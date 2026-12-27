# Undo

**Payments you can take back.** Undo holds a payment for a short window before it lands. If you typed the wrong account, or the seller stops replying the moment you pay, you press Undo and the money comes home. People you trust are paid instantly, and every undo becomes a warning for the next person who pays that account.

Built on Stellar with a single Soroban contract. Entry for Stellar Hacks: Full Orbit.

**Try it now: [undo-lac.vercel.app](https://undo-lac.vercel.app)**. Press *Try it with test accounts*. No wallet or sign-up needed; it creates five test people on Stellar testnet for you.

**Watch it: [4-minute demo](https://youtu.be/qhEOILH1geY)**, a live run of every feature on testnet.

**Who it's for:** anyone who sends money to people they don't fully know yet. That's buying from a seller on Instagram or WhatsApp, paying a new landlord or a freelancer, or sending money home and worrying about a mistyped account. Undo is a payments app first and a crypto app second: the same flow works in digital dollars (USDC) or XLM, and cashes out to a bank.

**Run it locally in one command** (no Rust needed, it uses the deployed testnet contract):

```bash
cd web && npm install && npm run dev   # then open http://localhost:3000
```

## The problem

Every push payment is final. Banks can rarely claw a transfer back, and crypto never can.

- In the UK, authorised push payment scams (where victims send the money themselves) cost £576.4m in 2025 and rose another 22% in the first half of 2026 (UK Finance).
- In Nigeria, "pay first" scams on Instagram and WhatsApp and transfers to a mistyped account are everyday stories, and there is no undo.
- On chain it is worse. One wrong paste and the money is gone for good, which is one of the main reasons ordinary people are afraid to use stablecoins for payments.

The fix people actually understand is the one Gmail gave email: a few seconds, or minutes, where you can change your mind.

## How it works

1. **You send.** If you haven't marked the recipient as trusted, the money moves from your account into the Undo contract and waits there. The recipient can see it coming.
2. **It stays in the air.** For the window you chose (1 minute to 7 days) only you can take it back with `undo`. The recipient can also refuse it with `send_back` ("this isn't mine").
3. **It lands.** When the window closes, anyone can call `release`, but the money can only go to the recipient. The app does this automatically, and `web/scripts/keeper.mjs` does it for every payment, and sends repeating payments as they fall due.

On top of that:

- **Dollars, not just lumens.** Undo works with any Stellar Asset Contract token. The app offers USDC and XLM, checks that the recipient has turned USDC on before you send, and if a held payment still can't be delivered, the contract sends it back to you instead of leaving it stuck.
- **Contacts, links and QR codes.** Stellar only knows addresses, so Undo keeps an address book in your browser: paste an address once, give it a name. Your own address can be copied, shared as a payment link, or shown as a QR code that opens Undo with it filled in.
- **Trusted contacts skip the wait.** `set_trusted(owner, contact)` makes payments from `owner` to `contact` land instantly. Trust is one-way and only the owner can set it.
- **Undos become warnings.** The contract keeps a `Standing` for every account: how many distinct people have paid it, and how many distinct people took money back. Before you pay, the app shows it: *"2 of the 2 people who paid this account took their money back."* An account that honestly sends back money that wasn't meant for it builds a positive record (`returned`).

### Everything else a payments app needs, built the same way

- **@usernames.** Claim `@adashoes` once (`set_name`) and people pay you by typing it instead of a 56-character address. Names live in the contract, so every app sees the same ones.
- **Hold until it arrives (buyer protection).** For buying from a stranger online: `send_protected` holds the money for a deadline you choose (10 minutes to 30 days). The seller can see it's there but can't touch it. Press *I got it* and it's theirs (`confirm`). If nothing arrives, *Report a problem* before the deadline and say what went wrong (`dispute`); the seller can answer, with a tracking number for example (`respond`); and a referee you both rely on reads both sides and decides where it goes (`settle`). The notes are public on chain, so the app reminds people to leave out private details. Say nothing and the seller is paid when the deadline passes. The seller can refund at any time (`send_back`). Refunds count against the seller's standing.
- **Request money and split bills.** Ask someone for an amount (`request`); they see it under *Needs you* and pay it with the usual undo window (`pay_request`) or decline it. Splitting a bill sends one request per person for their share.
- **Repeating payments.** Pocket money every week, rent every month: `schedule` sets a token allowance for exactly the total, and each instalment becomes an ordinary held payment you can still undo, sent by anyone who calls `run_schedule` when it's due (the app and the keeper do). `stop_schedule` withdraws the allowance.
- **Pay in one currency, they get another.** Short on USDC but holding XLM? The app buys exactly the missing USDC on Stellar's built-in exchange (`path_payment_strict_receive`) and then sends, so the recipient still gets dollars.
- **Cash out to a bank.** In *Get paid*, cash USDC out through a Stellar anchor using the standard protocols: SEP-10 to sign in with your account, SEP-24 for the anchor's own form (your bank details go to the anchor, never to Undo), then a payment to the anchor with the memo it asks for. On testnet this is Stellar's reference test anchor, which goes through every real step and pays a pretend bank.

Nobody, including us, can move held money anywhere except back to the sender or on to the recipient (or, for a disputed purchase, where the referee the buyer chose decides between those two). There is no admin key.

## What's on testnet

| | |
|---|---|
| Contract | `CBL62HI3WJ5RRHIYM6VQ6WXNTBPZCCXRUNOMBEQYTAYHCHDSDTAIINUH` ([explorer](https://stellar.expert/explorer/testnet/contract/CBL62HI3WJ5RRHIYM6VQ6WXNTBPZCCXRUNOMBEQYTAYHCHDSDTAIINUH)) |
| Wasm hash | `70db7cae6a0e45549fe1a8a0365ff3bc2934507b07e814080fdd58ccd0713204` |
| Deploy transaction | [`04fd9264…6f9a38`](https://stellar.expert/explorer/testnet/tx/04fd9264d84fa4062c90e99d55aaaa0935fe9ebf8c2afeeb3276f1cd0f6f9a38) |
| Live app | [undo-lac.vercel.app](https://undo-lac.vercel.app) |
| Demo video | [youtu.be/qhEOILH1geY](https://youtu.be/qhEOILH1geY) |
| Tokens | XLM and Circle's test USDC, through their Stellar Asset Contracts |

Real transactions from testing the app on this contract, each checked on Horizon. Cash out to the test anchor was also run end to end on the live app (10 USDC in, 9 paid out after the anchor's fee):

| What happened | Transaction |
|---|---|
| Tunde buys sandals from Ada, 10 USDC held until they arrive (`send_protected`) | [`ccb86347…c45ab4`](https://stellar.expert/explorer/testnet/tx/ccb863475acdc91fcd86404bdb949cb8e7c4cd7fd9a39a1ba13485a8c6c45ab4) |
| They arrive; Tunde presses *I got it* and Ada is paid (`confirm`) | [`6f5df8f5…8fcc67`](https://stellar.expert/explorer/testnet/tx/6f5df8f5827cdead0000d41feb1b6274c642c6504a259f3aa835e023688fcc67) |
| Tunde buys sneakers, 15 USDC held (`send_protected`) | [`b8d3dcf8…3be8f8`](https://stellar.expert/explorer/testnet/tx/b8d3dcf81b88eb9c22ef71b3e46fb40fc7ac8aa852bfa7fc2c4799a1733be8f8) |
| Nothing arrives; Tunde reports a problem and says why (`dispute`) | [`490ec210…14e069`](https://stellar.expert/explorer/testnet/tx/490ec210406d74e52ac26ee7eabbecf42457a8fc64fe888030dadf939d14e069) |
| Ada answers with a tracking number (`respond`) | [`9ef10371…8a52c4`](https://stellar.expert/explorer/testnet/tx/9ef103710fa312957415332bf514f951f999f3931ea002a9fb2dcc86478a52c4) |
| Undo Help reads both sides and pays the seller (`settle`) | [`0f527be3…6225e5`](https://stellar.expert/explorer/testnet/tx/0f527be32fb1f34ff3cc63f75cc2ad68b6384b74055c6a1a9b38ab4ceb6225e5) |
| Another purchase: Tunde reports the wrong item (`dispute`) | [`dd315282…d2920e`](https://stellar.expert/explorer/testnet/tx/dd31528237e4979151eb072a81fa47ff7da11e8f135abf041130b9994bd2920e) |
| Undo Help refunds the buyer (`settle`) | [`fcadd4be…7f3f69`](https://stellar.expert/explorer/testnet/tx/fcadd4bea14b41ab34ca5a4af3bc2a249475d35a80ef246819c1657dfe7f3f69) |
| Ada refunds an order she can't fill (`send_back`) | [`2f3be251…b9c988`](https://stellar.expert/explorer/testnet/tx/2f3be2511276e6ecef5c8d8d3175b79163c3846fc36de4eca731c02efbb9c988) |
| A purchase nobody confirms: 5 USDC held for 10 minutes (`send_protected`) | [`f11912bc…e99582`](https://stellar.expert/explorer/testnet/tx/f11912bcd8797dcf0ce9f1c368f17f34531389df23303a85ac109efc37e99582) |
| The deadline passes and the seller is paid (`release`) | [`7661576d…c80d0a`](https://stellar.expert/explorer/testnet/tx/7661576d3145b298a553b054cc341a505c57bdc0e390f47fcf122b3cc6c80d0a) |
| Tunde asks Mum for 20 USDC (`request`) | [`51ae127b…8e37bd`](https://stellar.expert/explorer/testnet/tx/51ae127b2167460bdddad5fa76c4c50f6d18b2704d3701c105eeaf5c2c8e37bd) |
| Mum pays it, with the usual undo window (`pay_request`) | [`e7287897…fa6b3c`](https://stellar.expert/explorer/testnet/tx/e7287897d64c00e3c741c8d3c588045de62935bd2303156461174d5053fa6b3c) |
| Ada declines a request (`decline_request`) | [`1601b845…0d0bab`](https://stellar.expert/explorer/testnet/tx/1601b845bc500ace41daf64fc9b0fcd53833b8eb7ffb3616c8da96362e0d0bab) |
| Tunde cancels a request before it's answered (`cancel_request`) | [`b9d2b8ff…39fa2f`](https://stellar.expert/explorer/testnet/tx/b9d2b8ff48d3b5affd127a4a0f8b12cf97c08532002537f445c684731339fa2f) |
| Tunde splits a 60 USDC dinner three ways (`request`, one per person) | [`d598dba8…441d82`](https://stellar.expert/explorer/testnet/tx/d598dba896eed7dc633c77383952fcc6eb952a2ab617d4a495ba895762441d82) |
| Ada pays her share (`pay_request`) | [`bbdc438a…8ed0e9`](https://stellar.expert/explorer/testnet/tx/bbdc438a0b2b12c0fbb1cb1fe70e77e7c1886ce1c5c8972e524c06fed68ed0e9) |
| Tunde sets up 2 USDC to Ada every minute, twice (`schedule`) | [`4c3298f8…f804cb`](https://stellar.expert/explorer/testnet/tx/4c3298f872915ad430eede016ec372c0983740f90260668b09742830c4f804cb) |
| The first instalment goes out, held for 30 seconds (`run_schedule`) | [`b99b3d8b…c61abf`](https://stellar.expert/explorer/testnet/tx/b99b3d8bfb06b1f87a6b6b9f7195839c8964f12f8000339a3e4bb456e8c61abf) |
| On the live app: Tunde sets up 2 USDC to Ada every minute, twice (`schedule`) | [`94d12cda…95ab42`](https://stellar.expert/explorer/testnet/tx/94d12cda0dfe85d6a574711657129f8ddcdc03aac596c5d9a2dbf7618295ab42) |
| First instalment (`run_schedule`) | [`a463876f…d2ef4c`](https://stellar.expert/explorer/testnet/tx/a463876f3550fec056fd26adc0a286380c3cbd43e3d07a22fd8f488547d2ef4c) |
| Second and last instalment (`run_schedule`) | [`5286c0ba…978226`](https://stellar.expert/explorer/testnet/tx/5286c0baa71f9d5d8b3a887d3052490f93355d707e27b55c0490f3b5bf978226) |
| Tunde sets up 5 USDC a week to Mum (`schedule`) | [`d4087c6e…019cb7`](https://stellar.expert/explorer/testnet/tx/d4087c6e3a857388fc0d204da6208b591e1f5f43bf7acb39784fd38153019cb7) |
| …and stops it, withdrawing the allowance (`stop_schedule`) | [`b2e3a4cc…44d889`](https://stellar.expert/explorer/testnet/tx/b2e3a4cc118c471957d254c3f51d1bbb51384e3f5adaa16c8ac17a379944d889) |
| Undo Help has no USDC, buys it with XLM on the exchange, then pays Ada 5 USDC (`send`) | [`d0f1daae…164f4a`](https://stellar.expert/explorer/testnet/tx/d0f1daaedc5ff3ca2d500aa1d203c6693941c0d535e34e299b4d1bbb9a164f4a) |

Earlier versions of the contract, with their own demo runs, are [CB5J66PU…N4LO](https://stellar.expert/explorer/testnet/contract/CB5J66PUCL5QK2MWFXFQEM53JR2RODKQPNKFS5XMQQE7TEJU2BHFN4LO) (schedules, usernames, swaps) and [CBZQHKH3…AMBLGU](https://stellar.expert/explorer/testnet/contract/CBZQHKH36WNII7BO5N36NVYXH53T3YILSMRZOUHVBR2ZABYCMOAMBLGU) (undo, trust and standing). See the git history for their transaction lists.

## Try it

Open [the live app](https://undo-lac.vercel.app/app) (or run it, see How to run) and press **Create the test people**. It creates five people on testnet, funds them from Friendbot, gives each a username (with a short suffix, since usernames are shared by everyone, for example `@tunde_4k2p`) and gives one of them a history. It takes under a minute:

- **Tunde**: you.
- **Mum**: Tunde trusts her, so payments to her land instantly.
- **Ada**: sells shoes online; Tunde has never paid her.
- **Quick Deals NG**: Mum and Ada have both paid it and taken the money back.
- **Undo Help**: the referee for protected purchases.

Tap anyone at the top of the app to see their side.

Things to try:

- Pay Quick Deals NG and read the warning, then press Undo. Pay Mum and it lands at once.
- Pay Ada for some sneakers with **Until it arrives**. Tap Ada at the top to see it waiting for her. Back as Tunde, press **Report a problem**, then switch to Undo Help and decide.
- **Request** tab: split a dinner bill with Mum and Ada, then switch to Mum and pay it.
- **Repeat** tab: send Ada 2 USDC **every minute**, 3 times, and watch the instalments go out.
- As Undo Help (who has no USDC), pay Ada in USDC: the app swaps XLM for it first.
- **Get paid** tab: your username, address, payment link and QR code.
- Under the balance: **Cash out to a bank** through Stellar's test anchor, or **Get test money**.

You can also connect a Freighter wallet on testnet instead.

## How to run

**Quickest: the live app**, [undo-lac.vercel.app](https://undo-lac.vercel.app). Nothing to install.

**Run the web app locally** against the deployed testnet contract. You need Node 20 or newer, and nothing else:

```bash
cd web
npm install
npm run dev            # http://localhost:3000
```

`web/.env` already points at the deployed contract, so there's nothing to configure. No secrets are involved: the test people's keys are made in your browser and stay there.

**Deploy your own copy of the contract.** You also need Rust and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) version 30 or newer (`brew install stellar-cli` or `cargo install --locked stellar-cli`):

```bash
./scripts/deploy.sh    # tests, builds and deploys; writes web/.env.local, which overrides web/.env
cd web && npm run dev
```

**Other commands:**

```bash
cargo test             # the 22 contract tests
cd web
npm run keeper         # releases due payments and runs due repeating payments, for everyone
npm run preview        # the app against an in-memory copy of the contract's rules, no network at all
```

Environment variables (all public, all in `web/.env`): `NEXT_PUBLIC_UNDO_CONTRACT_ID`, `NEXT_PUBLIC_STELLAR_RPC_URL`, `NEXT_PUBLIC_STELLAR_NETWORK`, and optionally `NEXT_PUBLIC_STELLAR_RPC_FALLBACKS` (comma-separated; on testnet it defaults to Gateway.fm's public RPC, used when the main one is slow).

## Contract

`contracts/undo/src/`, Soroban SDK 30: `lib.rs` (payments, trust, standing), `purchase.rs`, `names.rs`, `requests.rs`, `schedules.rs`, and 22 tests in `test.rs`. Any Stellar Asset Contract token works; the app uses XLM so anyone can try it with Friendbot funds, and USDC or EURC work the same way.

| Function | Who | What it does |
|---|---|---|
| `send(from, to, token, amount, hold, memo) -> id` | sender | Pays instantly if `to` is trusted, otherwise holds for `hold` seconds (30s to 7 days) |
| `undo(id)` | sender | Takes a held payment back while the window is open |
| `send_back(id)` | recipient | Refuses a held payment and returns it to the sender |
| `release(id)` | anyone | Delivers a held payment once its window has closed. If the recipient can't hold the token, it goes back to the sender (`Bounced`) |
| `set_trusted(owner, contact, bool)` | owner | Adds or removes a trusted contact |
| `payment(id)`, `outgoing(addr)`, `incoming(addr)` | read | Payment details and the last 50 payments per account |
| `standing(addr)`, `history_with(from, to)`, `is_trusted(owner, contact)` | read | What the app needs for the recipient check |
| `count()`, `limits()` | read | Total payments, and the allowed hold range |
| `send_protected(from, to, token, amount, deadline, referee, memo) -> id` | buyer | Holds a purchase until the buyer confirms, the deadline passes, or the referee decides |
| `confirm(id)`, `dispute(id, reason)` | buyer | Pay the seller now, or freeze the payment for the referee and say what went wrong |
| `respond(id, reply)` | seller | The seller's side of a dispute, for the referee to read |
| `dispute_notes(id)` | read | Both sides of a dispute, kept after it's settled |
| `settle(id, to_seller)` | referee | Decides a disputed purchase |
| `set_name(owner, name)`, `resolve(name)`, `name_of(addr)` | owner, read | Usernames: 3 to 20 of a–z, 0–9 and _ |
| `request(requester, payer, token, amount, memo) -> id` | requester | Asks for money |
| `pay_request(id, hold)`, `decline_request(id)`, `cancel_request(id)` | payer, requester | Answers a request; paying makes an ordinary Undo payment |
| `schedule(from, to, token, amount, every, count, hold, memo) -> id` | payer | Sets up repeating payments, with an allowance for exactly the total |
| `run_schedule(id)`, `stop_schedule(id)` | anyone, payer | Sends the instalment that's due; stops and withdraws the allowance |
| `refereeing(addr)`, `requests_for(addr)`, `requests_by(addr)`, `schedules_by(addr)`, `schedule_info(id)` | read | What the app lists |

Every state change emits an event (`held`, `instant`, `undone`, `delivered`, `returned`, `bounced`, `trust`) so indexers and wallets can follow along.

## Design notes

- Night: black, white and two colours that mean something. Coral is money you can still take back (the countdown ring, the Undo button, warnings about accounts people pull money back from); blue is trust and protection (trusted contacts, the chosen undo window, a purchase held until it arrives, the referee's view).
- Every held payment has a ring around its countdown that drains as the window runs out. Set in Funnel Display and Funnel Sans.
- Countdowns follow the ledger's close time, not the laptop clock.
- Test accounts release their own payments when the window closes; wallet users get a button instead, so their wallet is never asked to sign something they didn't start.

## Honest limits

- **Standing can be gamed by someone willing to pay fees**, by sending and undoing from many fresh accounts to smear an account. A production version would weight undos by amount and by the sender's own age and history. It is a warning, not a verdict.
- An undo window protects the sender, so the recipient waits. That's the trade, and why trusted contacts exist.
- Contacts live in the browser you saved them in. Moving them between devices is future work.
- **The referee is trusted** for the purchases that name them. They can only choose between buyer and seller, never take the money, but a production version would offer referees with a public track record, or a panel.
- Cash-out uses Stellar's test anchor on testnet. On mainnet you'd point it at a licensed anchor for the country (for example MoneyGram Access, or a local partner), each with its own fees, limits and identity checks.
- Nothing in the app is mocked: every button sends a real testnet transaction. The only stand-ins are the test people themselves, Undo Help as the referee, and Stellar's test anchor as the bank.
- This is a testnet prototype and hasn't been audited.

## License

MIT
