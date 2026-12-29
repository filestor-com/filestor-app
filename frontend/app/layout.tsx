import type { Metadata } from "next";
import localFont from "next/font/local";
import "@/tailwind.css";
import { Providers } from "@/components/providers";
import { PRE_PAINT_THEME_SCRIPT } from "@/lib/theme-resolution";

// Self-hosted, unchanged upstream faces (OFL-1.1, each family's OFL.txt beside
// its file), so `next build` never fetches from the network
// (docs/design/self-hosted-fonts.md, docs/design/ui-refresh.md § 3.3).
// Geist covers UI text and page titles with one variable file.
// tailwind.css maps both --font-sans and --font-title to --font-geist.
const geist = localFont({
  src: "./fonts/geist/geist-wght.woff2",
  weight: "100 900",
  style: "normal",
  display: "swap",
  variable: "--font-geist",
  fallback: ["-apple-system", "Segoe UI", "system-ui", "sans-serif"],
});

export const metadata: Metadata = {
  title: "Filestor",
  description: "Web file explorer",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // `light` is only the no-script fallback: the pre-paint script resolves the
    // stored choice (or `system`) before first paint on every route. It is not
    // nonced — the root layout stays static — so the app CSP allows it by hash
    // (middleware.ts); suppressHydrationWarning covers the attribute it sets.
    <html lang="en" data-theme="light" suppressHydrationWarning className={geist.variable}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PRE_PAINT_THEME_SCRIPT }} />
      </head>
      <body className="overflow-hidden font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
