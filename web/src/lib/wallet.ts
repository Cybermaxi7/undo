import freighter from "@stellar/freighter-api";
import { NETWORK_PASSPHRASE } from "./config";
import type { Signer } from "./stellar";

/** Connect Freighter (or any wallet that speaks its API) and wrap it as a Signer. */
export async function connectFreighter(): Promise<Signer> {
  const { isConnected } = await freighter.isConnected();
  if (!isConnected) {
    throw new Error("No Freighter wallet found in this browser. Install it, or try Undo with test accounts.");
  }
  const access = await freighter.requestAccess();
  if (access.error || !access.address) {
    throw new Error(access.error?.message ?? "The wallet didn't share an account.");
  }
  const net = await freighter.getNetworkDetails();
  if (net.networkPassphrase && net.networkPassphrase !== NETWORK_PASSPHRASE) {
    throw new Error("Your wallet is on a different network. Switch it to Testnet and connect again.");
  }
  const address = access.address;
  return {
    address,
    async sign(txXdr) {
      const res = await freighter.signTransaction(txXdr, { networkPassphrase: NETWORK_PASSPHRASE, address });
      if (res.error) throw new Error(res.error.message ?? "The wallet declined to sign.");
      return res.signedTxXdr;
    },
  };
}
