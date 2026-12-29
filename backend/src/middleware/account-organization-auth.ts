import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { AccountOrganizationOperation, ApiTokenAccessPolicyService } from '../services/api-token-access-policy.service';
import { CredentialPolicyError } from '../services/api-token-access-policy.service';
import type { AccountOrganizationIdentity } from '../services/account-organization-ports';
import { AccountOrganizationError } from '../services/account-organization.service';
import { ApiTokenBudgetError } from '../services/api-token-rate-budget.service';
import { authorizedApiTokenContext, credentialErrorResponse } from './api-token-boundary';
import { hasSessionAuthCookie, readApiTokenCredential, sessionAuthCookieNames } from './api-token-credentials';
import { replaceResponseHeaders, TOKEN_PRIVATE_RESPONSE_HEADERS } from './private-response-headers';
import { discardRequestBody, readBoundedRequestBody } from './bounded-request-body';
import { ApiTokenSelfAdmissionError } from './api-token-self-auth';

const MAX_BODY_BYTES = 4096;
const BODY_DEADLINE_MS = 5000;
const JSON_MEDIA = /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/i;

/** F/3 own-account organization routes accept exactly one PAT
 * (docs/design/api-token-account-organizations.md §2). A browser session keeps
 * the Better Auth endpoints, so a cookie here is an excluded credential class
 * (403), never a fallback actor; with nothing ambient there is no CSRF surface.
 *
 * Credential-class admission runs in this group's transform hook, after the
 * boundary's global PAT resolution and before any handler. The routes disable
 * body parsing and declare no schemas, so a session or anonymous caller never
 * sees a parse or validation result. Every reply of the group is `no-store`
 * with exactly one `no-referrer`, applied by the scoped `mapResponse`/`onError`
 * hooks (private-response-headers.ts). */
export function createAccountOrganizationAuth(auth: Auth, policy?: ApiTokenAccessPolicyService) {
  const admit = (request: Request) => {
    const names = sessionAuthCookieNames(auth);
    if (readApiTokenCredential(request.headers, names) === null) {
      if (hasSessionAuthCookie(request.headers.get('cookie'), names)) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      throw new ApiTokenSelfAdmissionError();
    }
    const context = authorizedApiTokenContext(request, policy);
    if (!context || context.billingAuthorized || !('authorizationMode' in context) || context.authorizationMode !== 'account-organizations') {
      throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
    }
    return context;
  };
  return new Elysia({ name: 'filestor-account-organization-auth' })
    .mapResponse({ as: 'scoped' }, ({ set }) => { replaceResponseHeaders(set.headers, TOKEN_PRIVATE_RESPONSE_HEADERS); })
    .onTransform({ as: 'scoped' }, ({ request }) => { admit(request); })
    .derive({ as: 'scoped' }, ({ request }) => ({
      organizationIdentity: (operation: AccountOrganizationOperation): AccountOrganizationIdentity => {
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
      if (error instanceof ApiTokenBudgetError) {
        set.status = error.code === 'API_TOKEN_RATE_LIMITED' ? 429 : 503;
        if (error.code === 'API_TOKEN_RATE_LIMITED') set.headers['retry-after'] = String(Math.max(1, Math.min(300, Math.ceil(error.retryAfter ?? 300))));
        return { error: error.message, code: error.code };
      }
      if (error instanceof AccountOrganizationError) {
        set.status = { INVALID_API_TOKEN: 401, INVALID_QUERY: 400, INVALID_BODY: 400, ORGANIZATION_CREATE_FORBIDDEN: 403,
          ORGANIZATION_SLUG_TAKEN: 409, MEMBERSHIP_NOT_FOUND: 404, ORGANIZATION_LAST_OWNER: 409, ACCOUNT_ORGANIZATIONS_UNAVAILABLE: 503 }[error.code];
        return { error: error.message, code: error.code };
      }
      set.status = 500;
      return { error: 'Internal server error' };
    });
}

/** No route of the group takes a query parameter. */
export function requireNoAccountOrganizationQuery(request: Request): void {
  if (new URL(request.url).searchParams.size !== 0) {
    discardRequestBody(request.body);
    throw new AccountOrganizationError('INVALID_QUERY');
  }
}

/** The list takes no content. Synchronous: never acquires a reader, reads a
 * chunk or waits on the producer (F/1 R2 rule). */
export function requireNoAccountOrganizationBody(request: Request): void {
  const length = request.headers.get('content-length');
  if ((length !== null && !/^0+$/.test(length)) || request.body !== null) throw new AccountOrganizationError('INVALID_BODY');
}

/** A JSON object body decoded by the shared bounded reader (4096 bytes, 5 s
 * monotonic deadline, cancelled and released on refusal), fatal UTF-8 and
 * JSON, or null when anything about it is not that. A non-JSON media type or
 * a non-identity encoding is refused before any byte is read. Shared by the
 * F/3 and F/2 token-native organization routes. */
export async function readBoundedJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const media = request.headers.get('content-type');
  const encoding = request.headers.get('content-encoding');
  if (!media || !JSON_MEDIA.test(media) || (encoding !== null && encoding.toLowerCase() !== 'identity')) {
    discardRequestBody(request.body);
    return null;
  }
  const bytes = await readBoundedRequestBody(request, { maxBytes: MAX_BODY_BYTES, deadlineMs: BODY_DEADLINE_MS });
  if (!bytes) return null;
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)); }
  catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Exactly the named string properties. Grammar checks stay in the service. */
export async function readAccountOrganizationBody<K extends string>(request: Request, keys: readonly K[]): Promise<Record<K, string>> {
  const object = await readBoundedJsonObject(request);
  if (!object) throw new AccountOrganizationError('INVALID_BODY');
  const present = Object.keys(object);
  if (present.length !== keys.length || keys.some(key => !Object.hasOwn(object, key) || typeof object[key] !== 'string')) {
    throw new AccountOrganizationError('INVALID_BODY');
  }
  const result = Object.create(null) as Record<K, string>;
  for (const key of keys) result[key] = object[key] as string;
  return result;
}
