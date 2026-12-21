import { encode } from "uqr";

/** A QR code drawn as one SVG path, so it stays sharp at any size. */
export function QrCode({ value, size = 184, label }: { value: string; size?: number; label: string }) {
  const { data, size: n } = encode(value, { ecc: "M", border: 2 });
  let d = "";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (data[y][x]) d += `M${x} ${y}h1v1h-1z`;
    }
  }
  return (
    <svg
      className="qr"
      width={size}
      height={size}
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
    >
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
