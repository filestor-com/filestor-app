import { auditRequestContext } from "./audit-request-context";
import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { ApiTokenAccessPolicyService, OrganizationMutationOperation } from '../services/api-token-access-policy.service';
import { CredentialPolicyError } from '../services/api-token-access-policy.service';
import type { OrganizationMutationIdentity, OrganizationSettingsChange } from '../services/organization-mutation-ports';
import { OrganizationMutationError } from '../services/organization-mutation.service';
import { OrganizationInvitationError, organizationInvitationCreateRequest } from '../services/organization-invitation.service';
import type { OrganizationInvitationCreateRequest } from '../services/organization-invitation-ports';
import { ApiTokenBudgetError } from '../services/api-token-rate-budget.service';
import { type AuditService } from '../services/audit.service';
import type { AuditEmit } from '../services/request-context';
import { authorizedApiTokenContext, credentialErrorResponse } from './api-token-boundary';
import { hasSessionAuthCookie, readApiTokenCredential, sessionAuthCookieNames } from './api-token-credentials';
import { replaceResponseHeaders, TOKEN_PRIVATE_RESPONSE_HEADERS } from './private-response-headers';
import { discardRequestBody } from './bounded-request-body';
import { ApiTokenSelfAdmissionError } from './api-token-self-auth';
import { readBoundedJsonObject } from './account-organization-auth';
import { actionProofErrorResponse } from './api-token-action-proof-http';
import { tokenAuditMetadata } from './auth-macro';

/** F/2 PAT-only bound-organization routes
 * (docs/design/api-token-organization-mutations.md §2.1): F/3's admission
 * rules. A browser session keeps the Better Auth endpoints, so a cookie here
 * is an excluded credential class (403), never a fallback actor. Admission
 * runs in the group's transform hook, before any input handling; the routes
 * disable body parsing and declare no schemas. Every reply of the group is
 * `no-store` with exactly one `no-referrer`. Only a `source-delegated`
 * organization-mutation context (never billing-authorized) is accepted, and
 * only for the one operation the handler names. */
export function createOrganizationMutationAuth(auth: Auth, policy?: ApiTokenAccessPolicyService, auditService?: AuditService) {
  /** `pre-gate` is the admission transform and a route's own pre-gate
   *  refusals; `handler` additionally requires a redeemed proof for a
   *  proof-required operation (F/2b deletion), failing closed. */
  const admit = (request: Request, phase: 'pre-gate' | 'handler' = 'pre-gate') => {
    const names = sessionAuthCookieNames(auth);
    if (readApiTokenCredential(request.headers, names) === null) {
      if (hasSessionAuthCookie(request.headers.get('cookie'), names)) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      throw new ApiTokenSelfAdmissionError();
    }
    const context = authorizedApiTokenContext(request, policy);
    if (!context || context.billingAuthorized || !('authorizationMode' in context) || context.authorizationMode !== 'organization-mutation') {
      throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
    }
    if (phase === 'handler' && 'proofRequired' in context && context.proofRequired === true && context.actionProof !== true) {
      throw new CredentialPolicyError('ACTION_REAUTH_REQUIRED');
    }
    return context;
  };
  return new Elysia({ name: 'filestor-organization-mutation-auth' })
    .mapResponse({ as: 'scoped' }, ({ set }) => { replaceResponseHeaders(set.headers, TOKEN_PRIVATE_RESPONSE_HEADERS); })
    .onTransform({ as: 'scoped' }, ({ request }) => { admit(request); })
    .derive({ as: 'scoped' }, ({ request }) => ({
      organizationMutation: (operation: OrganizationMutationOperation, phase: 'pre-gate' | 'handler' = 'handler'): {
        identity: OrganizationMutationIdentity; audit: AuditEmit; actionProof: boolean } => {
        const context = admit(request, phase);
        if (!('operation' in context) || context.operation !== operation) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
        const identity = Object.freeze({ userId: context.user.id, organizationId: context.organizationId, memberId: context.member.id,
          tokenId: context.principal.tokenId, expiresAt: context.principal.expiresAt });
        // True only after the J/4 gate redeemed an approval for this request.
        const actionProof = 'actionProof' in context && context.actionProof === true;
        // The bound organization's log, with the non-overridable C/1 token
        // facts, exactly as `authenticate().audit` records a PAT request.
        const audit: AuditEmit = event => {
          if (!auditService) return Promise.reject(new Error('Audit service is not registered for this route group'));
          return auditService.log({
            ...event, organizationId: identity.organizationId, actorUserId: identity.userId, actorRole: context.member.role,
            ...auditRequestContext(request), metadata: tokenAuditMetadata(event.metadata, identity.tokenId, actionProof),
          });
        };
        return { identity, audit, actionProof };
      },
    }))
    .onError({ as: 'scoped' }, ({ error, set }) => {
      // J/4 gate continuations (403 ACTION_REAUTH_REQUIRED with its
      // reference) and proof outcomes such as 409 ACTION_PROOF_IMPACT_CHANGED.
      const proof = actionProofErrorResponse(error, set as never);
      replaceResponseHeaders(set.headers, TOKEN_PRIVATE_RESPONSE_HEADERS);
      if (proof) return proof;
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
      if (error instanceof OrganizationMutationError) {
        set.status = { INVALID_API_TOKEN: 401, INVALID_QUERY: 400, INVALID_BODY: 400, FORBIDDEN: 403, ACTION_REAUTH_REQUIRED: 403,
          ORGANIZATION_SLUG_TAKEN: 409, ORGANIZATION_NOT_EMPTY: 409, ORGANIZATION_BILLING_UNVERIFIED: 409, ORGANIZATION_MUTATION_UNAVAILABLE: 503 }[error.code];
        return { error: error.message, code: error.code };
      }
      if (error instanceof OrganizationInvitationError) {
        set.status = { INVALID_API_TOKEN: 401, INVALID_QUERY: 400, INVALID_BODY: 400, FORBIDDEN: 403, INVITATIONS_NOT_ON_PLAN: 403,
          SEAT_LIMIT_REACHED: 403, ACTION_REAUTH_REQUIRED: 403, INVITATION_NOT_FOUND: 404, ALREADY_MEMBER: 409, ALREADY_INVITED: 409,
          INVITATION_NOT_PENDING: 409, ORGANIZATION_INVITATIONS_UNAVAILABLE: 503 }[error.code];
        return { error: error.message, code: error.code };
      }
      set.status = 500;
      return { error: 'Internal server error' };
    });
}

/** No route of the group takes a query parameter. */
export function requireNoOrganizationMutationQuery(request: Request): void {
  if (new URL(request.url).searchParams.size !== 0) {
    discardRequestBody(request.body);
    throw new OrganizationMutationError('INVALID_QUERY');
  }
}

/** The deletion takes no content. Synchronous: never acquires a reader. */
export function requireNoOrganizationMutationBody(request: Request): void {
  const length = request.headers.get('content-length');
  if ((length !== null && !/^0+$/.test(length)) || request.body !== null) throw new OrganizationMutationError('INVALID_BODY');
}

/** The closed update body: a JSON object whose members are only `name` and/or
 *  `slug`, at least one, each a string. Grammar checks stay in the service. */
export async function readOrganizationSettingsBody(request: Request): Promise<OrganizationSettingsChange> {
  const object = await readBoundedJsonObject(request);
  if (!object) throw new OrganizationMutationError('INVALID_BODY');
  const keys = Object.keys(object);
  if (keys.length === 0 || keys.some(key => (key !== 'name' && key !== 'slug') || typeof object[key] !== 'string')) {
    throw new OrganizationMutationError('INVALID_BODY');
  }
  return Object.freeze({
    ...(Object.hasOwn(object, 'name') ? { name: object.name as string } : {}),
    ...(Object.hasOwn(object, 'slug') ? { slug: object.slug as string } : {}),
  });
}

/** G/1 §4.1: the closed create body, exactly `email` and `role`, both strings,
 *  validated and normalized (lowercased address, one Filestor role). */
export async function readOrganizationInvitationCreateBody(request: Request): Promise<OrganizationInvitationCreateRequest> {
  const object = await readBoundedJsonObject(request);
  if (!object) throw new OrganizationInvitationError('INVALID_BODY');
  const keys = Object.keys(object);
  if (keys.length !== 2 || !Object.hasOwn(object, 'email') || !Object.hasOwn(object, 'role')
    || typeof object.email !== 'string' || typeof object.role !== 'string') throw new OrganizationInvitationError('INVALID_BODY');
  const validated = organizationInvitationCreateRequest({ email: object.email, role: object.role });
  if (!validated) throw new OrganizationInvitationError('INVALID_BODY');
  return validated;
}
