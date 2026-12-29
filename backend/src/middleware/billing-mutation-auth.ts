import { auditRequestContext } from "./audit-request-context";
import type { ApiTokenAccessPolicyService, ApiTokenRoutePolicy, BillingMutationOperation } from '../services/api-token-access-policy.service';
import { CredentialPolicyError } from '../services/api-token-access-policy.service';
import { authorizedApiTokenContext } from './api-token-boundary';
import { requireBillingAdmin } from './billing-gate';
import { ReadInputError, requireNoReadBody, requireNoReadQuery } from './principal-read-auth';
import { readBillingCheckoutBody } from './billing-handoff-input';
import type { AuthenticateRequest, ResponseStatusSet } from './auth-macro';
import { type AuditService, type BoundAuditEvent } from '../services/audit.service';
import { BillingCancelFailure, type BillingMutationContext } from '../services/billing-mutation.service';
import { billingMutationDiagnostic } from '../services/billing-mutation-diagnostics';
import { NoSubscriptionToReactivateError, StripeScheduleLookupError, TeamMembersBlockDowngradeError } from '../services/stripe-subscription.service';

export function billingMutationPolicy(operation: BillingMutationOperation) {
  return { detail: { 'x-filestor-api-token': {
    mode: 'billing-mutation', operation, scopes: ['billing:manage'], billing: 'recovery',
  } satisfies ApiTokenRoutePolicy } };
}
function mutationContext(request: Request, policy: ApiTokenAccessPolicyService | undefined, operation: BillingMutationOperation) {
  const context = authorizedApiTokenContext(request, policy);
  if (!context || context.billingAuthorized || context.authorizationMode !== 'billing-mutation' || context.operation !== operation) {
    throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
  }
  return context;
}
const DEFERRED_PLAN_BODY = Object.freeze({});
export function deferBillingMutationBody({ request }: { request: Request }) {
  if (request.headers.has('authorization')) return DEFERRED_PLAN_BODY;
}
export function billingMutationInput(policy: ApiTokenAccessPolicyService | undefined, operation: BillingMutationOperation) {
  return async (context: { request: Request; body?: unknown }) => {
    if (!context.request.headers.has('authorization')) return;
    mutationContext(context.request, policy, operation);
    requireNoReadQuery(context.request);
    if (operation === 'billing.subscription.plan.change') context.body = await readBillingCheckoutBody(context.request);
    else requireNoReadBody(context.request);
  };
}
export async function requireBillingMutation(request: Request, authenticate: AuthenticateRequest, set: ResponseStatusSet,
  options: { stripeEnabled: boolean; apiTokenPolicy?: ApiTokenAccessPolicyService; operation: BillingMutationOperation; auditService: AuditService }) {
  if (!request.headers.has('authorization')) {
    const result = await requireBillingAdmin(authenticate, set, { stripeEnabled: options.stripeEnabled });
    return result.ok ? { ok: true as const, value: { ...result.value, authMethod: 'session' as const } } : result;
  }
  const context = mutationContext(request, options.apiTokenPolicy, options.operation);
  if (!options.stripeEnabled) {
    set.status = 503;
    return { ok: false as const, response: { error: 'Stripe is not configured on this server' } };
  }
  // Observe settlement, including a synchronous sink throw. The inherited
  // audit pruner/background logger is outside this bounded diagnostic claim.
  const audit = async (event: BoundAuditEvent): Promise<void> => {
    try {
      await options.auditService.log({ ...event, organizationId: context.organizationId,
        actorUserId: context.user.id, actorRole: context.member.role, ...auditRequestContext(request),
        metadata: { ...event.metadata, authMethod: 'api_token', apiTokenId: context.principal.tokenId } });
    } catch { billingMutationDiagnostic('BILLING_AUDIT_FAILED'); }
  };
  const value: BillingMutationContext = { organizationId: context.organizationId, user: context.user, audit, authMethod: 'api_token' };
  return { ok: true as const, value };
}

/** Exact operation and same-policy provenance also bind the route error hook.
 * Unknown PAT failures are fixed before a framework logger can emit details. */
export function billingMutationError(policy: ApiTokenAccessPolicyService | undefined, operation: BillingMutationOperation) {
  return ({ request, error, code, set }: { request: Request; error: unknown; code: string | number; set: ResponseStatusSet }) => {
    const context = authorizedApiTokenContext(request, policy);
    if (!request.headers.has('authorization') || !context || context.billingAuthorized
      || context.authorizationMode !== 'billing-mutation' || context.operation !== operation) return;
    if (error instanceof ReadInputError || code === 'PARSE' || code === 'VALIDATION') {
      const input = error instanceof ReadInputError ? error : new ReadInputError('INVALID_BODY');
      set.status = 400;
      return { error: input.message, code: input.code };
    }
    return billingMutationFailure(request, policy, operation, error, set);
  };
}

/** Preserve the inventoried catch boundaries for sessions; PAT text never
 * depends on an arbitrary exception message, cause, URL or provider payload. */
export function billingMutationFailure(request: Request, policy: ApiTokenAccessPolicyService | undefined,
  operation: BillingMutationOperation, error: unknown, set: ResponseStatusSet): { error: string } {
  const token = request.headers.has('authorization');
  if (token) mutationContext(request, policy, operation);
  let status = 400, message: string;
  if (operation === 'billing.subscription.cancel') {
    if (!(error instanceof BillingCancelFailure)) {
      if (!token) throw error;
      status = 500; message = 'Internal server error';
    } else message = !token && error.original instanceof Error ? error.original.message : "Couldn't cancel subscription";
  } else if (operation === 'billing.subscription.reactivate') {
    if (error instanceof NoSubscriptionToReactivateError) message = token
      ? "This workspace doesn't have a Stripe customer yet. Start a subscription first." : error.message;
    else { if (!token) throw error; status = 500; message = 'Internal server error'; }
  } else if (operation === 'billing.subscription.plan.change') {
    if (error instanceof NoSubscriptionToReactivateError) message = token ? 'This workspace has no active subscription to change.' : error.message;
    else if (error instanceof TeamMembersBlockDowngradeError) {
      status = 409; message = token ? 'Remove all teammates before downgrading to Individual.' : error.message;
    } else message = !token && error instanceof Error ? error.message : "Couldn't change plan";
  } else if (error instanceof StripeScheduleLookupError) {
    if (!token) throw error;
    status = 502; message = "Couldn't verify the scheduled downgrade with Stripe. Please try again.";
  } else message = !token && error instanceof Error ? error.message : "Couldn't cancel scheduled downgrade";
  set.status = status;
  return { error: message };
}
