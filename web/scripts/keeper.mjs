// Releases payments whose undo window (or purchase deadline) has passed, and
// sends repeating payments as they fall due, for everyone.
//
// The contract lets anyone call `release` and `run_schedule`, and the money
// can only go where its owner said, so a keeper needs no special rights:
// just a funded account to pay fees. Run it next to the app:  npm run keeper
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import {
  Account, BASE_FEE, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative,
} from "@stellar/stellar-sdk";

function env(name) {
  if (process.env[name]) return process.env[name];
  if (existsSync(".env.local")) {
    const line = readFileSync(".env.local", "utf8").split("\n").find((l) => l.startsWith(`${name}=`));
    if (line) return line.slice(name.length + 1).trim();
  }
  return "";
}

const CONTRACT_ID = env("NEXT_PUBLIC_UNDO_CONTRACT_ID");
const RPC_URL = env("NEXT_PUBLIC_STELLAR_RPC_URL") || "https://soroban-testnet.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const LOOKBACK = 200; // how many recent payments to watch
const EVERY_MS = 10_000;

if (!CONTRACT_ID) {
  console.error("No contract id. Run ../scripts/deploy.sh first.");
  process.exit(1);
}

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);

// The keeper's own key: created once, funded by Friendbot, kept in .keeper.
let keeper;
if (process.env.KEEPER_SECRET) keeper = Keypair.fromSecret(process.env.KEEPER_SECRET);
else if (existsSync(".keeper")) keeper = Keypair.fromSecret(readFileSync(".keeper", "utf8").trim());
else {
  keeper = Keypair.random();
  writeFileSync(".keeper", keeper.secret(), { mode: 0o600 });
  await server.fundAddress(keeper.publicKey());
  console.log(`Created and funded keeper ${keeper.publicKey()}`);
}

async function read(method, ...args) {
  const tx = new TransactionBuilder(new Account(keeper.publicKey(), "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(contract.call(method, ...args)).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result.retval);
}

async function call(method, id) {
  const account = await server.getAccount(keeper.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(contract.call(method, nativeToScVal(BigInt(id), { type: "u64" }))).setTimeout(60).build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keeper);
  const sent = await server.sendTransaction(prepared);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  return { hash: sent.hash, ok: done.status === "SUCCESS" };
}

async function tick() {
  const count = Number(await read("count"));
  const now = Number((await server.getLatestLedger()).closeTime);
  for (let id = Math.max(1, count - LOOKBACK + 1); id <= count; id++) {
    const p = await read("payment", nativeToScVal(BigInt(id), { type: "u64" }));
    if (Number(p.status) === 0 && now >= Number(p.release_at)) {
      try {
        const r = await call("release", id);
        console.log(`${new Date().toISOString()} released #${id} ${r.ok ? "" : "(failed) "}${r.hash}`);
      } catch (e) {
        // Usually someone else released it a moment earlier.
        console.log(`#${id} skipped: ${e.message}`);
      }
    }
  }
}

// Schedules have no counter to read, so walk the ids until one is missing.
let schedules = 0;
async function runSchedules() {
  for (;;) {
    try {
      await read("schedule_info", nativeToScVal(BigInt(schedules + 1), { type: "u64" }));
      schedules++;
    } catch {
      break;
    }
  }
  const now = Number((await server.getLatestLedger()).closeTime);
  for (let id = 1; id <= schedules; id++) {
    const s = await read("schedule_info", nativeToScVal(BigInt(id), { type: "u64" }));
    if (!s.active || now < Number(s.next_at)) continue;
    try {
      const r = await call("run_schedule", id);
      console.log(`${new Date().toISOString()} ran schedule #${id} ${r.ok ? "" : "(failed) "}${r.hash}`);
    } catch (e) {
      console.log(`schedule #${id} skipped: ${e.message}`);
    }
  }
}

console.log(`Keeper ${keeper.publicKey()} watching ${CONTRACT_ID}`);
for (;;) {
  try { await tick(); } catch (e) { console.error(e.message); }
  try { await runSchedules(); } catch (e) { console.error(e.message); }
  await new Promise((r) => setTimeout(r, EVERY_MS));
}
