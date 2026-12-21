import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./site.css";
import "./app.css";

export const metadata: Metadata = {
  title: "Undo: payments you can take back",
  description:
    "Send money on Stellar with a short undo window. Typos and scams stop costing you everything, and people you trust still get paid instantly.",
};

export const viewport: Viewport = {
  themeColor: "#eef1f3",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
