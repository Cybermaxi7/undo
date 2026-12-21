#!/usr/bin/env bash
# Build the Undo contract, deploy it to Stellar testnet, and point the web
# app at it. Safe to run again: each run deploys a fresh contract.
set -euo pipefail

cd "$(dirname "$0")/.."
NETWORK=testnet
DEPLOYER=undo-deployer

if ! command -v stellar >/dev/null 2>&1; then
  echo "Stellar CLI not found. Install it with one of:"
  echo "  brew install stellar-cli   (version 30 or newer)"
  echo "  cargo install --locked stellar-cli"
  exit 1
fi

CLI_MAJOR=$(stellar --version | head -1 | sed -E 's/^stellar ([0-9]+).*/\1/')
if [ "${CLI_MAJOR:-0}" -lt 30 ]; then
  echo "This contract uses soroban-sdk 30, which needs Stellar CLI 30 or newer."
  echo "You have: $(stellar --version | head -1)"
  echo "Upgrade with:  brew upgrade stellar-cli   (or: cargo install --locked stellar-cli)"
  exit 1
fi

echo "==> Making sure Rust can build Soroban contracts"
rustup target add wasm32v1-none >/dev/null

if ! stellar keys address "$DEPLOYER" >/dev/null 2>&1; then
  echo "==> Creating and funding the deployer key '$DEPLOYER' on $NETWORK"
  stellar keys generate "$DEPLOYER" --network "$NETWORK" --fund
fi
DEPLOYER_ADDRESS=$(stellar keys address "$DEPLOYER")

echo "==> Running the contract tests"
cargo test --quiet

echo "==> Building the contract"
stellar contract build --package undo
WASM=target/wasm32v1-none/release/undo.wasm

echo "==> Uploading the code"
WASM_HASH=$(stellar contract upload --wasm "$WASM" --source-account "$DEPLOYER" --network "$NETWORK" 2> >(tee .deploy.log >&2))

echo "==> Deploying a contract instance"
CONTRACT_ID=$(stellar contract deploy --wasm-hash "$WASM_HASH" --source-account "$DEPLOYER" --network "$NETWORK" --alias undo 2> >(tee -a .deploy.log >&2))
DEPLOY_TX=$(grep -oE '[0-9a-f]{64}' .deploy.log | grep -v "$WASM_HASH" | tail -1 || true)
rm -f .deploy.log

mkdir -p deployments
cat > deployments/testnet.json <<JSON
{
  "network": "testnet",
  "contractId": "$CONTRACT_ID",
  "wasmHash": "$WASM_HASH",
  "deployTx": "$DEPLOY_TX",
  "deployer": "$DEPLOYER_ADDRESS",
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON

cat > web/.env.local <<ENV
NEXT_PUBLIC_UNDO_CONTRACT_ID=$CONTRACT_ID
NEXT_PUBLIC_STELLAR_RPC_URL=https://soroban-testnet.stellar.org
NEXT_PUBLIC_STELLAR_NETWORK=TESTNET
ENV

echo
echo "Deployed."
echo "  Contract:  $CONTRACT_ID"
echo "  Explorer:  https://stellar.expert/explorer/testnet/contract/$CONTRACT_ID"
echo "  Saved to deployments/testnet.json and web/.env.local"
echo
echo "Next: cd web && npm install && npm run dev"
