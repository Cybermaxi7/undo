/**
 * The address book. Stellar only knows addresses (G…); names are something
 * each person keeps for themselves, so contacts live in this browser,
 * separately for every account you use here.
 */
export interface Contact {
  address: string;
  name: string;
}

const KEY = "undo.contacts.v1";

type Book = Record<string, Contact[]>;

function read(): Book {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Book;
  } catch {
    return {};
  }
}

function write(book: Book) {
  try {
    localStorage.setItem(KEY, JSON.stringify(book));
  } catch {
    /* private mode: contacts last until reload */
  }
}

export function loadContacts(owner: string): Contact[] {
  return read()[owner] ?? [];
}

export function saveContact(owner: string, contact: Contact): Contact[] {
  const book = read();
  const name = contact.name.trim().slice(0, 40);
  const list = (book[owner] ?? []).filter((c) => c.address !== contact.address);
  book[owner] = [...list, { address: contact.address, name }].sort((a, b) => a.name.localeCompare(b.name));
  write(book);
  return book[owner];
}

export function removeContact(owner: string, address: string): Contact[] {
  const book = read();
  book[owner] = (book[owner] ?? []).filter((c) => c.address !== address);
  write(book);
  return book[owner];
}

/** A link that opens Undo ready to pay `address`. Also what the QR code holds. */
export function paymentLink(address: string, name?: string, amount?: string): string {
  const url = new URL("/app", window.location.origin);
  url.searchParams.set("pay", address);
  if (name) url.searchParams.set("name", name);
  if (amount) url.searchParams.set("amount", amount);
  return url.toString();
}

export interface PaymentRequest {
  to: string;
  name?: string;
  amount?: string;
  token?: string;
}

let taken: PaymentRequest | null | undefined;

/**
 * Read a payment request from the page address once, then tidy the address.
 * Cached, so React's double-run of effects in development sees it too.
 */
export function takePaymentRequest(): PaymentRequest | null {
  if (taken !== undefined) return taken;
  taken = readRequest();
  return taken;
}

function readRequest(): PaymentRequest | null {
  const params = new URLSearchParams(window.location.search);
  const to = params.get("pay");
  if (!to) return null;
  const req: PaymentRequest = {
    to,
    name: params.get("name") ?? undefined,
    amount: params.get("amount") ?? undefined,
    token: params.get("token") ?? undefined,
  };
  window.history.replaceState(null, "", window.location.pathname);
  return req;
}
