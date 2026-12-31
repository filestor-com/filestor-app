import { NextRequest, NextResponse } from "next/server";
import { PRE_PAINT_THEME_SCRIPT_CSP_HASH } from "@/lib/theme-resolution";

// Same-origin everywhere. Browser API calls go to `/api/*` (relative),
// resolved against the frontend origin and covered by `connect-src 'self'`.
// The Next.js `rewrites()` proxy handles the server-to-server hop to the
// backend, which is invisible to the browser.

// Stripe domains — see next.config.ts comments for the full breakdown.
const stripeScripts = "https://js.stripe.com";
const stripeFrames = "https://js.stripe.com https://hooks.stripe.com";
const stripeConnect = "https://api.stripe.com";
const stripeImgs = "https://*.stripe.com";

/**
 * Marketing / legal routes that render server-side from hard-coded copy.
 * These have NO user input → no XSS surface, and they don't depend on a
 * per-request CSP nonce. Listing them lets middleware emit a permissive
 * CSP that allows their framework `<script>` tags to load whether the
 * page is statically prerendered or SSR'd — important if the page
 * pipeline ever drops `headers()` from the root layout (which would
 * make these pages static-cacheable and therefore unnonced).
 *
 * The trailing `(\/|$)` boundary is critical: without it `/pricingfake`
 * would match the `pricing` branch and inherit the relaxed CSP. We anchor
 * each alternative explicitly so the policy is route-name-precise.
 */
const MARKETING_PATH_RE = /^\/(pricing|privacy|terms|cookies|company|docs|subscriber-agreement|consent-preferences)(\/|$)/;
const APP_ROUTE_SEGMENTS = new Set([
  "api",
  "_next",
  "p",
  "publish",
  "publish-domain",
  "share",
  "home",
  "explorer",
  "notes",
  "agent-context",
  "agents",
  "storage",
  "docs",
  "billing",
  "signup",
  "login",
  "reset-password",
  "accept-invitation",
  "settings",
  // The pre-Settings paths stay reserved: each still answers with a redirect
  // into /settings/* (docs/design/ui-refresh.md Appendix A, Routes).
  "organization",
  "audit",
  "account",
  "admin",
  "support",
  "pricing",
  "company",
  "onboarding",
  "privacy",
  "terms",
  "cookies",
  "subscriber-agreement",
  "consent-preferences",
]);

function isMarketingPath(pathname: string): boolean {
  return pathname === "/" || MARKETING_PATH_RE.test(pathname);
}

function configuredAppHostnames(): Set<string> {
  const rawOrigins = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    ...(process.env.APP_TRUSTED_ORIGINS ?? "").split(","),
    ...(process.env.NEXT_PUBLIC_APP_TRUSTED_ORIGINS ?? "").split(","),
  ];

  const hostnames = rawOrigins.flatMap((raw) => {
    const trimmed = raw?.trim();
    if (!trimmed) return [];
    try {
      const url = new URL(trimmed);
      if (url.protocol !== "http:" && url.protocol !== "https:") return [];
      if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return [];
      return [url.hostname.toLowerCase()];
    } catch {
      return [];
    }
  });

  return new Set(hostnames);
}

function requestHostname(request: NextRequest): string {
  const host = request.headers.get("host") ?? request.nextUrl.hostname ?? "";
  return host.replace(/^\[/, "").replace(/\]$/, "").split(":")[0].toLowerCase();
}

function isLocalHost(host: string): boolean {
  return host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "::1";
}

function customDomainNoteSlug(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length !== 1) return null;
  const [segment] = parts;
  if (segment.includes(".")) return null;
  return segment;
}

function shouldRewriteCustomPublishDomain(request: NextRequest): string | null {
  const note = customDomainNoteSlug(request.nextUrl.pathname);
  if (!note) return null;
  const host = requestHostname(request);
  if (!host || isLocalHost(host) || !host.includes(".")) return null;
  const appHosts = configuredAppHostnames();
  if (appHosts.has(host)) return null;
  if (appHosts.size === 0 && APP_ROUTE_SEGMENTS.has(note)) return null;
  return note;
}

/**
 * Build a Content-Security-Policy string. In production we use
 * `'nonce-<value>' 'strict-dynamic'` on `script-src` — once a nonce is
 * present, CSP3 browsers ignore both `'self'` and `'unsafe-inline'` for
 * scripts, so the explicit listing is just for older clients.
 * `'strict-dynamic'` then lets nonce-trusted scripts load further
 * scripts they need (the Next.js runtime + Stripe.js do this).
 *
 * In dev we keep `'unsafe-inline' 'unsafe-eval'` because Next.js HMR
 * injects unnonce'd inline scripts and uses eval for hot-replace.
 *
 * For marketing routes (`isMarketing`), we drop the nonce requirement
 * and allow `'unsafe-inline'` — these pages have no user input and no
 * XSS surface, and dropping nonce lets them survive being statically
 * cached.
 *
 * NODE_ENV is read on every call rather than captured at module-load —
 * tests flip it dynamically, and the runtime cost of the env lookup is
 * negligible vs. the policy string concat itself.
 */
function buildCsp(nonce: string, isMarketing: boolean): string {
  const isProd = process.env.NODE_ENV === "production";
  let scriptSrcExtras: string;
  if (!isProd) {
    // Dev: HMR needs both. Same for marketing and authenticated.
    scriptSrcExtras = `'self' 'unsafe-inline' 'unsafe-eval' ${stripeScripts}`;
  } else if (isMarketing) {
    // Marketing/legal: no user input → no XSS surface. Permit inline so
    // statically cached HTML keeps working without nonces.
    scriptSrcExtras = `'self' 'unsafe-inline' ${stripeScripts}`;
  } else {
    // Authenticated app: strict nonce + strict-dynamic. CSP3 browsers
    // ignore 'self' and 'unsafe-inline' once nonce is present. The root
    // layout's pre-paint theme script is static (the root layout reads no
    // nonce), so it is allowed by its pinned hash alone. Only here: a hash in
    // the dev or marketing policy would disable their 'unsafe-inline'.
    scriptSrcExtras = `'self' 'nonce-${nonce}' ${PRE_PAINT_THEME_SCRIPT_CSP_HASH} 'strict-dynamic' ${stripeScripts}`;
  }

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "form-action 'self'",
    // api.pwnedpasswords.com — HIBP "Pwned Passwords" k-anonymity range API.
    // The agent-WS connect target is covered by `ws:` / `wss:` since it
    // points at the backend host directly (rewrites() doesn't proxy WS).
    `connect-src 'self' ws: wss: https://api.pwnedpasswords.com ${stripeConnect}`,
    `img-src 'self' data: blob: ${stripeImgs}`,
    "media-src 'self' blob:",
    "font-src 'self' data:",
    // style-src keeps 'unsafe-inline' because Tailwind/Next.js inject inline
    // styles for SSR. CSP3 hashes for every inline style would require
    // intercepting the render pipeline; XSS-style-injection is also a much
    // weaker primitive than XSS-script-injection.
    "style-src 'self' 'unsafe-inline'",
    `script-src ${scriptSrcExtras}`,
    `frame-src 'self' blob: ${stripeFrames}`,
    "worker-src 'self' blob:",
  ].join("; ");
}

/**
 * Generate a per-request nonce. 16 random bytes -> 22 base64 chars is more
 * than enough entropy to defeat guessing (~128 bits), and short enough that
 * the CSP header stays well under header-size limits even when emitted by
 * a 10-directive policy.
 */
function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function middleware(request: NextRequest) {
  const nonce = generateNonce();
  const customDomainNote = shouldRewriteCustomPublishDomain(request);
  const isMarketing = !customDomainNote && isMarketingPath(request.nextUrl.pathname);
  const csp = buildCsp(nonce, isMarketing);

  // Pass the nonce down to RSC layouts via a request header. The root layout
  // reads it via `headers()` — touching `headers()` also opts the layout
  // (and its subtree) into dynamic rendering, which is what makes the nonce
  // mechanism work end-to-end. Pages that get statically prerendered would
  // ship cached HTML with a stale nonce; dynamic rendering ensures fresh
  // markup with the current-request nonce.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // Setting CSP on the request headers lets the Next.js runtime inject it
  // into its own injected `<script>` tags — without this, framework scripts
  // would lack the nonce attribute and CSP would refuse them.
  requestHeaders.set("Content-Security-Policy", csp);

  const response = customDomainNote
    ? NextResponse.rewrite(new URL(`/publish-domain/${customDomainNote}`, request.url), {
        request: { headers: requestHeaders },
      })
    : NextResponse.next({ request: { headers: requestHeaders } });
  // The response header is what the browser actually enforces.
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Static asset routes have no XSS surface (no inline event handlers, no
  // user content) and skipping them saves the per-request work. Everything
  // else flows through and gets the nonce-bound CSP.
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
