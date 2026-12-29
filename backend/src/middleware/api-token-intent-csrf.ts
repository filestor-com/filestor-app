import { API_TOKEN_INTENT_LIMITS } from "../services/api-token-intent-ports";
import type { EphemeralApiTokenCorrelation } from "../services/api-token-intent-ports";
import { ApiTokenIntentError } from "../services/api-token-intent.service";

export const API_TOKEN_CORRELATION_COOKIE = "filestor.api_token_intent";

/** A browser request from an origin other than the configured one
 * (docs/design/api-token-creation-simplified.md § 5). Still an intent error
 * everywhere it was one; only the HTTP mapping names it, with the configured
 * origin, which is public configuration (the request's own origin is no
 * secret either). */
export class ApiTokenOriginError extends ApiTokenIntentError {
  constructor(readonly appOrigin: string) { super(); this.name = "ApiTokenOriginError"; }
}
const MAX_COOKIE_HEADER = 16_384;
const COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const COOKIE_VALUE = /^(?:[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*|"[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*")$/;

/** The trusted origin is configuration, never Host/X-Forwarded-* input.
 * OAuth callbacks need D/3's bound state/PKCE validation; they cannot use this
 * mutation helper as an exception to missing Origin. */
export function requireApiTokenIntentOrigin(headers: Headers, trustedOrigin: string, production: boolean): void {
  let trusted: URL;
  try { trusted = new URL(trustedOrigin); } catch { throw new ApiTokenIntentError(); }
  const loopbackDev = !production && trusted.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(trusted.hostname);
  if (trusted.origin !== trustedOrigin || trusted.username || trusted.password
    || (trusted.protocol !== "https:" && !loopbackDev)) throw new ApiTokenIntentError();
  const origin = headers.get("origin");
  // Exact serialized origin denies null, lists/coalesced duplicates, suffix
  // matches, credentials, ports/schemes other than the configured origin.
  // A present, different origin is a page opened at another address; a
  // missing one stays the generic refusal.
  if (origin !== trustedOrigin) throw origin === null ? new ApiTokenIntentError() : new ApiTokenOriginError(trustedOrigin);
  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none") throw new ApiTokenOriginError(trustedOrigin);
}

/** No percent-decoding, quote unwrapping, comma splitting, first/last-wins
 * cookie map, Domain fallback or chunk fallback. Return only to verifier. */
export function readApiTokenCorrelationCookie(header: string | null): string {
  if (header === null || header.length > MAX_COOKIE_HEADER || /[\u0000-\u001f\u007f,]/.test(header)) throw new ApiTokenIntentError();
  let value: string | undefined;
  for (const item of header.split(";")) {
    const part = item.replace(/^ +| +$/g, "");
    if (!part) continue;
    const separator = part.indexOf("=");
    const name = part.slice(0, separator);
    const cookieValue = part.slice(separator + 1);
    // Validate every pair before ignoring unrelated cookies. Otherwise an
    // ambiguous header could pass here but be interpreted differently later.
    if (separator <= 0 || !COOKIE_NAME.test(name) || !COOKIE_VALUE.test(cookieValue)) throw new ApiTokenIntentError();
    if (name !== API_TOKEN_CORRELATION_COOKIE) continue;
    if (value !== undefined) throw new ApiTokenIntentError();
    value = cookieValue;
    if (value.length !== 43 || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new ApiTokenIntentError();
  }
  if (value === undefined) throw new ApiTokenIntentError();
  return value;
}

/** Host-only by construction: there is no Domain or caller-supplied path.
 * The cookie only correlates an intent, never authenticates or grants proof. */
export function apiTokenCorrelationSetCookie(correlation: EphemeralApiTokenCorrelation, production: boolean): string {
  const raw = correlation.reveal();
  if (raw.length !== 43 || !/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new ApiTokenIntentError();
  return `${API_TOKEN_CORRELATION_COOKIE}=${raw}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${API_TOKEN_INTENT_LIMITS.cookieSeconds}${production ? "; Secure" : ""}`;
}

export function clearApiTokenCorrelationCookie(production: boolean): string {
  return `${API_TOKEN_CORRELATION_COOKIE}=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0${production ? "; Secure" : ""}`;
}
