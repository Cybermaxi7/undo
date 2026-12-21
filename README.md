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
3. **It lands.** When the window closes, anyone can call `release`, but the money can only go to the recipient. The app does this automatically, and `web/scripts/keeper.mjs` does it for every payment.

On top of that:

- **Trusted contacts skip the wait.** `set_trusted(owner, contact)` makes payments from `owner` to `contact` land instantly. Trust is one-way and only the owner can set it.
- **Undos become warnings.** The contract keeps a `Standing` for every account: how many distinct people have paid it, and how many distinct people took money back. Before you pay, the app shows it: *"2 of the 2 people who paid this account took their money back."* An account that honestly sends back money that wasn't meant for it builds a positive record (`returned`).

Nobody, including us, can move held money anywhere except back to the sender or on to the recipient. There is no admin key.

## What's on testnet

| | |
|---|---|
| Contract | `CCJMGDNCNYFC44SF2F6EOLEEJCJRASQRA24ELVPNROPLFFZW3I6VRI7R` ([explorer](https://stellar.expert/explorer/testnet/contract/CCJMGDNCNYFC44SF2F6EOLEEJCJRASQRA24ELVPNROPLFFZW3I6VRI7R)) |
| Wasm hash | `5fdc717619d4b9314dc32a7b27e7ea73ecbcb8a422fc15d53a9a96b92c78be60` ([upload tx](https://stellar.expert/explorer/testnet/tx/0f136332f3f1674a353bddffbf8614091cb90aa40dbe07b2632b7c0b2b12a358)) |
| Deploy transaction | [`87bd2284…db0e1e3`](https://stellar.expert/explorer/testnet/tx/87bd228419c236071afb22c49c9bd77123d8b76d33ce978b0be7c2819db0e1e3) |

Example transactions from the demo:

| Action | Transaction |
|---|---|
| Tunde marks Mum as trusted | `TX_TRUST` |
| Payment to Quick Deals NG, held | `TX_SEND_HELD` |
| Tunde presses Undo | `TX_UNDO` |
| Instant payment to Mum (trusted) | `TX_SEND_INSTANT` |
| Window closes, payment released to Ada | `TX_RELEASE` |

## Try it

Run the app (see How to run) and press **Try it with test accounts**. It creates four people on testnet, funds them from Friendbot and gives one of them a history:

- **Tunde**: you.
- **Mum**: Tunde trusts her, so payments to her land instantly.
- **Ada**: sells shoes online; Tunde has never paid her.
- **Quick Deals NG**: Mum and Ada have both paid it and taken the money back.

Pay Quick Deals and watch the warning, pay Ada with a one-minute window and press Undo, pay Mum and see it land at once. Switch to Ada at the top to see a payment arriving and to send one back. You can also connect a Freighter wallet on testnet instead.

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

`contracts/undo/src/lib.rs`, Soroban SDK 30. Any Stellar Asset Contract token works; the app uses XLM so anyone can try it with Friendbot funds, and USDC or EURC work the same way.

| Function | Who | What it does |
|---|---|---|
| `send(from, to, token, amount, hold, memo) -> id` | sender | Pays instantly if `to` is trusted, otherwise holds for `hold` seconds (30s to 7 days) |
| `undo(id)` | sender | Takes a held payment back while the window is open |
| `send_back(id)` | recipient | Refuses a held payment and returns it to the sender |
| `release(id)` | anyone | Delivers a held payment once its window has closed |
| `set_trusted(owner, contact, bool)` | owner | Adds or removes a trusted contact |
| `payment(id)`, `outgoing(addr)`, `incoming(addr)` | read | Payment details and the last 50 payments per account |
| `standing(addr)`, `history_with(from, to)`, `is_trusted(owner, contact)` | read | What the app needs for the recipient check |
| `count()`, `limits()` | read | Total payments, and the allowed hold range |

Every state change emits an event (`held`, `instant`, `undone`, `delivered`, `returned`, `trust`) so indexers and wallets can follow along.

## Design notes

- The red-and-blue airmail border only ever appears around money that is still in the air, and it drains clockwise as the window runs out. An undone payment gets a "returned to sender" postmark. Everything else is black ink on paper, set in Archivo.
- Countdowns follow the ledger's close time, not the laptop clock.
- Test accounts release their own payments when the window closes; wallet users get a button instead, so their wallet is never asked to sign something they didn't start.

## Honest limits

- **Standing can be gamed by someone willing to pay fees**, by sending and undoing from many fresh accounts to smear an account. A production version would weight undos by amount and by the sender's own age and history. It is a warning, not a verdict.
- An undo window protects the sender, so the recipient waits. That's the trade, and why trusted contacts exist.
- This is a testnet prototype and hasn't been audited.

## License

MIT
