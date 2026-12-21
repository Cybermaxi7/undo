# Undo

**Payments you can take back.** Undo holds a payment for a short window before it lands. If you typed the wrong account, or the seller stops replying the moment you pay, you press Undo and the money comes home. People you trust are paid instantly, and every undo becomes a warning for the next person who pays that account.

Built on Stellar with a single Soroban contract. Entry for Stellar Hacks: Full Orbit.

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
| Contract | `CB5J66PUCL5QK2MWFXFQEM53JR2RODKQPNKFS5XMQQE7TEJU2BHFN4LO` ([explorer](https://stellar.expert/explorer/testnet/contract/CB5J66PUCL5QK2MWFXFQEM53JR2RODKQPNKFS5XMQQE7TEJU2BHFN4LO)) |
| Wasm hash | `2a1edd1e7db76e0f30e44e87f4f1bb6722e4929759bb7a7cf76828d61d918a09` |
| Deploy transaction | [`8a96feb6…7b3e15`](https://stellar.expert/explorer/testnet/tx/8a96feb67972e3eedeacd848e602078e23acd6cec99b527fd48a0910ae7b3e15) |
| Tokens | XLM and Circle's test USDC, through their Stellar Asset Contracts |

Real transactions from a run of the demo on this contract:

| What happened | Transaction |
|---|---|
| Tunde sets up 2 USDC to Ada every minute, twice (`schedule`, with a USDC allowance for exactly 4) | [`370ee90d…c131c9`](https://stellar.expert/explorer/testnet/tx/370ee90d6a86a497ee32e54d69c3b5e29efa1818e2d68c6fa7b244e6f0c131c9) |
| First instalment goes out, held for 30 seconds (`run_schedule`) | [`cc95a266…649d1a`](https://stellar.expert/explorer/testnet/tx/cc95a266a82cd1ed20f41db8f818ce071df0945445b268f2332266aef6649d1a) |
| Its window closes and it lands with Ada (`release`) | [`f5ab1566…b35a7c`](https://stellar.expert/explorer/testnet/tx/f5ab1566e975bc81301092e944b7cb6ce68975db72e3ad6456fe3e0747b35a7c) |
| Second and last instalment (`run_schedule`) | [`0ba26b54…47be05`](https://stellar.expert/explorer/testnet/tx/0ba26b54130d43a09744ea3906e4cff67e8c6688d7093ea51edeb16c8247be05) |
| Tunde sets up 5 USDC a week to Mum (`schedule`) | [`75ae92b5…706bca`](https://stellar.expert/explorer/testnet/tx/75ae92b566474d98ef6ccd2c49ae767b063999e8fd6976dfe21290f49e706bca) |
| …and stops it, withdrawing the allowance (`stop_schedule`) | [`677f84a1…e0f9d7`](https://stellar.expert/explorer/testnet/tx/677f84a16b9a78396c6d5e00255f3d5ea6c48d6ee456bbd21a00014c19e0f9d7) |
| Tunde buys sneakers from `@adashoes`, 35 USDC held until they arrive (`send_protected`) | [`20508f05…3bc118`](https://stellar.expert/explorer/testnet/tx/20508f0555085bcca0088c38eedeebf4e8b9e96822346b83c9246e8f4b3bc118) |
| They arrive; Tunde presses I got it and Ada is paid (`confirm`) | [`8797ccd9…b118ef`](https://stellar.expert/explorer/testnet/tx/8797ccd91e23b60f816e170c01a017cb019046e0369eeb46c81a6061abb118ef) |
| Tunde splits a 90 USDC dinner with Mum and Ada (`request`, one per person) | [`12ac0a24…d939d8`](https://stellar.expert/explorer/testnet/tx/12ac0a24da7b492186fdcb93110b2384436983d0740c572649192f177cd939d8) |
| Mum pays her share (`pay_request`) | [`c321e7b2…772048`](https://stellar.expert/explorer/testnet/tx/c321e7b2a07a0bed4512c89b9af6490183b6ebc352e61263cad5a49e0f772048) |
| Undo Help has no USDC, buys it with XLM on the exchange, then pays Ada 5 USDC (`send`) | [`e97a846d…47ee38`](https://stellar.expert/explorer/testnet/tx/e97a846dd72c5e3ce74ba6a5062c284dbdb54d6fc1251790aa36c3f18147ee38) |

Earlier, on the first version of the contract (payments, undo, trust and standing only):

| What happened | Transaction |
|---|---|
| Tunde turns on USDC (`change_trust`) | [`b74486f1…01fdc3`](https://stellar.expert/explorer/testnet/tx/b74486f1b362d5be9880e2021801feb141bf4b5f10e57bde519636b26301fdc3) |
| Tunde swaps test XLM for test USDC on the Stellar exchange (`path_payment_strict_send`) | [`d2d175d2…79f20f`](https://stellar.expert/explorer/testnet/tx/d2d175d24065b603f56571cab3273a0d27c807703aa167b65d38f6f05679f20f) |
| Tunde marks Mum as trusted (`set_trusted`) | [`6a66af82…fd575e`](https://stellar.expert/explorer/testnet/tx/6a66af827e3a820a93f4ca2aa8c15eb47a1fca90b068c22572e0587928fd575e) |
| Mum pays Quick Deals NG 25 USDC, held (`send`) | [`2e5e2d92…336f25`](https://stellar.expert/explorer/testnet/tx/2e5e2d9284147f26f0e502ac59cc25dd7db221e9d6ce157a8bac65b191336f25) |
| Mum takes it back (`undo`) | [`4edd60ec…8a75f4`](https://stellar.expert/explorer/testnet/tx/4edd60ecfb68ce5fea4311301adca372e6002c1422b420ae5f445929b48a75f4) |
| Ada pays Quick Deals NG 25 USDC, held (`send`) | [`87d91dbe…d5ad73`](https://stellar.expert/explorer/testnet/tx/87d91dbe8ccf292d4133315c5cf0e33a568f1ca08c88f73330db5570f1d5ad73) |
| Ada takes it back (`undo`) | [`38e1fab1…a9f989`](https://stellar.expert/explorer/testnet/tx/38e1fab1fc58cab4a9dda4b0b1986c5fb0c52a8671b1a8ff4670b4781ca9f989) |
| Tunde pays Quick Deals NG 40 USDC despite the warning, held (`send`) | [`2ad50495…a19482`](https://stellar.expert/explorer/testnet/tx/2ad50495d49066b271af9636a7ea319c402a419b78d1289072605dd682a19482) |
| Tunde presses Undo, the 40 USDC comes home (`undo`) | [`80b16f5e…803b45`](https://stellar.expert/explorer/testnet/tx/80b16f5e6c4212d7cfcee0219e40f7a9e7bb55e0c4582127f40b637f58803b45) |
| Tunde pays Mum 20 USDC, lands instantly because she is trusted (`send`) | [`3b6d145f…603d84`](https://stellar.expert/explorer/testnet/tx/3b6d145fa858072d1fd130bb0a34874aee9709fce2adf9b1db47922b12603d84) |
| Tunde pays Ada 120.50 USDC with a 1-minute window (`send`) | [`fbf44659…d91120`](https://stellar.expert/explorer/testnet/tx/fbf446593a94eb3bd726a3580333f91d974bf31c93c968646fb23a1111d91120) |
| Window closes, the 120.50 USDC is released to Ada (`release`) | [`3c01447b…be2a34`](https://stellar.expert/explorer/testnet/tx/3c01447bc7d1c095520e264dc0943caa9ad3aeaea8987150901c011c7fbe2a34) |
| Tunde pays Ada 15 USDC, held (`send`) | [`5e2a53d1…67463e`](https://stellar.expert/explorer/testnet/tx/5e2a53d1ea95a623d0cf20f98422891fdfaf2b16e5c831782cf89a709167463e) |
| Ada says "not for me" and sends it back (`send_back`) | [`5461792e…3b3f6d`](https://stellar.expert/explorer/testnet/tx/5461792e005ee218558f62dc91c496754c9864be8d8e8e8e696b6a98903b3f6d) |

## Try it

Run the app (see How to run) and press **Create the test people**. It creates five people on testnet, funds them from Friendbot, gives each a username and gives one of them a history:

- **Tunde** (`@tunde`): you.
- **Mum** (`@mum`): Tunde trusts her, so payments to her land instantly.
- **Ada** (`@adashoes`): sells shoes online; Tunde has never paid her.
- **Quick Deals NG** (`@quickdeals`): Mum and Ada have both paid it and taken the money back.
- **Undo Help** (`@undohelp`): the referee for protected purchases.

Things to try:

- Pay Quick Deals NG and read the warning, then press Undo. Pay Mum and it lands at once.
- Pay `@adashoes` for some sneakers with **Until it arrives**. Tap Ada at the top to see it waiting for her. Back as Tunde, press **Report a problem**, then switch to Undo Help and decide.
- **Request** tab: split a dinner bill with Mum and Ada, then switch to Mum and pay it.
- Send Mum 5 USDC **every minute**, 3 times, and watch the instalments go out.
- As Undo Help (who has no USDC), pay Ada in USDC: the app swaps XLM for it first.
- **Get paid** tab: claim a username, or cash out to the test bank.

You can also connect a Freighter wallet on testnet instead.

## How to run

You need Rust, Node 20+ and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) version 30 or newer (`brew install stellar-cli` or `cargo install --locked stellar-cli`).

```bash
# 1. Test, build and deploy the contract to testnet.
#    Writes deployments/testnet.json and web/.env.local.
./scripts/deploy.sh

# 2. Run the web app
cd web
npm install
npm run dev            # http://localhost:3000

# 3. Optional: release payments for everyone when their window closes
npm run keeper
```

Contract tests on their own:

```bash
cargo test
```

To work on the interface with no network at all, `npm run preview` runs the app against an in-memory copy of the contract's rules.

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
- This is a testnet prototype and hasn't been audited.

## License

MIT
