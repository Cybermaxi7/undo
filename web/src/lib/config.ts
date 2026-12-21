import { Asset, Networks } from "@stellar/stellar-sdk";

const network = (process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? "TESTNET").toUpperCase();

export const NETWORK_PASSPHRASE =
  network === "PUBLIC" ? Networks.PUBLIC : Networks.TESTNET;

export const IS_TESTNET = NETWORK_PASSPHRASE === Networks.TESTNET;

export const RPC_URL =
  process.env.NEXT_PUBLIC_STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";

/**
 * Other public RPC servers to fall back to when the first one stops
 * answering. On testnet that's Gateway.fm's free public endpoint.
 */
export const RPC_FALLBACKS = (
  process.env.NEXT_PUBLIC_STELLAR_RPC_FALLBACKS ??
  (NETWORK_PASSPHRASE === Networks.TESTNET ? "https://soroban-rpc.testnet.stellar.gateway.fm" : "")
)
  .split(",")
  .map((u) => u.trim())
  .filter(Boolean);

export const HORIZON_URL = IS_TESTNET ? "https://horizon-testnet.stellar.org" : "https://horizon.stellar.org";

export const CONTRACT_ID = process.env.NEXT_PUBLIC_UNDO_CONTRACT_ID ?? "";

/** Lumens, through their Stellar Asset Contract. Any SAC token works the same way. */
export const XLM_CONTRACT_ID = Asset.native().contractId(NETWORK_PASSPHRASE);

/** Circle's USDC. The testnet issuer is Circle's own test asset. */
export const USDC_ASSET = new Asset(
  "USDC",
  IS_TESTNET
    ? "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
    : "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
);
export const USDC_CONTRACT_ID = USDC_ASSET.contractId(NETWORK_PASSPHRASE);

export interface Token {
  code: "XLM" | "USDC";
  contract: string;
  /** Classic asset, for trustline checks. Undefined for XLM, which needs none. */
  asset?: Asset;
}

export const TOKENS: Token[] = [
  { code: "XLM", contract: XLM_CONTRACT_ID },
  { code: "USDC", contract: USDC_CONTRACT_ID, asset: USDC_ASSET },
];

export function tokenByContract(contract: string): Token | undefined {
  return TOKENS.find((t) => t.contract === contract);
}

export const EXPLORER = IS_TESTNET
  ? "https://stellar.expert/explorer/testnet"
  : "https://stellar.expert/explorer/public";

/** Hold windows offered in the send form, in seconds. */
export const HOLDS = [
  { seconds: 60, label: "1 min" },
  { seconds: 600, label: "10 min" },
  { seconds: 3600, label: "1 hour" },
  { seconds: 86400, label: "1 day" },
] as const;

/** How long a protected purchase waits for the buyer, in seconds. */
export const DEADLINES = [
  { seconds: 600, label: "10 min" },
  { seconds: 86400, label: "1 day" },
  { seconds: 3 * 86400, label: "3 days" },
  { seconds: 7 * 86400, label: "7 days" },
] as const;

/** How often a scheduled payment repeats, in seconds. "Every minute" is there so it can be watched live. */
export const REPEATS = [
  { seconds: 0, label: "Once" },
  { seconds: 60, label: "Every minute" },
  { seconds: 86400, label: "Daily" },
  { seconds: 7 * 86400, label: "Weekly" },
  { seconds: 30 * 86400, label: "Monthly" },
] as const;

/**
 * Who settles disputes on protected purchases for people using their own
 * wallet. The test people bring their own referee, Undo Help.
 */
export const REFEREE = process.env.NEXT_PUBLIC_UNDO_REFEREE ?? "";
