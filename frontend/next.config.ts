import type { NextConfig } from "next";
import { apiProxyTarget } from "./lib/backend-url";

// Content-Security-Policy now lives in `middleware.ts` — it needs a
// per-request nonce, which static `next.config.ts` headers can't carry.
// The non-CSP security headers remain here as static headers since they
// don't vary per request.

// Same-origin reverse proxy for the backend API. The browser always
// fetches `/api/*` from the frontend's own origin (the browser-side
// `BASE_URL` is hard-coded to `""` in lib/api.ts + auth-client.ts), and
// Next.js forwards each request server-to-server to the URL below.
// Same-origin requests don't trigger CORS preflights, so the entire
// browser→backend OPTIONS surface is closed off (originally introduced
// to dodge a Cloudflare-edge quirk that stripped `Access-Control-Allow-*`
// headers from preflight responses).
//
// `NEXT_PUBLIC_API_URL` is the public origin that serves backend/API
// routes. Browser code uses it only where a direct public URL is needed,
// such as deriving the agent WebSocket URL in `app/storage/page.tsx`.
//
// `API_PROXY_URL` is server-only and lets single-domain deployments point
// Next.js rewrites at an internal backend address while keeping
// `NEXT_PUBLIC_API_URL` set to the public app origin. If unset, the proxy
// target falls back to the historical `NEXT_PUBLIC_API_URL` behavior.
//
// Hosted Filestor production is intentionally split today:
//
//   filestor.com / www.filestor.com -> frontend
//   app.filestor.com                -> backend/API/auth
//
// If a deploy accidentally sets `NEXT_PUBLIC_API_URL` to the frontend
// origin without also setting `API_PROXY_URL`, the rewrite points /api/*
// back at the frontend and auth config requests fail at runtime. Keep this
// fallback limited to Filestor-owned hosted domains so self-hosted
// single-domain installs can still route /api/* at their edge if desired.
const BACKEND_URL = apiProxyTarget({
  apiProxyUrl: process.env.API_PROXY_URL,
  publicApiUrl: process.env.NEXT_PUBLIC_API_URL,
});

// Next clones request bodies for middleware and external rewrites. Its
// default 10 MiB buffer truncates even an allowed 10 MiB Board image
// once multipart headers are included. Match getMaxRequestBodyBytes()
// in backend/src/security.ts. The backend still checks the file itself.
const uploadBytes = Math.floor(Number(process.env.MAX_UPLOAD_BYTES));
const requestBytes = Math.floor(uploadBytes * 1.05);

const nextConfig: NextConfig = {
  experimental: {
    middlewareClientMaxBodySize: Number.isSafeInteger(requestBytes) && requestBytes > 0
      ? requestBytes
      : Math.floor(25 * 1024 * 1024 * 1.05),
  },
  // `/settings` opens Account (SETTINGS_LANDING_PATH in lib/settings-sections,
  // pinned by tests/next-config.test.ts). A page-level redirect here would sit
  // under the Settings frame, whose client layout streams first, so it would
  // answer 200 with a client-side redirect instead of a 307. The query string
  // is forwarded.
  //
  // The bare `/api` opens the API docs (APIDOC-4). Redirects run before the
  // rewrite below, and a source without parameters matches only `/api`, so
  // every `/api/<path>` still goes to the backend unchanged.
  async redirects() {
    return [
      { source: "/settings", destination: "/settings/account", permanent: false },
      { source: "/api", destination: "/docs/api", permanent: false },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${BACKEND_URL}/api/:path*`,
      },
    ];
  },
  async headers() {
    const headers = [
      {
        key: "X-Frame-Options",
        value: "DENY",
      },
      {
        key: "Referrer-Policy",
        value: "strict-origin-when-cross-origin",
      },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=()",
      },
      {
        key: "X-Content-Type-Options",
        value: "nosniff",
      },
      {
        key: "Cross-Origin-Opener-Policy",
        value: "same-origin",
      },
    ];

    if (process.env.NODE_ENV === "production") {
      headers.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      });
    }

    return [
      {
        source: "/:path*",
        headers,
      },
      {
        source: "/account/approvals/:id",
        headers: [{ key: "Cache-Control", value: "no-store" }, { key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: "/account/api-tokens/review",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
