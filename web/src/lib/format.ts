/** Amounts on Stellar have 7 decimal places. */
const SCALE = BigInt(10_000_000);

export function toStroops(input: string): bigint | null {
  const clean = input.replace(/,/g, "").trim();
  if (!/^\d+(\.\d{0,7})?$/.test(clean)) return null;
  const [whole, frac = ""] = clean.split(".");
  const v = BigInt(whole) * SCALE + BigInt((frac + "0000000").slice(0, 7));
  return v > BigInt(0) ? v : null;
}

/** 1234.5 XLM -> "1,234.50". Keeps up to 7 decimals but never fewer than 2. */
export function formatAmount(stroops: bigint): string {
  const neg = stroops < BigInt(0);
  const v = neg ? -stroops : stroops;
  const whole = (v / SCALE).toLocaleString("en-US");
  let frac = (v % SCALE).toString().padStart(7, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/** Balances to the cent: fees leave long tails of stroops that nobody needs to read. */
export function formatBalance(stroops: bigint): string {
  const cent = BigInt(100_000);
  return formatAmount(stroops - (stroops % cent));
}

export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

/** 0:42, 9:58, 1:02:00, 23h 59m */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s >= 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h ${String(m).padStart(2, "0")}m`;
  }
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export function formatWhen(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return time;
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}

export function holdLabel(seconds: number): string {
  if (seconds % 86400 === 0) return `${seconds / 86400} day${seconds === 86400 ? "" : "s"}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `${seconds} seconds`;
}

/** "Quick Deals NG" -> "QD", "Mum" -> "MU", an address -> its first two characters. */
export function initials(name: string): string {
  if (/^[GC][A-Z2-7]{3}…/.test(name)) return name.slice(0, 2);
  const words = name.trim().split(/\s+/);
  if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

/** A countdown short enough for the ring: 9:48, 23h 59m, 2d 4h. */
export function formatRing(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 3600) return formatCountdown(s);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  if (d > 0) return `${d}d ${h}h`;
  return `${h}h ${Math.floor((s % 3600) / 60)}m`;
}
