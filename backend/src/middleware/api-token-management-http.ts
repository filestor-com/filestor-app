import { isAPIError } from "better-auth/api";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Auth } from "../auth";
import { resolveClientAddress } from "../security";
import { ApiTokenIntentError } from "../services/api-token-intent.service";
import { ApiTokenError } from "../services/api-token.service";
import { ApiTokenBudgetError } from "../services/api-token-rate-budget.service";
import { isActiveBan } from "../services/identity-policy";
import { CredentialPolicyError } from "../services/api-token-access-policy.service";
import { hasSessionAuthCookie, readApiTokenCredential, sessionAuthCookieNames } from "./api-token-credentials";
import { ApiTokenOriginError, requireApiTokenIntentOrigin } from "./api-token-intent-csrf";
export const API_TOKEN_FLOW_COOKIE = "filestor.api_token_flow";
export const API_TOKEN_REAUTH_HEADER = "x-filestor-token-reauth";
/** Reject ambiguous cookie interpretations, including secure/cache/chunk aliases. */
export function optionalApiTokenCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  if (header.length > 16384 || /[\u0000-\u001f\u007f,]/.test(header)) throw new ApiTokenIntentError();
  let result: string | undefined;
  for (const item of header.split(";")) {
    const part = item.trim(); if (!part) continue;
    const i = part.indexOf("="), key = part.slice(0, i), value = part.slice(i + 1);
    if (i < 1 || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || !/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/.test(value)) throw new ApiTokenIntentError();
    if ([name, `__Secure-${name}`, `__Host-${name}`].some(alias => key.startsWith(`${alias}.`) || (alias !== name && key === alias))) throw new ApiTokenIntentError();
    if (key === name) { if (result !== undefined) throw new ApiTokenIntentError(); result = value; }
  }
  if (result === "") throw new ApiTokenIntentError(); return result;
}
export function uniqueApiTokenCookie(header: string | null, name: string): string {
  const value = optionalApiTokenCookie(header, name);
  if (value === undefined) throw new ApiTokenIntentError(); return value;
}
export function apiTokenFlowCookie(value: string, production: boolean) {
  return `${API_TOKEN_FLOW_COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${value ? 900 : 0}${production ? "; Secure" : ""}`;
}
export function requireApiTokenReadOrigin(request: Request, origin: string, production: boolean) {
  if (request.headers.has("origin")) return requireApiTokenIntentOrigin(request.headers, origin, production);
  let ref: URL; try { ref = new URL(request.headers.get("referer") ?? ""); } catch { throw new ApiTokenIntentError(); }
  // A page at another address (filestor.com for www.filestor.com) is named
  // as such; the checks themselves are unchanged.
  if (ref.origin !== origin || request.headers.get("sec-fetch-site") !== "same-origin") {
    requireApiTokenIntentOrigin(new Headers({ origin, "sec-fetch-site": "same-origin" }), origin, production);
    throw new ApiTokenOriginError(origin);
  }
  requireApiTokenIntentOrigin(new Headers({ origin, "sec-fetch-site": "same-origin" }), origin, production);
}
export function requireApiTokenSessionCredentials(request: Request, auth: Pick<Auth, "options">) {
  if (readApiTokenCredential(request.headers, sessionAuthCookieNames(auth)) !== null) throw new CredentialPolicyError("AUTH_METHOD_NOT_ALLOWED");
}
export function hasApiTokenSessionMaterial(request: Request, auth: Pick<Auth, "options">): boolean {
  const names = sessionAuthCookieNames(auth).flatMap(name => {
    const base = name.replace(/^__(?:Secure|Host)-/, ""); return [base, `__Secure-${base}`, `__Host-${base}`];
  });
  return hasSessionAuthCookie(request.headers.get("cookie"), names);
}
/** Pinned Better Call 1.3.7 signed-cookie protocol, with Better Auth's actual
 * configured cookie name/secret. It supplies only the MFA progress read. */
export async function readApiTokenMfaChallenge(request: Request, auth: Auth): Promise<string> {
  requireApiTokenSessionCredentials(request, auth);
  if (hasApiTokenSessionMaterial(request, auth)) throw new ApiTokenIntentError();
  const context = await auth.$context;
  if (("secondaryStorage" in context.options && context.options.secondaryStorage) || context.options.session?.cookieCache?.enabled) throw new ApiTokenIntentError();
  const name = context.createAuthCookie("two_factor").name, header = request.headers.get("cookie");
  const raw = uniqueApiTokenCookie(header, name), base = name.replace(/^__(?:Secure|Host)-/, "");
  const aliases = [base, `__Secure-${base}`, `__Host-${base}`].filter(alias => alias !== name);
  if (header!.split(";").some(pair => {
    const key = pair.trim().split("=", 1)[0]!;
    return aliases.some(alias => key === alias || key.startsWith(`${alias}.`));
  })) throw new ApiTokenIntentError();
  let decoded: string; try { decoded = decodeURIComponent(raw); } catch { throw new ApiTokenIntentError(); }
  const dot = decoded.lastIndexOf("."), identifier = decoded.slice(0, dot), signature = decoded.slice(dot + 1);
  if (!/^2fa-[A-Za-z0-9_-]{20}$/.test(identifier) || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) throw new ApiTokenIntentError();
  const supplied = Buffer.from(signature, "base64"), expected = createHmac("sha256", context.secret).update(identifier).digest();
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new ApiTokenIntentError();
  return identifier;
}
class ApiTokenFreshProofError extends Error {}
/** Enter only after ordinary live session admission. Origin/credential/session
 * failures remain outside this boundary and retain their original statuses. */
export async function withApiTokenFreshProof<T>(work: () => Promise<T>, denied?: () => void): Promise<T> {
  try { return await work(); } catch (error) {
    if (error instanceof ApiTokenIntentError || (error instanceof ApiTokenError && error.code === "API_TOKEN_REAUTH_REQUIRED")
      || (isAPIError(error) && error.body?.code === "REAUTH_REQUIRED")) {
      try { denied?.(); } catch { /* A best-effort audit cannot change refusal. */ }
      throw new ApiTokenFreshProofError();
    }
    throw error;
  }
}
export async function resolveApiTokenSessionUser(request: Request, auth: Auth) {
  requireApiTokenSessionCredentials(request, auth);
  const context = await auth.$context;
  if (("secondaryStorage" in context.options && context.options.secondaryStorage) || context.options.session?.cookieCache?.enabled) throw new ApiTokenIntentError();
  const name = context.authCookies.sessionToken.name;
  uniqueApiTokenCookie(request.headers.get("cookie"), name);
  for (const alias of sessionAuthCookieNames(auth)) if (alias !== name && request.headers.get("cookie")?.split(";").some(p => p.trim().startsWith(`${alias}=`) || p.trim().startsWith(`${alias}.`))) throw new ApiTokenIntentError();
  const found = await auth.api.getSession({ headers: request.headers, query: { disableCookieCache: true, disableRefresh: true } });
  if (!found || !Number.isFinite(new Date(found.session.expiresAt).getTime())
    || (found.user.banExpires != null && !Number.isFinite(new Date(found.user.banExpires).getTime())) || found.session.impersonatedBy || new Date(found.session.expiresAt) <= new Date() || isActiveBan({ banned: found.user.banned ?? null, banExpires: found.user.banExpires ?? null }, new Date())) throw new ApiTokenIntentError();
  return { userId: found.user.id, sessionId: found.session.id };
}
/** The per-address budget key: the shared client address (TCP peer, or the
 * first untrusted X-Forwarded-For hop behind a TRUSTED_PROXIES peer —
 * docs/design/security-client-address.md). Null only for a request that never
 * touched a socket; never X-Real-IP/CF fallback or a global "local". */
export function trustedApiTokenAddress(request: Request): string | null {
  return resolveClientAddress(request);
}
export function apiTokenHttpError(error: unknown): Response {
  let status = 503, code = "API_TOKEN_STORAGE_UNAVAILABLE", message = "API token operation could not be confirmed";
  const headers = new Headers({ "cache-control": "no-store", "referrer-policy": "no-referrer" });
  if (error instanceof ApiTokenFreshProofError) { status = 403; code = "REAUTH_REQUIRED"; message = "API token reauthentication required"; }
  else if (error instanceof ApiTokenBudgetError) { status = error.code === "API_TOKEN_RATE_LIMITED" ? 429 : 503; code = error.code; message = error.message;
    if (error.retryAfter) headers.set("retry-after", String(error.retryAfter)); }
  else if (error instanceof CredentialPolicyError) { status = error.code === "MIXED_CREDENTIALS" ? 400 : 403; code = error.code; message = error.message; }
  else if (error instanceof ApiTokenOriginError) {
    return Response.json({ error: `Open this page at ${error.appOrigin}`, code: "API_TOKEN_ORIGIN_MISMATCH", appOrigin: error.appOrigin }, { status: 403, headers });
  }
  else if (error instanceof ApiTokenIntentError || (isAPIError(error) && error.body?.code === "REAUTH_REQUIRED")) { status = 401; code = "API_TOKEN_REAUTH_REQUIRED"; message = "API token reauthentication required"; }
  else if (error instanceof ApiTokenError) { code = error.code; message = error.message;
    status = code === "API_TOKEN_NOT_FOUND" ? 404 : code === "API_TOKEN_INVALID_INPUT" ? 400 : code === "API_TOKEN_LIMIT_REACHED" ? 409 : code === "API_TOKEN_REAUTH_REQUIRED" ? 401 : 503; }
  return Response.json({ error: message, code }, { status, headers });
}
export async function apiTokenHttpOperation(work: () => Promise<Response>): Promise<Response> {
  try { return await work(); } catch (error) { return apiTokenHttpError(error); }
}

/** Elysia's root normalizer otherwise strips extra fields before validation.
 * Run this HTTP shape check in transform, before that cleaner. */
export function requireApiTokenFields(value: unknown, allowed: readonly string[]): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
}
