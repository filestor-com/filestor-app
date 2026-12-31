import { deliverAgentContext } from './agent-context-delivery';
import type { ContextDeliveryService } from '../services/context-delivery.service';
import { hasBillingHandoffRegistration } from './billing-handoff-registration';
import { Elysia } from 'elysia';
import { ApiTokenAccessPolicyService, CredentialPolicyError, isCanonicalPlatformPath, type ApiTokenRoutePolicy, type AnyAuthorizedApiTokenContext, type ProofRequiredApiTokenContext } from '../services/api-token-access-policy.service';
import { ApiTokenAuthenticationError } from '../services/api-token-principal.service';
import { RequestBillingError } from '../services/request-billing.service';
import { readApiTokenCredential } from './api-token-credentials';
import { actionProofErrorResponse, type ApiTokenActionProofHttp } from './api-token-action-proof-http';
import type { ApiTokenActionBoundImpact } from '../services/api-token-action-gate.service';
import type { ApiTokenActionReviewedState } from '../services/api-token-action-proof-ports';
import { isPlatformImpactQuery } from '../utils/platform-action-kinds';
import { API_TOKEN_ACTION_PROOF_HEADER } from '../../shared/src/api-tokens';

declare module 'elysia' {
  interface DocumentDecoration {
    'x-filestor-api-token'?: ApiTokenRoutePolicy;
  }
}

/** Each registration explicitly opts OUT until its domain adapter is reviewed.
 * No guard-level default: new routes must make their own decision and tests
 * inspect the final createApp route table. */
export const apiTokenUnavailable = Object.freeze({ detail: Object.freeze({ 'x-filestor-api-token': Object.freeze({ mode: 'deny' as const }) }) });

const tokenContexts = new WeakMap<Request, {
  context: AnyAuthorizedApiTokenContext; policy: ApiTokenAccessPolicyService; actionProof?: ApiTokenActionProofHttp;
  boundImpact?: ApiTokenActionBoundImpact;
  /** FIX-2: set once the complete decision passed (the global header check,
   *  or a redeemed J/4 proof); only then is last use recorded. */
  admitted?: true;
}>();
export function authorizedApiTokenContext(request: Request, policy?: ApiTokenAccessPolicyService) {
  const resolved = tokenContexts.get(request);
  return resolved?.policy === policy ? resolved?.context : undefined;
}

export function credentialErrorResponse(error: unknown, set: { status?: number | string }) {
  if (error instanceof CredentialPolicyError) {
    set.status = error.code === 'MIXED_CREDENTIALS' || error.code === 'ACTION_PROOF_NOT_APPLICABLE' ? 400 : error.code === 'INVALID_API_TOKEN' ? 401 : 403;
  } else if (error instanceof ApiTokenAuthenticationError) {
    set.status = error.code === 'INVALID_API_TOKEN' ? 401 : 503;
  } else if (error instanceof RequestBillingError) {
    set.status = error.code === 'SUBSCRIPTION_REQUIRED' ? 402 : 503;
  } else return;
  return { error: error.message, code: error.code };
}

/** Elysia's matched route identity, never a raw URL/prefix parser. ALL and
 * wildcard routes may be denied but cannot confer PAT authority. */
export function collectApiTokenRoutePolicies(routes: readonly { method: string; path: string; hooks: { detail?: unknown; beforeHandle?: unknown } }[]) {
  const policies = new Map<string, ApiTokenRoutePolicy>();
  for (const route of routes) {
    const policy = (route.hooks.detail as Record<string, unknown> | undefined)?.['x-filestor-api-token'] as ApiTokenRoutePolicy | undefined;
    const key = `${route.method} ${route.path}`;
    if (policies.has(key)) policies.set(key, { mode: 'deny' });
    // J/4.2 fail-closed census: a proof-required policy (workspace, or the
    // J/4.6 account-scope handle and custom-domain changes) confers nothing
    // unless the proof gate is the route's first non-global beforeHandle.
    // K/1's platform mode is held to the same rule.
    else if ((policy?.mode === 'workspace' || policy?.mode === 'publishing-account' || policy?.mode === 'platform' || policy?.mode === 'organization-mutation')
      && policy.humanProof !== 'not-required' && !gatedByActionProof(route.hooks.beforeHandle)) policies.set(key, { mode: 'deny' });
    else if (policy) policies.set(key, policy);
  }
  return policies;
}

function gatedByActionProof(hooks: unknown): boolean {
  const list = Array.isArray(hooks) ? hooks : hooks ? [hooks] : [];
  const local = list.find(hook => !(hook && typeof hook === 'object' && (hook as { scope?: unknown }).scope === 'global'));
  const fn = local && typeof local === 'object' ? (local as { fn?: unknown }).fn : local;
  return fn === apiTokenActionProofGate || fn === apiTokenActionProofParamsGate;
}

/** Exact-spelling routes: the router normalizes a trailing slash to the same
 * identity, so the exceptional reads, handoffs, account-crossing publishing
 * pages and profile, PAT-only token, F/3 account-organization and J/2 own-session routes,
 * K/1 platform routes and F/2 organization mutations admit only their
 * reviewed canonical path. */
const CANONICAL_MODES = new Set(['principal-metadata', 'organization-read', 'account-read', 'billing-read', 'billing-handoff',
  'billing-mutation', 'publishing-page', 'publishing-account', 'token-management', 'action-proof', 'platform', 'account-organizations',
  'organization-mutation', 'account-session']);

async function runActionProofGate(request: Request, route: string, params: unknown, query: unknown, body: unknown) {
  const stored = tokenContexts.get(request);
  if (!stored) return;
  const context = stored.context;
  if (!('proofRequired' in context) || context.proofRequired !== true) throw new CredentialPolicyError('ACTION_REAUTH_REQUIRED');
  if (!stored.actionProof) throw new CredentialPolicyError('ACTION_REAUTH_REQUIRED');
  const redeemed = await stored.actionProof.admit(request, context as ProofRequiredApiTokenContext, `${request.method} ${route}`, { params, query, body });
  tokenContexts.set(request, { ...stored, context: redeemed.context, admitted: true, ...(redeemed.impact ? { boundImpact: redeemed.impact } : {}) });
}

/** The handler-time bound delete of a redeemed cascading delete (A.11), or
 * undefined for every other request, so session and non-proof deletes keep
 * their unchanged domain path. The domain service runs it in place of its
 * own delete statement. */
export function apiTokenActionBoundDelete(request: Request): (() => Promise<void>) | undefined {
  const stored = tokenContexts.get(request);
  const impact = stored?.boundImpact, http = stored?.actionProof;
  if (!impact || !http || isReviewedStateImpact(impact)) return undefined;
  return () => http.gate.deleteBound(impact);
}

/** Pre-states the domain service verifies in its own write transaction: the
 * J/4.6 account kinds and the K/1b platform kinds. */
const isReviewedStateImpact = (impact: ApiTokenActionBoundImpact) =>
  impact.query.kind === 'account-handle' || impact.query.kind === 'account-domain' || impact.query.kind === 'organization-cascade'
  || isPlatformImpactQuery(impact.query);

/** J/4.6/K/1b: the handler-time reviewed-state verifier of a redeemed
 * account-scope or platform change (the analogue of
 * `apiTokenActionBoundDelete`), or undefined for every other request. Session
 * requests and unredeemed token requests therefore reach the domain service
 * without one, and the service refuses a token principal that has none. */
export function apiTokenActionReviewedState(request: Request): ApiTokenActionReviewedState | undefined {
  const stored = tokenContexts.get(request);
  const impact = stored?.boundImpact, http = stored?.actionProof;
  if (!impact || !http || !isReviewedStateImpact(impact)) return undefined;
  return http.gate.reviewedState(impact);
}

/** §5.1 step 6: the J/4 proof gate, registered as the first local
 * `beforeHandle` of every `humanProof: 'required'` route (census-checked).
 * It runs after credential, policy, B/3 resolution, scope, role, billing,
 * parse and validation, and before the handler. Inert for every request
 * without a resolved PAT context (sessions, anonymous, tokens disabled).
 * Without the optional J/4 composition it returns today's bare refusal.
 *
 * Elysia infers body parsing from the hooks that read it, so a route whose
 * descriptor binds a body (and therefore declares a body schema) uses this
 * gate, and a params-only route uses `apiTokenActionProofParamsGate`, which
 * never reads the body and so never makes the route consume one. */
export const apiTokenActionProofGate = ({ request, route, params, query, body }: { request: Request; route: string; params?: unknown; query?: unknown; body?: unknown }) =>
  runActionProofGate(request, route, params, query, body);
export const apiTokenActionProofParamsGate = ({ request, route, params }: { request: Request; route: string; params?: unknown }) =>
  runActionProofGate(request, route, params, undefined, undefined);

export function createApiTokenBoundary(
  policy: ApiTokenAccessPolicyService,
  cookieNames: readonly string[],
  routePolicies: () => ReadonlyMap<string, ApiTokenRoutePolicy>,
  /** The optional J/4 composition. Absent (as in production), every
   * proof-required route returns the bare ACTION_REAUTH_REQUIRED refusal
   * after authorization and validation, and no non-PAT request changes. */
  actionProof?: ApiTokenActionProofHttp,
  agentContext?: Pick<ContextDeliveryService, "beforeWork">,
) {
  const routePolicy = (method: string, route?: string, policies = routePolicies()) =>
    route && !route.includes('*') && method !== 'ALL' ? policies.get(`${method} ${route}`) : undefined;
  // Credential, exact route policy, B/3 resolution, scope, static role and
  // strict billing (§5.1 steps 1–4). Shared by transform and the early safe
  // resolution of a pre-transform parse failure.
  const admit = async (request: Request, route: string | undefined, raw: string, host: Elysia) => {
    const policies = routePolicies();
    const selected = routePolicy(request.method, route, policies);
    if ((selected?.mode === 'billing-handoff' || selected?.mode === 'billing-mutation')
      && !hasBillingHandoffRegistration(policies, `${request.method} ${route}`, host)) {
      throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
    }
    if (selected && CANONICAL_MODES.has(selected.mode)) {
      const pathname = new URL(request.url).pathname;
      const canonical = route === '/api/organization/members/by-user/:userId/role'
        ? /^\/api\/organization\/members\/by-user\/[^/]+\/role$/.test(pathname)
        : route === '/api/token/owned/:id' ? /^\/api\/token\/owned\/[^/]+$/.test(pathname)
        : route === '/api/account/sessions/:id' ? /^\/api\/account\/sessions\/[^/]+$/.test(pathname)
        : route === '/api/token/action-proofs/:id' ? /^\/api\/token\/action-proofs\/[^/]+$/.test(pathname)
        : route === '/api/account/organizations/:organizationId/leave' ? /^\/api\/account\/organizations\/[^/]+\/leave$/.test(pathname)
        : route === '/api/organization/invitations/:invitationId/cancel' ? /^\/api\/organization\/invitations\/[^/]+\/cancel$/.test(pathname)
        : selected.mode === 'platform' ? isCanonicalPlatformPath(selected.operation, pathname)
        : pathname === route;
      if (!canonical) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
    }
    return policy.authorize(raw, selected, `${request.method} ${route}`);
  };
  // Elysia's public function-plugin installer supplies the actual host.
  // Capture it without inferring app identity from a shareable store object.
  return (host: Elysia) => host.use(new Elysia({ name: 'filestor-api-token-boundary' })
    // Runs before CORS, parsing, dev bypass and every public/auth dispatch.
    .onRequest(({ request, set }) => {
      // Credential errors may occur before matched-route hooks; no auth result
      // or diagnostic should become a shared/intermediary cache entry.
      if (request.headers.has('authorization')) set.headers['cache-control'] = 'no-store';
      tokenContexts.delete(request);
      const raw = readApiTokenCredential(request.headers, cookieNames);
      if (raw !== null && (!policy.enabled || request.method === 'OPTIONS' || request.headers.has('upgrade'))) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      // §4.5: the redemption selector belongs to a PAT. With the J/4
      // composition present and tokens enabled, a session (or anonymous)
      // request carrying it is refused; otherwise it is never read.
      if (raw === null && actionProof && policy.enabled && request.headers.has(API_TOKEN_ACTION_PROOF_HEADER)) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
    })
    // Transform also covers GET/HEAD and runs before schema validation and
    // route handlers. Resolve once; only safe identity enters the WeakMap.
    .onTransform({ as: 'global' }, async ({ request, route }) => {
      const raw = readApiTokenCredential(request.headers, cookieNames);
      if (raw !== null) tokenContexts.set(request, { context: await admit(request, route, raw, host), policy, actionProof });
    })
    // Header misuse on every other admitted PAT route (§4.5). This global
    // hook avoids the body: reading the body here would make Elysia
    // parse bodies that legacy handlers forward untouched. Denied routes
    // already refused in transform. Inert without a resolved PAT context.
    .onBeforeHandle({ as: 'global' }, async ({ request, route, query }) => {
      const stored = tokenContexts.get(request);
      if (!stored || stored.policy !== policy) return;
      const context = stored.context;
      if ('proofRequired' in context && context.proofRequired === true) return;
      if (request.headers.has(API_TOKEN_ACTION_PROOF_HEADER)) throw new CredentialPolicyError('ACTION_PROOF_NOT_APPLICABLE');
      if (context.billingAuthorized) {
        const challenge = await deliverAgentContext(agentContext, context, routePolicy(request.method, route), route, request, query.path);
        if (challenge) return challenge;
      }
      tokenContexts.set(request, { ...stored, admitted: true });
    })
    // FIX-2: last authenticated use, after the response is produced so the
    // request is never slowed and a handler never reads its own touch.
    // Refused, unvalidated and unredeemed requests are never admitted.
    .onAfterResponse({ as: 'global' }, ({ request }) => {
      const stored = tokenContexts.get(request);
      if (!stored?.admitted || stored.policy !== policy) return;
      policy.recordAuthorizedUse(stored.context);
    })
    .onError({ as: 'global' }, async ({ request, route, code, error, set }) => {
      // A global onParse would make Elysia consume bodies even for legacy
      // handlers that forward the untouched Request. Keep parsing unchanged.
      if (request.headers.has('authorization') && code === 'NOT_FOUND') {
        try { policy.requireRoute(routePolicy(request.method, route), `${request.method} ${route}`); }
        catch (denial) { return credentialErrorResponse(denial, set); }
      }
      // §5.1 early safe resolution (decision 17): a body parsed before the
      // transform failed. Run the same authorization the transform would have
      // run; any refusal wins over the parse error. The resolved context is
      // discarded: no digest, no action request, no handler.
      if (request.headers.has('authorization') && code === 'PARSE' && !tokenContexts.has(request)) {
        try {
          const raw = readApiTokenCredential(request.headers, cookieNames);
          if (raw === null) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
          await admit(request, route, raw, host);
        } catch (denial) {
          const mapped = credentialErrorResponse(denial, set);
          if (mapped) return mapped;
          set.status = 503;
          return { error: 'Authentication check is temporarily unavailable', code: 'AUTH_CHECK_UNAVAILABLE' };
        }
      }
      const proof = actionProofErrorResponse(error, set as never);
      if (proof) return proof;
      const mapped = credentialErrorResponse(error, set);
      if (mapped) return mapped;
      // No-match has no transform hook. Do not let token requests turn into
      // a cookie/public/wildcard fallback, including unsupported methods.
      if (code === 'NOT_FOUND' && request.headers.has('authorization')) {
        return credentialErrorResponse(new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED'), set);
      }
    }));
}
