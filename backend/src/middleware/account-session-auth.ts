import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { AccountSessionOperation, ApiTokenAccessPolicyService } from '../services/api-token-access-policy.service';
import { CredentialPolicyError } from '../services/api-token-access-policy.service';
import type { AccountSessionIdentity } from '../services/account-session-ports';
import { AccountSessionError } from '../services/account-session.service';
import { authorizedApiTokenContext, credentialErrorResponse } from './api-token-boundary';
import { hasSessionAuthCookie, readApiTokenCredential, sessionAuthCookieNames } from './api-token-credentials';
import { ApiTokenSelfAdmissionError } from './api-token-self-auth';
import { replaceResponseHeaders, TOKEN_PRIVATE_RESPONSE_HEADERS } from './private-response-headers';

/** J/2 own browser-session routes accept exactly one PAT
 * (docs/design/api-token-own-sessions.md §1). A browser keeps Better Auth's
 * cookie-bound list/revoke endpoints, so a session cookie here is an excluded
 * credential class (403), never a fallback actor, and nothing ambient
 * authenticates a mutation.
 *
 * Credential-class admission runs in this group's transform hook, after the
 * boundary's global PAT resolution and before every handler. The routes
 * disable body parsing and declare no schemas, so a session or anonymous
 * caller never sees a parse or validation result.
 *
 * Every reply of this group, including boundary refusals of its routes, is
 * `no-store` with exactly one `no-referrer`, applied by the scoped
 * `mapResponse`/`onError` hooks, never `onRequest` (MED-588). */
export function createAccountSessionAuth(auth: Auth, policy?: ApiTokenAccessPolicyService) {
  const admit = (request: Request) => {
    const names = sessionAuthCookieNames(auth);
    if (readApiTokenCredential(request.headers, names) === null) {
      if (hasSessionAuthCookie(request.headers.get('cookie'), names)) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      throw new ApiTokenSelfAdmissionError();
    }
    const context = authorizedApiTokenContext(request, policy);
    if (!context || context.billingAuthorized || !('authorizationMode' in context) || context.authorizationMode !== 'account-session') {
      throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
    }
    return context;
  };
  return new Elysia({ name: 'filestor-account-session-auth' })
    .mapResponse({ as: 'scoped' }, ({ set }) => { replaceResponseHeaders(set.headers, TOKEN_PRIVATE_RESPONSE_HEADERS); })
    .onTransform({ as: 'scoped' }, ({ request }) => { admit(request); })
    .derive({ as: 'scoped' }, ({ request }) => ({
      sessionIdentity: (operation: AccountSessionOperation): AccountSessionIdentity => {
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
      if (error instanceof AccountSessionError) {
        set.status = { INVALID_API_TOKEN: 401, ACCOUNT_SESSION_INVALID_INPUT: 400, ACCOUNT_SESSION_NOT_FOUND: 404, ACCOUNT_SESSION_UNAVAILABLE: 503 }[error.code];
        return { error: error.message, code: error.code };
      }
      set.status = 500;
      return { error: 'Internal server error' };
    });
}

/** Revoke-all's only input: an optional `except` session ID, at most once,
 * 1–128 characters. `undefined` when absent; `null` for anything else (any
 * other key, a repeat, an empty or overlong value), which the service
 * refuses as an audited invalid input. Never echoes the value. */
export function readRevokeAllQuery(request: Request): string | null | undefined {
  const params = new URL(request.url).searchParams;
  const keys = [...params.keys()];
  if (keys.length === 0) return undefined;
  if (keys.length !== 1 || keys[0] !== 'except') return null;
  const value = params.get('except')!;
  return value.length >= 1 && value.length <= 128 ? value : null;
}

/** Any request content (a body or a nonzero declared length). Never reads it. */
export function hasSessionRequestContent(request: Request): boolean {
  const length = request.headers.get('content-length');
  return (length !== null && !/^0+$/.test(length)) || request.body !== null;
}
