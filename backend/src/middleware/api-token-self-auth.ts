import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { ApiTokenAccessPolicyService, TokenManagementOperation } from '../services/api-token-access-policy.service';
import { CredentialPolicyError } from '../services/api-token-access-policy.service';
import type { ApiTokenSelfIdentity } from '../services/api-token-self-ports';
import { ApiTokenSelfError } from '../services/api-token-self.service';
import { authorizedApiTokenContext, credentialErrorResponse } from './api-token-boundary';
import { hasSessionAuthCookie, readApiTokenCredential, sessionAuthCookieNames } from './api-token-credentials';
import { replaceResponseHeaders, TOKEN_PRIVATE_RESPONSE_HEADERS } from './private-response-headers';
import { discardRequestBody, readBoundedRequestBody } from './bounded-request-body';

/** No PAT and no session material: a bearer credential is required. */
export class ApiTokenSelfAdmissionError extends Error {
  readonly code = 'UNAUTHORIZED';
  constructor() { super('API token required'); }
}

/** Opaque marker for an unreadable request body; never carries its content. */
export const UNREADABLE_TOKEN_INPUT: unique symbol = Symbol('unreadable-token-input');
const MAX_INPUT_BYTES = 4096;
/** Whole-body monotonic read deadline for the tiny rename body. */
const INPUT_DEADLINE_MS = 5000;

/** J/3 token-native lifecycle routes accept exactly one PAT. A browser session
 * uses the D/5 session-owned routes instead, so a cookie here is an excluded
 * credential class (403), never a fallback actor; there is also no CSRF
 * surface, because nothing ambient authenticates.
 *
 * Credential-class admission runs in this group's transform hook, which
 * follows the boundary's global PAT resolution and precedes every route
 * transform, schema validation and handler. The routes also disable body
 * parsing and declare no schemas: every input check happens in the handler
 * after the PAT identity exists, so a session or anonymous caller never sees
 * a parse or validation result, and a PAT caller's mutation input errors
 * reach the audited service path.
 *
 * Every reply of this group, including boundary refusals of its routes, is
 * `no-store` with exactly one `no-referrer`. Those headers are applied by the
 * scoped `mapResponse`/`onError` hooks, never `onRequest`, which Elysia runs
 * for every backend request (private-response-headers.ts). */
export function createApiTokenSelfAuth(auth: Auth, policy?: ApiTokenAccessPolicyService) {
  const admit = (request: Request) => {
    const names = sessionAuthCookieNames(auth);
    if (readApiTokenCredential(request.headers, names) === null) {
      if (hasSessionAuthCookie(request.headers.get('cookie'), names)) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      throw new ApiTokenSelfAdmissionError();
    }
    const context = authorizedApiTokenContext(request, policy);
    if (!context || context.billingAuthorized || !('authorizationMode' in context) || context.authorizationMode !== 'token-management') {
      throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
    }
    return context;
  };
  return new Elysia({ name: 'filestor-api-token-self-auth' })
    .mapResponse({ as: 'scoped' }, ({ set }) => { replaceResponseHeaders(set.headers, TOKEN_PRIVATE_RESPONSE_HEADERS); })
    .onTransform({ as: 'scoped' }, ({ request }) => { admit(request); })
    .derive({ as: 'scoped' }, ({ request }) => ({
      tokenIdentity: (operation: TokenManagementOperation): ApiTokenSelfIdentity => {
        const context = admit(request);
        if (!('operation' in context) || context.operation !== operation) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
        return Object.freeze({ userId: context.user.id, organizationId: context.organizationId, memberId: context.member.id,
          tokenId: context.principal.tokenId, expiresAt: context.principal.expiresAt });
      },
    }))
    .onError({ as: 'scoped' }, ({ error, set }) => {
      replaceResponseHeaders(set.headers, TOKEN_PRIVATE_RESPONSE_HEADERS);
      const credential = credentialErrorResponse(error, set);
      if (credential) return credential;
      if (error instanceof ApiTokenSelfAdmissionError) {
        set.status = 401; set.headers['www-authenticate'] = 'Bearer';
        return { error: error.message, code: error.code };
      }
      if (error instanceof ApiTokenSelfError) {
        set.status = { INVALID_API_TOKEN: 401, API_TOKEN_INVALID_INPUT: 400, API_TOKEN_NOT_FOUND: 404, API_TOKEN_STORAGE_UNAVAILABLE: 503 }[error.code];
        return { error: error.message, code: error.code };
      }
      set.status = 500;
      return { error: 'Internal server error' };
    });
}

/** Any query parameter or request content. Never reads or retains the body. */
export function hasTokenRequestInput(request: Request): boolean {
  const length = request.headers.get('content-length');
  return new URL(request.url).searchParams.size !== 0 || (length !== null && !/^0+$/.test(length)) || request.body !== null;
}

/** Bounded JSON decode for a PAT-admitted mutation. Anything unreadable becomes
 * the opaque marker, which the service refuses as an audited invalid input.
 *
 * The body is never buffered whole: a declared Content-Length over the bound
 * is refused before reading, and otherwise (including chunked bodies without
 * a length) `readBoundedRequestBody` reads the stream chunk by chunk, counting
 * bytes, and cancels it as soon as the count exceeds the bound or the
 * monotonic read deadline passes. A slow trickle, a stalled producer or a
 * stream of zero-byte chunks therefore cannot hold the handler open, and the
 * source stops being pulled. Bytes are decoded as fatal UTF-8 before JSON
 * parsing. */
export async function readTokenJsonInput(request: Request,
  limits: { maxBytes?: number; deadlineMs?: number; now?: () => number } = {}): Promise<unknown> {
  const maxBytes = limits.maxBytes ?? MAX_INPUT_BYTES, deadlineMs = limits.deadlineMs ?? INPUT_DEADLINE_MS;
  if (new URL(request.url).searchParams.size !== 0
    || !/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) {
    discardRequestBody(request.body);
    return UNREADABLE_TOKEN_INPUT;
  }
  const bytes = await readBoundedRequestBody(request, { maxBytes, deadlineMs, ...(limits.now ? { now: limits.now } : {}) });
  if (!bytes) return UNREADABLE_TOKEN_INPUT;
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown; }
  catch { return UNREADABLE_TOKEN_INPUT; }
}

/** Exactly the optional `limit` (1–100, canonical decimal) and `cursor`
 * (≤ 1024), each at most once; anything else is invalid input. */
export function readTokenListQuery(request: Request): { limit?: number; cursor?: string } {
  const params = new URL(request.url).searchParams;
  const keys = [...params.keys()];
  if (keys.some(key => key !== 'limit' && key !== 'cursor') || new Set(keys).size !== keys.length) throw new ApiTokenSelfError('API_TOKEN_INVALID_INPUT');
  const limit = params.get('limit'), cursor = params.get('cursor');
  if (limit !== null && !/^[1-9]\d{0,2}$/.test(limit)) throw new ApiTokenSelfError('API_TOKEN_INVALID_INPUT');
  if (cursor !== null && (!cursor || cursor.length > 1024)) throw new ApiTokenSelfError('API_TOKEN_INVALID_INPUT');
  return { ...(limit !== null ? { limit: Number(limit) } : {}), ...(cursor !== null ? { cursor } : {}) };
}
