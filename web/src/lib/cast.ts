import { Keypair } from "@stellar/stellar-sdk";
import { api, IS_PREVIEW } from "./api";
import { CONTRACT_ID, TOKENS } from "./config";
import { keypairSigner, type Signer } from "./stellar";

/**
 * Five test people, so anyone can try Undo without a wallet. Their keys
 * live in this browser only and hold testnet lumens from Friendbot.
 */
export type Role = "you" | "mum" | "ada" | "quick" | "help";

export interface Person {
  role: Role;
  name: string;
  /** Their Undo username, without the @. */
  handle: string;
  about: string;
  secret: string;
  address: string;
}

export const PEOPLE: { role: Role; name: string; handle: string; about: string }[] = [
  { role: "you", name: "Tunde", handle: "tunde", about: "You, to start with" },
  { role: "mum", name: "Mum", handle: "mum", about: "Tunde trusts her, so she's paid instantly" },
  { role: "ada", name: "Ada", handle: "adashoes", about: "Sells shoes online. Tunde has never paid her" },
  {
    role: "quick",
    name: "Quick Deals NG",
    handle: "quickdeals",
    about: "Sells phones online. Two people have already taken money back",
  },
  {
    role: "help",
    name: "Undo Help",
    handle: "undohelp",
    about: "The referee. Decides protected purchases when buyer and seller disagree",
  },
];

const KEY = "undo.cast.v3";

interface Saved {
  contract: string;
  people: Person[];
  seeded: boolean;
}

export function loadCast(): Person[] | null {
  if (IS_PREVIEW) return null;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Saved;
    return saved.contract === CONTRACT_ID && saved.seeded ? saved.people : null;
  } catch {
    return null;
  }
}

function save(people: Person[], seeded: boolean) {
  if (IS_PREVIEW) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ contract: CONTRACT_ID, people, seeded } satisfies Saved));
  } catch {
    /* private mode: the cast simply won't survive a reload */
  }
}

export function forgetCast() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing to forget */
  }
}

export function signerFor(p: Person): Signer {
  return keypairSigner(p.secret);
}

export interface SetupStep {
  label: string;
  state: "waiting" | "working" | "done" | "failed";
}

/**
 * Create and fund the five people, give them test USDC, then give Quick
 * Deals NG a history: Mum and Ada each send it a little and take it back.
 */
export async function setUpCast(onStep: (steps: SetupStep[]) => void): Promise<Person[]> {
  const steps: SetupStep[] = [
    { label: "Create five test accounts", state: "working" },
    { label: "Fund them with test lumens from Friendbot", state: "waiting" },
    { label: "Swap some lumens for test USDC on Stellar's exchange", state: "waiting" },
    { label: "Everyone claims a username, and Tunde marks Mum as trusted", state: "waiting" },
    { label: "Mum and Ada pay Quick Deals NG, then take it back", state: "waiting" },
  ];
  const tick = (i: number, state: SetupStep["state"]) => {
    steps[i] = { ...steps[i], state };
    if (state === "done" && steps[i + 1]) steps[i + 1] = { ...steps[i + 1], state: "working" };
    onStep(steps.map((s) => ({ ...s })));
  };
  onStep(steps.map((s) => ({ ...s })));

  let current = 0;
  try {
    // Usernames are shared by everyone using the contract, so each new set of
    // test people gets its own: @tunde_4k2p, @adashoes_4k2p and so on.
    const tag = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
    const people: Person[] = PEOPLE.map((p) => {
      const kp = Keypair.random();
      return { ...p, handle: `${p.handle}_${tag}`, secret: kp.secret(), address: kp.publicKey() };
    });
    save(people, false);
    tick(current++, "done");

    await Promise.all(people.map((p) => api.fund(p.address)));
    tick(current++, "done");

    const usdc = TOKENS.find((t) => t.code === "USDC")!;
    await Promise.all(
      people.map(async (p) => {
        const s = signerFor(p);
        await api.enableToken(s, usdc);
        if (p.role !== "quick" && p.role !== "help") await api.swapXlmFor(s, usdc, "2000");
      }),
    );
    tick(current++, "done");

    const [you, mum, ada, quick] = people;
    await Promise.all(people.map((p) => api.setName(signerFor(p), p.handle)));
    await api.setTrusted(signerFor(you), mum.address, true);
    tick(current++, "done");

    const STAKE = BigInt(25) * BigInt(10_000_000); // 25 USDC
    // One after the other: both payments touch Quick Deals NG's records.
    for (const { p, memo } of [
      { p: mum, memo: "Fridge deposit" },
      { p: ada, memo: "Phone screen" },
    ]) {
      const s = signerFor(p);
      const { id } = await api.send(s, usdc, quick.address, STAKE, 600, memo);
      await api.undo(s, id);
    }
    tick(current++, "done");

    save(people, true);
    return people;
  } catch (e) {
    tick(current, "failed");
    throw e;
  }
}

/** The referee protected purchases use: Undo Help for the test people. */
export function refereeFor(cast: Person[] | null): string {
  return cast?.find((p) => p.role === "help")?.address ?? "";
}
