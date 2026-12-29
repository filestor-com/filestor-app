// FIX-85 (docs/design/fix-85-callback-relay.md): Google and GitHub return to
// the URI registered with them, on the backend host (BETTER_AUTH_URL), but the
// host-only auth cookies live on the frontend host (APP_URL), which reaches the
// backend through its /api proxy. A callback landing on the backend host is
// sent once to a fixed relayed path on APP_URL, so the browser brings it back
// through the proxy with its cookies; the relayed route never relays again.
import { inheritSocketPeer } from "../security";

export const GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";
export const GOOGLE_RELAYED_CALLBACK_PATH = "/api/auth/google/relayed-callback";
export const GITHUB_CALLBACK_PATH = "/api/integrations/github/callback";
export const GITHUB_RELAYED_CALLBACK_PATH = "/api/integrations/github/relayed-callback";
const MAXIMUM_QUERY_BYTES = 16_384;

const PRIVATE_HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer" } as const;

/** APP_URL's origin when its hostname differs from the auth host's, else null
 *  (one host: the callback already arrives with the cookies). */
export function callbackRelayOrigin(appUrl: string, authUrl: string): string | null {
  const app = new URL(appUrl), auth = new URL(authUrl);
  return app.hostname === auth.hostname ? null : app.origin;
}

/** The 303 that hands a backend-host callback to `relayedPath` on `origin`,
 *  with the query unchanged; 400 for a query over the bound. */
export function relayCallback(request: Request, origin: string, relayedPath: string): Response {
  const search = new URL(request.url).search;
  if (Buffer.byteLength(search, "utf8") > MAXIMUM_QUERY_BYTES) {
    return new Response(null, { status: 400, headers: PRIVATE_HEADERS });
  }
  const location = new URL(relayedPath, origin);
  location.search = search;
  return new Response(null, { status: 303, headers: { location: location.toString(), ...PRIVATE_HEADERS } });
}

/** The relayed request rebuilt on `callbackPath`, with its query, headers and
 *  client address, so every downstream check, limit and audit sees the
 *  original callback. */
export function canonicalCallbackRequest(request: Request, callbackPath: string): Request {
  const url = new URL(request.url);
  url.pathname = callbackPath;
  const canonical = new Request(url, { method: "GET", headers: request.headers });
  inheritSocketPeer(canonical, request);
  return canonical;
}
