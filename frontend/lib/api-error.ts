/** Error thrown by the api client for non-2xx responses. Carries a
 *  structured `code` when the backend returned one (e.g.
 *  "PROVIDER_UNSUPPORTED") so callers branch on the code instead of
 *  substring-matching the message; `message` is still the backend's
 *  human-readable copy. Lives in its own leaf module so components can
 *  `instanceof`/`catch` it without a runtime `lib/api` import (a class is
 *  a value, so it gets its own file). This is the only export path —
 *  `lib/api.ts` uses it but does not re-export it. */
export class ApiError extends Error {
  readonly code: string | null;
  readonly status: number;
  /** The `conflict` of a 409 that carries one (Board field conflicts). */
  readonly conflict: unknown;
  /** `Retry-After` in seconds, when the response named one (429, busy). */
  readonly retryAfterSeconds: number | null;
  constructor(message: string, code: string | null, status: number, conflict?: unknown, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.conflict = conflict;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** A token request refused because the page is open at another address
 *  than the server's configured one (docs/design/api-token-creation-simplified.md
 *  § 5). `appOrigin` is that configured origin, validated as a bare http(s)
 *  origin before it is kept. */
export class ApiTokenOriginMismatchError extends ApiError {
  readonly appOrigin: string;
  constructor(status: number, appOrigin: string) {
    super("Couldn't load API token information", "API_TOKEN_ORIGIN_MISMATCH", status);
    this.name = "ApiTokenOriginMismatchError";
    this.appOrigin = appOrigin;
  }
}

/** A bare origin (`https://host[:port]`, or loopback `http://`), else null. */
export function bareAppOrigin(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 256) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  const loopback = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return url.origin === value && (url.protocol === "https:" || loopback) ? value : null;
}
