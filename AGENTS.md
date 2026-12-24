# Running Undo

Undo is payments you can take back, on Stellar testnet: a Soroban contract (`contracts/undo`) and a Next.js app (`web`).

## Start the demo

```bash
cd web && npm install && npm run dev
```

Open http://localhost:3000/app and press **Create the test people**. That's the whole demo. It needs Node 20+ and a network connection to Stellar testnet. `web/.env` already points at the deployed contract `CBL62HI3WJ5RRHIYM6VQ6WXNTBPZCCXRUNOMBEQYTAYHCHDSDTAIINUH`; there are no secrets.

The same app is live at https://undo-lac.vercel.app.

## Check it

```bash
cargo test                      # 22 contract tests, from the repo root
cd web && npx tsc --noEmit      # type-check the app
cd web && npm run build         # production build
```

## Deploy your own contract

Needs Rust and Stellar CLI 30+. `./scripts/deploy.sh` runs the tests, builds the wasm, deploys to testnet and writes `web/.env.local` (which overrides `web/.env`).

## Where things are

- `contracts/undo/src/lib.rs`: payments, undo, release, trust, standing
- `contracts/undo/src/purchase.rs`: hold until it arrives, disputes, the referee
- `contracts/undo/src/names.rs`, `requests.rs`, `schedules.rs`: usernames, requests and splits, repeating payments
- `web/src/lib/stellar.ts`: every contract call, and the RPC fallback
- `web/src/lib/cashout.ts`: cash out through a SEP-10/SEP-24 anchor
- `web/src/app/app/page.tsx`: the app; `web/src/app/page.tsx`: the home page
