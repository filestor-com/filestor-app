import { Elysia } from 'elysia';
import { isAPIError } from 'better-auth/api';
import { ensureDevAuthContext, isAuthEnabled, type Auth } from '../auth';
import type { ApiTokenAccessPolicyService } from '../services/api-token-access-policy.service';
import { CredentialPolicyError } from '../services/api-token-access-policy.service';
import { ApiTokenAuthenticationError } from '../services/api-token-principal.service';
import type { PrincipalReadIdentity } from '../services/principal-read-ports';
import { PrincipalReadError } from '../services/principal-read.service';
import { OrganizationReadError } from '../services/organization-read.service';
import { AccountReadError } from '../services/account-read.service';
import { authorizedApiTokenContext, credentialErrorResponse } from './api-token-boundary';
import { readApiTokenCredential, sessionAuthCookieNames } from './api-token-credentials';
import { NO_STORE_RESPONSE_HEADERS, replaceResponseHeaders } from './private-response-headers';

export class ReadInputError extends Error {
  constructor(readonly code: 'INVALID_QUERY' | 'INVALID_BODY') {
    super(code === 'INVALID_QUERY' ? 'Invalid query' : 'Invalid body');
  }
}
export class ReadAdmissionError extends Error {
  readonly code = 'UNAUTHORIZED';
  constructor() { super('Unauthorized'); }
}

/** Session admission uses the supported direct-body API with the real request
 * headers. Library-owned renewal/expired cleanup is preserved, but its session
 * object and maintenance headers never leave this HTTP boundary. PATs cannot
 * enter this branch, including missing-scope and invalid-token failures.
 * `modes` names the boundary-authorized read contexts a route group consumes:
 * an account-read context never satisfies a principal/organization read and
 * vice versa (exact route/operation binding already prevents that upstream).
 * Every reply of the mounting group is `no-store`, applied by the scoped
 * `mapResponse`/`onError` hooks, never the app-global `onRequest`
 * (private-response-headers.ts). */
export type ReadAuthorizationMode = 'principal-metadata' | 'organization-read' | 'account-read';
export function createPrincipalReadAuth(auth: Auth, policy?: ApiTokenAccessPolicyService,
  modes: readonly ReadAuthorizationMode[] = ['principal-metadata', 'organization-read']) {
  const authEnabled = isAuthEnabled();
  return new Elysia({ name: 'filestor-principal-read-auth', seed: modes.join(',') })
    .mapResponse({ as: 'scoped' }, ({ set }) => { replaceResponseHeaders(set.headers, NO_STORE_RESPONSE_HEADERS); })
    .derive({ as: 'scoped' }, ({ request }) => ({
      readIdentity: async (): Promise<PrincipalReadIdentity> => {
        const raw = readApiTokenCredential(request.headers, sessionAuthCookieNames(auth));
        if (raw !== null) {
          const context = authorizedApiTokenContext(request, policy);
          if (!context || context.billingAuthorized
            || !(modes as readonly string[]).includes(context.authorizationMode)) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
          return Object.freeze({ kind: 'apiToken' as const, userId: context.user.id,
            organizationId: context.organizationId, memberId: context.member.id,
            tokenId: context.principal.tokenId, scopes: context.principal.scopes,
            expiresAt: context.principal.expiresAt });
        }
        let result;
        try {
          result = authEnabled ? await auth.api.getSession({ headers: request.headers }) : await ensureDevAuthContext();
        } catch (error) {
          // A concurrently vanished renewal is an authentication failure in
          // the supported library, distinct from a persistence outage.
          if (isAPIError(error) && error.statusCode === 401) throw new ReadAdmissionError();
          throw new ApiTokenAuthenticationError('AUTH_CHECK_UNAVAILABLE');
        }
        if (!result) throw new ReadAdmissionError();
        return Object.freeze({ kind: 'session' as const, userId: result.user.id,
          selectedOrganizationId: result.session.activeOrganizationId ?? null });
      },
    }))
    .onError({ as: 'scoped' }, ({ error, code, set }) => {
      replaceResponseHeaders(set.headers, NO_STORE_RESPONSE_HEADERS);
      const credential = credentialErrorResponse(error, set);
      if (credential) return credential;
      if (error instanceof ReadInputError || code === 'PARSE' || code === 'VALIDATION') {
        set.status = 400;
        const input = error instanceof ReadInputError ? error : new ReadInputError('INVALID_BODY');
        return { error: input.message, code: input.code };
      }
      if (error instanceof ReadAdmissionError) { set.status = 401; return { error: error.message, code: error.code }; }
      if (error instanceof AccountReadError) {
        set.status = error.code === 'ACCOUNT_READ_UNAVAILABLE' ? 503 : 401;
        return { error: error.message, code: error.code };
      }
      if (error instanceof PrincipalReadError || error instanceof OrganizationReadError) {
        set.status = error.code === 'NO_ACTIVE_ORGANIZATION' ? 403 : error.code === 'MEMBER_NOT_FOUND' ? 404
          : error.code === 'UNAUTHORIZED' || error.code === 'INVALID_API_TOKEN' ? 401 : 503;
        return { error: error.message, code: error.code };
      }
      set.status = 500;
      return { error: 'Internal server error' };
    });
}

/** These routes have no selector compatibility aliases. Inspect the actual
 * search params before any domain read rather than rely on schema stripping. */
export function requireNoReadQuery(request: Request) {
  if (new URL(request.url).searchParams.size !== 0) throw new ReadInputError('INVALID_QUERY');
}

/** GET reads have no request-content contract. Run only after credential
 * admission, so malformed bodies never alter authentication priority. Do not
 * install a global parser or parse/retain payloads: legacy Requests stay intact.
 * A bodyless content-type or zero content-length is fine. Reject every non-null
 * stream, including an empty one, without acquiring a reader or invoking its
 * producer/cancellation callbacks. The request runtime owns stream cleanup;
 * input refusal must not wait for first bytes, EOF or producer cancellation. */
export function requireNoReadBody(request: Request): void {
  const length = request.headers.get('content-length');
  if ((length !== null && !/^0+$/.test(length)) || request.body !== null) {
    throw new ReadInputError('INVALID_BODY');
  }
}

/** Canonical bounded permission body; policy evaluation stays in the service.
 * Unknown non-dangerous resource/action names deliberately produce false. */
export function readPermissionBody(body: unknown): Record<string, string[]> {
  const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!object(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'permissions') || !object(body.permissions)) throw new ReadInputError('INVALID_BODY');
  const entries = Object.entries(body.permissions);
  if (entries.length > 8) throw new ReadInputError('INVALID_BODY');
  const permissions: Record<string, string[]> = Object.create(null);
  for (const [resource, actions] of entries) {
    if (!resource || resource.length > 64 || ['__proto__', 'constructor', 'prototype'].includes(resource)
      || !Array.isArray(actions) || actions.length > 3
      || actions.some(action => typeof action !== 'string' || !action || action.length > 64 || ['__proto__', 'constructor', 'prototype'].includes(action))) throw new ReadInputError('INVALID_BODY');
    permissions[resource] = [...actions];
  }
  return permissions;
}
