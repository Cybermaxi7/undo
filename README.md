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

- **Dollars, not just lumens.** Undo works with any Stellar Asset Contract token. The app offers USDC and XLM, checks that the recipient has turned USDC on before you send, and if a held payment still can't be delivered, the contract sends it back to you instead of leaving it stuck.
- **Contacts, links and QR codes.** Stellar only knows addresses, so Undo keeps an address book in your browser: paste an address once, give it a name. Your own address can be copied, shared as a payment link, or shown as a QR code that opens Undo with it filled in.
- **Trusted contacts skip the wait.** `set_trusted(owner, contact)` makes payments from `owner` to `contact` land instantly. Trust is one-way and only the owner can set it.
- **Undos become warnings.** The contract keeps a `Standing` for every account: how many distinct people have paid it, and how many distinct people took money back. Before you pay, the app shows it: *"2 of the 2 people who paid this account took their money back."* An account that honestly sends back money that wasn't meant for it builds a positive record (`returned`).

Nobody, including us, can move held money anywhere except back to the sender or on to the recipient. There is no admin key.

## What's on testnet

| | |
|---|---|
| Contract | `CBZQHKH36WNII7BO5N36NVYXH53T3YILSMRZOUHVBR2ZABYCMOAMBLGU` ([explorer](https://stellar.expert/explorer/testnet/contract/CBZQHKH36WNII7BO5N36NVYXH53T3YILSMRZOUHVBR2ZABYCMOAMBLGU)) |
| Wasm hash | `4bbf759fd9ce8d87084644cad757ed4b68e110c9fdd4a05c05f99283f613b817` ([upload tx](https://stellar.expert/explorer/testnet/tx/2f623bdb0d47b446bbbd436fef1d8f35a5e838a349513c1ed955f2a91cd13752)) |
| Deploy transaction | [`7a9a903a…e16a5b`](https://stellar.expert/explorer/testnet/tx/7a9a903a0d82cd376b06ee6d96296aa12fe846a698057820b38cb07881e16a5b) |
| Tokens | XLM and Circle's test USDC, through their Stellar Asset Contracts |

Real transactions from a run of the demo on testnet:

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

Run the app (see How to run) and press **Try it with test accounts**. It creates four people on testnet, funds them from Friendbot and gives one of them a history:

- **Tunde**: you.
- **Mum**: Tunde trusts her, so payments to her land instantly.
- **Ada**: sells shoes online; Tunde has never paid her.
- **Quick Deals NG**: Mum and Ada have both paid it and taken the money back.

Pay Quick Deals NG and read the warning, then press Undo. Pay Mum and it lands at once. Pay Ada with the 1-minute window and watch it land. Tap Ada at the top to see a payment arriving, and send one back. You can also connect a Freighter wallet on testnet instead.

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
| `release(id)` | anyone | Delivers a held payment once its window has closed. If the recipient can't hold the token, it goes back to the sender (`Bounced`) |
| `set_trusted(owner, contact, bool)` | owner | Adds or removes a trusted contact |
| `payment(id)`, `outgoing(addr)`, `incoming(addr)` | read | Payment details and the last 50 payments per account |
| `standing(addr)`, `history_with(from, to)`, `is_trusted(owner, contact)` | read | What the app needs for the recipient check |
| `count()`, `limits()` | read | Total payments, and the allowed hold range |

Every state change emits an event (`held`, `instant`, `undone`, `delivered`, `returned`, `bounced`, `trust`) so indexers and wallets can follow along.

## Design notes

- Night: black, white and two colours that mean something. Coral is money you can still take back (the countdown ring, the Undo button, warnings about accounts people pull money back from); blue is trust (trusted contacts, the chosen undo window).
- Every held payment has a ring around its countdown that drains as the window runs out. Set in Funnel Display and Funnel Sans.
- Countdowns follow the ledger's close time, not the laptop clock.
- Test accounts release their own payments when the window closes; wallet users get a button instead, so their wallet is never asked to sign something they didn't start.

## Honest limits

- **Standing can be gamed by someone willing to pay fees**, by sending and undoing from many fresh accounts to smear an account. A production version would weight undos by amount and by the sender's own age and history. It is a warning, not a verdict.
- An undo window protects the sender, so the recipient waits. That's the trade, and why trusted contacts exist.
- Contacts live in the browser you saved them in. Moving them between devices is future work.
- This is a testnet prototype and hasn't been audited.

## License

MIT
