import { useId } from "react";

type Tone = "red" | "blue" | "grey";

/**
 * A rubber-stamp postmark. Ring text runs around the top, the date sits
 * in the middle, and a little turbulence roughens the ink so it reads as
 * stamped rather than drawn.
 */
export function Postmark({
  ring,
  date,
  base = "UNDO",
  tone = "red",
  size = 112,
  fresh = false,
}: {
  ring: string;
  date: Date;
  base?: string;
  tone?: Tone;
  size?: number;
  fresh?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const day = date
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" })
    .toUpperCase();
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const cls = ["postmark", tone !== "red" && `postmark--${tone}`, fresh && "postmark--fresh"]
    .filter(Boolean)
    .join(" ");

  return (
    <svg className={cls} width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={`${ring}, ${day} ${time}`}>
      <defs>
        <filter id={`ink-${id}`} x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" />
          <feComponentTransfer>
            <feFuncA type="discrete" tableValues="0 1 1 1 1 0.85 1" />
          </feComponentTransfer>
        </filter>
        <path id={`top-${id}`} d="M 17 60 A 43 43 0 0 1 103 60" />
        <path id={`bottom-${id}`} d="M 22 64 A 38 38 0 0 0 98 64" />
      </defs>
      <g filter={`url(#ink-${id})`} stroke="currentColor" fill="none">
        <circle cx="60" cy="60" r="56" strokeWidth="3" />
        <circle cx="60" cy="60" r="31" strokeWidth="1.5" />
        <text fontSize="11.5" letterSpacing="0.6" stroke="none">
          <textPath href={`#top-${id}`} startOffset="50%" textAnchor="middle">
            {ring}
          </textPath>
        </text>
        <text fontSize="10" letterSpacing="1.2" stroke="none">
          <textPath href={`#bottom-${id}`} startOffset="50%" textAnchor="middle">
            {base}
          </textPath>
        </text>
        <text x="60" y="58" fontSize="11" textAnchor="middle" stroke="none">
          {day}
        </text>
        <text x="60" y="71" fontSize="11" textAnchor="middle" stroke="none">
          {time}
        </text>
      </g>
    </svg>
  );
}
