import { auditRequestContext } from "./audit-request-context";
import type { ApiTokenAccessPolicyService, ApiTokenRoutePolicy, BillingHandoffOperation } from '../services/api-token-access-policy.service';
import { CredentialPolicyError } from '../services/api-token-access-policy.service';
import { authorizedApiTokenContext } from './api-token-boundary';
import { requireBillingAdmin } from './billing-gate';
import { ReadInputError, requireNoReadBody, requireNoReadQuery } from './principal-read-auth';
import { readBillingCheckoutBody } from './billing-handoff-input';
import type { AuthenticateRequest, ResponseStatusSet } from './auth-macro';
import { type AuditService, type BoundAuditEvent } from '../services/audit.service';
import { AlreadySubscribedError } from '../services/stripe-checkout.service';
import { StripeConfigError } from '../services/stripe-shared.service';
import { applyDomainError } from './domain-error-response';

export function billingHandoffPolicy(operation: BillingHandoffOperation) {
  return { detail: { 'x-filestor-api-token': {
    mode: 'billing-handoff', operation, scopes: ['billing:manage'], billing: 'recovery',
  } satisfies ApiTokenRoutePolicy } };
}

function handoffContext(request: Request, policy: ApiTokenAccessPolicyService | undefined, operation: BillingHandoffOperation) {
  const context = authorizedApiTokenContext(request, policy);
  if (!context || context.billingAuthorized || context.authorizationMode !== 'billing-handoff' || context.operation !== operation) {
    throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
  }
  return context;
}

// Checkout has an existing schema/parser; undefined preserves that session
// behavior. Portal instead uses parse:'none', with no additional parse hook.
const DEFERRED_CHECKOUT_BODY = Object.freeze({});
export function deferBillingCheckoutBody({ request }: { request: Request }) {
  if (request.headers.has('authorization')) return DEFERRED_CHECKOUT_BODY;
}

export function billingHandoffInput(policy: ApiTokenAccessPolicyService | undefined, operation: BillingHandoffOperation) {
  return async (context: { request: Request; body?: unknown }) => {
    if (!context.request.headers.has('authorization')) return;
    handoffContext(context.request, policy, operation);
    requireNoReadQuery(context.request);
    if (operation === 'billing.portal.create') requireNoReadBody(context.request);
    else context.body = await readBillingCheckoutBody(context.request);
  };
}

/** Session authority stays in its existing helper. A PAT projects current
 * primary identity directly, never a synthetic Better Auth session. */
export async function requireBillingHandoff(
  request: Request, authenticate: AuthenticateRequest, set: ResponseStatusSet,
  options: { stripeEnabled: boolean; apiTokenPolicy?: ApiTokenAccessPolicyService; operation: BillingHandoffOperation; auditService: AuditService },
) {
  if (!request.headers.has('authorization')) {
    return requireBillingAdmin(authenticate, set, { stripeEnabled: options.stripeEnabled });
  }
  const context = handoffContext(request, options.apiTokenPolicy, options.operation);
  if (!options.stripeEnabled) {
    set.status = 503;
    return { ok: false as const, response: { error: 'Stripe is not configured on this server' } };
  }
  const audit = (event: BoundAuditEvent) => options.auditService.log({
    ...event, organizationId: context.organizationId, actorUserId: context.user.id,
    actorRole: context.member.role, ...auditRequestContext(request),
    metadata: { ...event.metadata, authMethod: 'api_token', apiTokenId: context.principal.tokenId },
  });
  return { ok: true as const, value: { organizationId: context.organizationId, user: context.user, audit } };
}

/** Route-local input errors only, with exact operation and same-policy
 * provenance. No raw exception logging or framework validation details. */
export function billingHandoffInputError(policy: ApiTokenAccessPolicyService | undefined, operation: BillingHandoffOperation) {
  return ({ request, error, code, set }: { request: Request; error: unknown; code: string | number; set: ResponseStatusSet }) => {
    const context = authorizedApiTokenContext(request, policy);
    if (!request.headers.has('authorization') || !context || context.billingAuthorized
      || context.authorizationMode !== 'billing-handoff' || context.operation !== operation) return;
    if (error instanceof ReadInputError || code === 'PARSE' || code === 'VALIDATION') {
      const input = error instanceof ReadInputError ? error : new ReadInputError('INVALID_BODY');
      set.status = 400;
      return { error: input.message, code: input.code };
    }
  };
}

/** Called inside each existing handler catch: checkout's catch-all and
 * Portal's typed/global paths have intentionally different legacy statuses. */
export function billingHandoffFailure(request: Request, policy: ApiTokenAccessPolicyService | undefined,
  operation: BillingHandoffOperation, error: unknown, set: ResponseStatusSet & { headers?: Record<string, string | number> }) {
  if (!request.headers.has('authorization')) return;
  handoffContext(request, policy, operation);
  if (operation === 'billing.checkout.create') {
    set.status = error instanceof AlreadySubscribedError ? 409 : 400;
    return { error: error instanceof AlreadySubscribedError
      ? 'This workspace already has an active subscription. Manage it from the billing portal.' : "Couldn't start checkout" };
  }
  if (error instanceof StripeConfigError) {
    set.status = 400;
    return { error: error.message === "This workspace doesn't have an active subscription yet"
      ? error.message : "Couldn't open billing portal" };
  }
  const known = applyDomainError(error, set);
  if (known) return known;
  set.status = 500;
  return { error: 'Internal server error' };
}
