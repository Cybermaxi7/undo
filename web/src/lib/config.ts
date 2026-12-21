import { Asset, Networks } from "@stellar/stellar-sdk";

const network = (process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? "TESTNET").toUpperCase();

export const NETWORK_PASSPHRASE =
  network === "PUBLIC" ? Networks.PUBLIC : Networks.TESTNET;

export const IS_TESTNET = NETWORK_PASSPHRASE === Networks.TESTNET;

export const RPC_URL =
  process.env.NEXT_PUBLIC_STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";

export const CONTRACT_ID = process.env.NEXT_PUBLIC_UNDO_CONTRACT_ID ?? "";

/** Lumens, through their Stellar Asset Contract. Any SAC token works the same way. */
export const XLM_CONTRACT_ID = Asset.native().contractId(NETWORK_PASSPHRASE);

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
