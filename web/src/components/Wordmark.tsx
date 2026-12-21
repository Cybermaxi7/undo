import Link from "next/link";

/** "Undo" with a small return hook in red, the mark used on every page. */
export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="wordmark" aria-label="Undo, home">
      Undo
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M20 5v6.5a4.5 4.5 0 0 1-4.5 4.5H5.5M10 11l-5 5 5 5"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="square"
        />
      </svg>
    </Link>
  );
}
