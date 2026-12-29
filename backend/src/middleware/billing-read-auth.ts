import { Elysia } from 'elysia';
import type { ApiTokenAccessPolicyService, ApiTokenRoutePolicy, BillingReadOperation } from '../services/api-token-access-policy.service';
import { ApiTokenAuthenticationError } from '../services/api-token-principal.service';
import { RequestBillingError } from '../services/request-billing.service';
import { mapDomainError } from './domain-error-response';
import { AuthError } from './auth-macro';
import { CredentialPolicyError } from '../services/api-token-access-policy.service';
import { authorizedApiTokenContext, credentialErrorResponse } from './api-token-boundary';
import type { AuthenticateRequest, ResponseStatusSet } from './auth-macro';
import { requireBillingAdmin } from './billing-gate';
import { ReadInputError, requireNoReadBody, requireNoReadQuery } from './principal-read-auth';

export function billingReadPolicy(operation: BillingReadOperation) {
  return { detail: { 'x-filestor-api-token': {
    mode: 'billing-read', operation, scopes: ['billing:read'], billing: 'recovery',
  } satisfies ApiTokenRoutePolicy } };
}

type BillingReadResolution =
  | { ok: true; value: { readonly organizationId: string } }
  | { ok: false; response: { enabled: false } | { error: string; code?: string } };

/** Only project boundary-produced recovery authority from the same policy
 * instance. Session behavior remains the existing billing helper; the PAT
 * input/error contract applies after primary/scope/role admission only. */
export async function requireBillingRead(
  request: Request,
  authenticate: AuthenticateRequest,
  set: ResponseStatusSet & { headers: Record<string, unknown> },
  options: { stripeEnabled: boolean; apiTokenPolicy?: ApiTokenAccessPolicyService },
): Promise<BillingReadResolution> {
  if (!request.headers.has('authorization')) {
    return requireBillingAdmin(authenticate, set, {
      stripeEnabled: options.stripeEnabled,
      disabledBehavior: 'enabled-false',
      permissionMessage: 'Only owners or admins can read billing details',
    });
  }
  set.headers['cache-control'] = 'no-store';
  try {
    const context = authorizedApiTokenContext(request, options.apiTokenPolicy);
    if (!context || context.billingAuthorized || context.authorizationMode !== 'billing-read') {
      throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
    }
    requireNoReadQuery(request);
    requireNoReadBody(request);
    if (!options.stripeEnabled) return { ok: false, response: { enabled: false } };
    return { ok: true, value: { organizationId: context.organizationId } };
  } catch (error) {
    if (error instanceof ReadInputError) {
      set.status = 400;
      return { ok: false, response: { error: error.message, code: error.code } };
    }
    const response = credentialErrorResponse(error, set);
    if (response) return { ok: false, response };
    throw error;
  }
}

const FRAMEWORK_ERROR_CODES = new Set(['VALIDATION', 'PARSE', 'NOT_FOUND',
  'INTERNAL_SERVER_ERROR', 'INVALID_COOKIE_SIGNATURE', 'INVALID_FILE_TYPE']);

/** New PAT responses are bounded even where legacy billing handlers let an
 * unexpected repository failure reach the framework. Same-policy recovery
 * provenance confines this mask to the two admitted PAT GETs; sessions and
 * all known credential/domain/framework mappings retain their old behavior. */
export function createBillingReadErrorMask(policy?: ApiTokenAccessPolicyService) {
  return new Elysia().onError({ as: 'scoped' }, ({ request, error, code, set }) => {
    const context = authorizedApiTokenContext(request, policy);
    if (!request.headers.has('authorization') || !context || context.billingAuthorized
      || context.authorizationMode !== 'billing-read') return;
    if (typeof code === 'number' || FRAMEWORK_ERROR_CODES.has(code) || error instanceof CredentialPolicyError
      || error instanceof ApiTokenAuthenticationError || error instanceof RequestBillingError
      || error instanceof AuthError || error instanceof ReadInputError || mapDomainError(error)) return;
    set.status = 500;
    set.headers['cache-control'] = 'no-store';
    return { error: 'Internal server error' };
  });
}
