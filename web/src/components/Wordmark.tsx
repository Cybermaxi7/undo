import Link from "next/link";

/** "Undo" with a coral full stop: the colour of money you can still take back. */
export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="wordmark" aria-label="Undo, home">
      Undo<span aria-hidden="true">.</span>
    </Link>
  );
}
