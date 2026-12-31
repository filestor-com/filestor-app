import { roles, type statement } from '@filestor/shared/permissions';
import type { ApiTokenScope } from './api-token-ports';
import type { ApiTokenIdentityContext } from './api-token-principal-ports';
import { ApiTokenAuthenticationError } from './api-token-principal.service';
import { RequestBillingError, RequestBillingService } from './request-billing.service';
import { isTokenPlatformAdmin, type PlatformScope } from '../security';
import { backgroundTasks } from './background-tasks';

export type CredentialPolicyCode = 'MIXED_CREDENTIALS' | 'INVALID_API_TOKEN' | 'AUTH_METHOD_NOT_ALLOWED' | 'INSUFFICIENT_SCOPE' | 'ACTION_REAUTH_REQUIRED' | 'ACTION_PROOF_NOT_APPLICABLE' | 'FORBIDDEN';
export class CredentialPolicyError extends Error {
  constructor(readonly code: CredentialPolicyCode) {
    super({ MIXED_CREDENTIALS: 'Use exactly one authentication method', INVALID_API_TOKEN: 'Invalid API token', AUTH_METHOD_NOT_ALLOWED: 'Authentication method is not allowed for this operation', INSUFFICIENT_SCOPE: 'API token has insufficient scope', ACTION_REAUTH_REQUIRED: 'Fresh human authentication is required', ACTION_PROOF_NOT_APPLICABLE: 'An action proof is not applicable to this operation', FORBIDDEN: 'Forbidden' }[code]);
    this.name = 'CredentialPolicyError';
  }
}
const WORKSPACE_SCOPES = new Set<ApiTokenScope>([
  'files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage',
  'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read',
  'shares:read', 'shares:create', 'links:revoke',
  // I1 (docs/design/board-token-scopes.md): permission null; Board services decide the live tier.
  'boards:read', 'boards:write', 'boards:manage',
  'context:read', 'context:team:read',
  'issues:read', 'issues:write', 'issues:manage',
]);

export type RoutePermission = Partial<Record<keyof typeof statement, string[]>>;
export type ApiTokenRoutePolicy =
  | { readonly mode: 'deny' }
  | { readonly mode: 'principal-metadata'; readonly operation: 'principal.get'; readonly scopes: readonly []; readonly billing: 'metadata' }
  | { readonly mode: 'organization-read'; readonly operation: OrganizationReadOperation; readonly scopes: readonly ['organization:read' | 'members:read' | 'invitations:read']; readonly billing: 'source-delegated' }
  | { readonly mode: 'account-read'; readonly operation: AccountReadOperation; readonly scopes: readonly ['account:profile:read' | 'account:accounts:read']; readonly billing: 'source-delegated' }
  | { readonly mode: 'account-organizations'; readonly operation: AccountOrganizationOperation; readonly scopes: readonly [AccountOrganizationScope]; readonly billing: 'source-delegated' }
  | { readonly mode: 'organization-mutation'; readonly operation: OrganizationMutationOperation; readonly scopes: readonly [OrganizationMutationScope]; readonly permission: RoutePermission; readonly billing: OrganizationMutationBilling; readonly humanProof: 'not-required' | 'required' }
  | { readonly mode: 'token-management'; readonly operation: TokenManagementOperation; readonly scopes: readonly [] | readonly [TokenManagementScope]; readonly billing: 'cleanup' }
  | { readonly mode: 'account-session'; readonly operation: AccountSessionOperation; readonly scopes: readonly [AccountSessionScope]; readonly billing: 'cleanup' }
  | { readonly mode: 'action-proof'; readonly operation: ActionProofStatusOperation; readonly scopes: readonly []; readonly billing: 'cleanup' }
  | { readonly mode: 'billing-read'; readonly operation: BillingReadOperation; readonly scopes: readonly ['billing:read']; readonly billing: 'recovery' }
  | { readonly mode: 'billing-mutation'; readonly operation: BillingMutationOperation; readonly scopes: readonly ['billing:manage']; readonly billing: 'recovery' }
  | { readonly mode: 'billing-handoff'; readonly operation: BillingHandoffOperation; readonly scopes: readonly ['billing:manage']; readonly billing: 'recovery' }
  | { readonly mode: 'workspace'; readonly scopes: readonly [ApiTokenScope, ...ApiTokenScope[]]; readonly permission: RoutePermission | null; readonly billing: 'strict'; readonly humanProof: 'not-required' | 'required' }
  | { readonly mode: 'publishing-page'; readonly operation: PublishingPageOperation; readonly scopes: readonly [ApiTokenScope, ApiTokenScope]; readonly permission: RoutePermission | null; readonly billing: 'strict'; readonly humanProof: 'not-required' }
  | { readonly mode: 'publishing-account'; readonly operation: PublishingAccountOperation; readonly scopes: readonly ['account:publishing:read' | 'account:publishing:manage']; readonly permission: null; readonly billing: 'strict'; readonly humanProof: 'not-required' | 'required' }
  | { readonly mode: 'platform'; readonly operation: PlatformOperation; readonly scopes: readonly [PlatformScope]; readonly permission: null; readonly billing: 'platform'; readonly humanProof: 'not-required' | 'required' };
export type OrganizationReadOperation = 'organization.get' | 'organization.member.get' | 'organization.member.role.get' | 'organization.permissions.check' | 'organization.members.list' | 'organization.members.role.get'
  | 'organization.invitations.list';
/** Each metadata exception is inseparable from its independently reviewed exact
 * route identity. Merely copying the policy onto another route grants nothing. */
export const API_TOKEN_READ_OPERATIONS = Object.freeze({
  'principal.get': { identity: 'GET /api/principal', scope: null },
  'organization.get': { identity: 'GET /api/organization', scope: 'organization:read' },
  'organization.member.get': { identity: 'GET /api/organization/member', scope: 'organization:read' },
  'organization.member.role.get': { identity: 'GET /api/organization/member/role', scope: 'organization:read' },
  'organization.permissions.check': { identity: 'POST /api/organization/permissions/check', scope: 'organization:read' },
  'organization.members.list': { identity: 'GET /api/organization/members', scope: 'members:read' },
  'organization.members.role.get': { identity: 'GET /api/organization/members/by-user/:userId/role', scope: 'members:read' },
  // G/1 (docs/design/api-token-invitations-membership.md §3): the bound
  // organization's invitations under the source membership gate; IDs only
  // for a live role that may cancel invitations.
  'organization.invitations.list': { identity: 'GET /api/organization/invitations', scope: 'invitations:read' },
} as const);
/** J/1 own-account metadata reads. Each operation is bound to one exact route
 * identity and one exact account scope; the issuing user is the only target. */
export const API_TOKEN_ACCOUNT_READ_OPERATIONS = Object.freeze({
  'account.profile.get': { identity: 'GET /api/account/profile', scope: 'account:profile:read' },
  'account.linkedAccounts.list': { identity: 'GET /api/account/linked-accounts', scope: 'account:accounts:read' },
} as const);
export type AccountReadOperation = keyof typeof API_TOKEN_ACCOUNT_READ_OPERATIONS;
/** F/3 token-native own-account organization directory, slug check and
 * create (docs/design/api-token-account-organizations.md). PAT only; each
 * operation is bound to one exact route identity, one exact account grant
 * and the literal source-delegated billing policy. The slug check requires
 * the create grant: it is the side-effect-free subset of create's own
 * slug-taken answer (§3). */
export const API_TOKEN_ACCOUNT_ORGANIZATION_OPERATIONS = Object.freeze({
  'account.organizations.list': Object.freeze({ identity: 'GET /api/account/organizations', scope: 'account:organizations:read' }),
  'account.organizationSlugs.check': Object.freeze({ identity: 'POST /api/account/organization-slugs/check', scope: 'account:organizations:create' }),
  'account.organizations.create': Object.freeze({ identity: 'POST /api/account/organizations', scope: 'account:organizations:create' }),
  // F/2a (docs/design/api-token-organization-mutations.md §5): leave one of
  // the token user's own memberships, under a transactional last-owner rule.
  'account.organizations.leave': Object.freeze({ identity: 'POST /api/account/organizations/:organizationId/leave', scope: 'account:memberships:manage' }),
} as const);
export type AccountOrganizationOperation = keyof typeof API_TOKEN_ACCOUNT_ORGANIZATION_OPERATIONS;
export type AccountOrganizationScope = 'account:organizations:read' | 'account:organizations:create' | 'account:memberships:manage';
/** F/2 bound-organization mutations (docs/design/api-token-organization-mutations.md
 *  §2). Each operation is bound to one exact route identity, one exact grant,
 *  its static permission (checked at the boundary and again under the
 *  mutation's own locks), its billing literal and its proof disposition.
 *  `strict` contexts are billing-authorized and reach the existing
 *  `authenticate()` handlers; `source-delegated` contexts are not, and only
 *  the PAT-only F/2 middleware accepts them, for their one bound operation. */
export type OrganizationMutationBilling = 'strict' | 'source-delegated' | 'deletion-evidence';
export type OrganizationMutationScope = 'organization:manage' | 'workspace:plan:manage' | 'organization:delete' | 'invitations:manage';
const ORGANIZATION_UPDATE: RoutePermission = Object.freeze({ organization: Object.freeze(['update']) }) as RoutePermission;
const ORGANIZATION_DELETE: RoutePermission = Object.freeze({ organization: Object.freeze(['delete']) }) as RoutePermission;
const INVITATION_CREATE: RoutePermission = Object.freeze({ invitation: Object.freeze(['create']) }) as RoutePermission;
const INVITATION_CANCEL: RoutePermission = Object.freeze({ invitation: Object.freeze(['cancel']) }) as RoutePermission;
export const API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS = Object.freeze({
  'organization.bound.update': Object.freeze({ identity: 'PATCH /api/organization', scope: 'organization:manage',
    permission: ORGANIZATION_UPDATE, billing: 'source-delegated', humanProof: 'not-required' }),
  'organization.setPlan': Object.freeze({ identity: 'PUT /api/organization/plan', scope: 'workspace:plan:manage',
    permission: ORGANIZATION_UPDATE, billing: 'strict', humanProof: 'not-required' }),
  // F/2b (§§6–7): proof-required, each with its J/4 organization descriptor.
  // The transfer keeps the session route's strict billing; the deletion's
  // billing decision is the workspace-deletion evidence policy (§7.4).
  'organization.transferOwnership': Object.freeze({ identity: 'POST /api/organization/transfer-ownership', scope: 'organization:manage',
    permission: ORGANIZATION_UPDATE, billing: 'strict', humanProof: 'required' }),
  'organization.bound.delete': Object.freeze({ identity: 'DELETE /api/organization', scope: 'organization:delete',
    permission: ORGANIZATION_DELETE, billing: 'deletion-evidence', humanProof: 'required' }),
  // G/1 (docs/design/api-token-invitations-membership.md §§4–5): every
  // creation needs an action proof (J/4 decision 6); cancel narrows. Both are
  // source-delegated: Better Auth's invite and cancel check no subscription.
  'organization.invitations.create': Object.freeze({ identity: 'POST /api/organization/invitations', scope: 'invitations:manage',
    permission: INVITATION_CREATE, billing: 'source-delegated', humanProof: 'required' }),
  'organization.invitations.cancel': Object.freeze({ identity: 'POST /api/organization/invitations/:invitationId/cancel', scope: 'invitations:manage',
    permission: INVITATION_CANCEL, billing: 'source-delegated', humanProof: 'not-required' }),
} as const);
export type OrganizationMutationOperation = keyof typeof API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS;
export type OrganizationMutationApiTokenContext = ApiTokenIdentityContext & {
  readonly authorizationMode: 'organization-mutation'; readonly operation: OrganizationMutationOperation;
  /** F/2b: set for the proof-required deletion; such a context reaches its
   *  handler only after the J/4 gate set `actionProof`. */
  readonly proofRequired?: true; readonly actionProof?: true;
};
export type AccountOrganizationApiTokenContext = ApiTokenIdentityContext & {
  readonly authorizationMode: 'account-organizations'; readonly operation: AccountOrganizationOperation;
};
/** J/3 token-native lifecycle adapters. The two self operations act only on the
 * presented credential and need no scope (approved design §3); the owned
 * operations need their one exact account grant. Each is bound to one exact
 * route identity, the literal cleanup billing exception and PAT-only use. */
export const API_TOKEN_MANAGEMENT_OPERATIONS = Object.freeze({
  'apiToken.self.get': { identity: 'GET /api/token/self', scope: null },
  'apiToken.self.revoke': { identity: 'DELETE /api/token/self', scope: null },
  'apiToken.owned.list': { identity: 'GET /api/token/owned', scope: 'account:tokens:read' },
  'apiToken.owned.rename': { identity: 'PATCH /api/token/owned/:id', scope: 'account:tokens:rename' },
  'apiToken.owned.revoke': { identity: 'DELETE /api/token/owned/:id', scope: 'account:tokens:revoke' },
} as const);
export type TokenManagementOperation = keyof typeof API_TOKEN_MANAGEMENT_OPERATIONS;
export type TokenManagementScope = 'account:tokens:read' | 'account:tokens:rename' | 'account:tokens:revoke';
/** J/2 own browser-session adapters (docs/design/api-token-own-sessions.md).
 * PAT-only, each bound to one exact route identity, one exact account grant
 * and the literal cleanup billing exception. The issuing user is the only
 * target; session IDs, never session tokens, select what is revoked. */
export const API_TOKEN_ACCOUNT_SESSION_OPERATIONS = Object.freeze({
  'account.sessions.list': { identity: 'GET /api/account/sessions', scope: 'account:sessions:read' },
  'account.sessions.revoke': { identity: 'DELETE /api/account/sessions/:id', scope: 'account:sessions:revoke' },
  'account.sessions.revokeAll': { identity: 'DELETE /api/account/sessions', scope: 'account:sessions:revoke' },
} as const);
export type AccountSessionOperation = keyof typeof API_TOKEN_ACCOUNT_SESSION_OPERATIONS;
export type AccountSessionScope = 'account:sessions:read' | 'account:sessions:revoke';
export type AccountSessionApiTokenContext = ApiTokenIdentityContext & {
  readonly authorizationMode: 'account-session'; readonly operation: AccountSessionOperation;
};
/** J/4.2 PAT status/cancel of the presenting token's own action requests
 * (§5.3). Exact route identity, no scope (they neither extend nor reveal
 * authority), the literal cleanup billing exception and PAT-only use. */
export const API_TOKEN_ACTION_PROOF_STATUS_OPERATIONS = Object.freeze({
  'apiToken.actionProof.get': { identity: 'GET /api/token/action-proofs/:id' },
  'apiToken.actionProof.cancel': { identity: 'DELETE /api/token/action-proofs/:id' },
} as const);
export type ActionProofStatusOperation = keyof typeof API_TOKEN_ACTION_PROOF_STATUS_OPERATIONS;
export type ActionProofStatusApiTokenContext = ApiTokenIdentityContext & {
  readonly authorizationMode: 'action-proof'; readonly operation: ActionProofStatusOperation;
};
export type TokenManagementApiTokenContext = ApiTokenIdentityContext & {
  readonly authorizationMode: 'token-management'; readonly operation: TokenManagementOperation;
};
export const API_TOKEN_BILLING_READ_OPERATIONS = Object.freeze({
  'billing.subscription.get': { identity: 'GET /api/stripe/subscription' },
  'billing.transactions.list': { identity: 'GET /api/stripe/transactions' },
} as const);
export type BillingReadOperation = keyof typeof API_TOKEN_BILLING_READ_OPERATIONS;
/** H/1: bound-workspace page operations whose existing flow also reads or
 * writes the caller's user-global publishing profile. Each requires BOTH the
 * page grant and the explicit account publishing grant, its exact static
 * permission and strict bound-workspace billing. A copied policy on another
 * route, or one with a different scope pair/permission, grants nothing. */
export const API_TOKEN_PUBLISHING_PAGE_OPERATIONS = Object.freeze({
  'publish.pages.list': Object.freeze({ identity: 'GET /api/publish', scopes: Object.freeze(['publishing:pages:read', 'account:publishing:read'] as const), permission: null }),
  'publish.pages.create': Object.freeze({ identity: 'POST /api/publish', scopes: Object.freeze(['publishing:pages:create', 'account:publishing:manage'] as const), permission: Object.freeze({ files: Object.freeze(['write']) }) }),
} as const);
export type PublishingPageOperation = keyof typeof API_TOKEN_PUBLISHING_PAGE_OPERATIONS;
/** H/2: the token user's own global publishing profile, outside any page.
 * Each operation is bound to one exact route identity, one exact account
 * grant, no static permission, strict bound-workspace billing and its exact
 * proof disposition. The handle change is a public identity/URL change and
 * is proof-required; no account-scope J/4 descriptor exists yet, so the
 * gate answers it with the bare ACTION_REAUTH_REQUIRED refusal.
 * H/3 (docs/design/api-token-publishing-domain.md) adds the custom domain:
 * saving or clearing it routes public content to a host and is
 * proof-required for the same reason; DNS verification and routing refresh
 * only advance the saved hostname's own status and need no proof. */
export const API_TOKEN_PUBLISHING_ACCOUNT_OPERATIONS = Object.freeze({
  'publish.profile.get': Object.freeze({ identity: 'GET /api/publish/profile', scope: 'account:publishing:read', humanProof: 'not-required' }),
  'publish.template.update': Object.freeze({ identity: 'PUT /api/publish/template', scope: 'account:publishing:manage', humanProof: 'not-required' }),
  'publish.handle.update': Object.freeze({ identity: 'PUT /api/publish/profile', scope: 'account:publishing:manage', humanProof: 'required' }),
  'publish.domain.update': Object.freeze({ identity: 'PUT /api/publish/domain', scope: 'account:publishing:manage', humanProof: 'required' }),
  'publish.domain.verify': Object.freeze({ identity: 'POST /api/publish/domain/verify', scope: 'account:publishing:manage', humanProof: 'not-required' }),
  'publish.domain.refresh': Object.freeze({ identity: 'POST /api/publish/domain/refresh', scope: 'account:publishing:manage', humanProof: 'not-required' }),
} as const);
export type PublishingAccountOperation = keyof typeof API_TOKEN_PUBLISHING_ACCOUNT_OPERATIONS;
/** K/1 (docs/design/api-token-platform-authority.md §6.1): Filestor
 * platform operations, bound to one exact route identity, one exact platform
 * grant, no workspace permission, the literal `platform` billing exemption
 * (decision 2) and their proof disposition. The live platform predicate
 * `isTokenPlatformAdmin` runs at the boundary before anything else is
 * admitted (decision 25). K/1a registered the two reads; K/1b appends the
 * three proof-required mutations, each gated by its J/4 platform descriptor.
 * `identity` is Elysia's matched route key; `path` is the one request
 * spelling a token may use. The release list and publish are mounted as the
 * prefixed `/` route, whose key carries a trailing slash, while their
 * documented path (the browser's and the SDK's) has none; the boundary
 * admits only `path`, where `:id` is exactly one non-empty path segment. */
export const API_TOKEN_PLATFORM_OPERATIONS = Object.freeze({
  'agentReleases.list': Object.freeze({ identity: 'GET /api/agent-releases/', path: '/api/agent-releases', scope: 'platform:releases:read', humanProof: 'not-required' }),
  'audit.getRetention': Object.freeze({ identity: 'GET /api/admin/audit-settings', path: '/api/admin/audit-settings', scope: 'platform:audit:read', humanProof: 'not-required' }),
  'agentReleases.publish': Object.freeze({ identity: 'POST /api/agent-releases/', path: '/api/agent-releases', scope: 'platform:releases:manage', humanProof: 'required' }),
  'agentReleases.delete': Object.freeze({ identity: 'DELETE /api/agent-releases/:id', path: '/api/agent-releases/:id', scope: 'platform:releases:manage', humanProof: 'required' }),
  'audit.updateRetention': Object.freeze({ identity: 'PATCH /api/admin/audit-settings', path: '/api/admin/audit-settings', scope: 'platform:audit:manage', humanProof: 'required' }),
} as const);
/** Whether `pathname` is the platform operation's one canonical spelling. */
export function isCanonicalPlatformPath(operation: PlatformOperation, pathname: string): boolean {
  if (!Object.hasOwn(API_TOKEN_PLATFORM_OPERATIONS, operation)) return false;
  const path = API_TOKEN_PLATFORM_OPERATIONS[operation].path;
  if (!path.endsWith('/:id')) return pathname === path;
  const prefix = path.slice(0, -':id'.length);
  return pathname.startsWith(prefix) && /^[^/]+$/.test(pathname.slice(prefix.length));
}
export type PlatformOperation = keyof typeof API_TOKEN_PLATFORM_OPERATIONS;
/** A boundary-authorized platform context. It is never billing-authorized:
 *  the `platform` exemption is admitted only by `authenticate()` and only for
 *  this mode, which only a registered platform route produces. */
export type PlatformApiTokenContext = ApiTokenIdentityContext & {
  readonly authorizationMode: 'platform'; readonly operation: PlatformOperation; readonly billingExemption: 'platform';
  /** K/1b: set for a `humanProof: 'required'` platform route; such a context
   *  reaches a handler only after the J/4 gate set `actionProof`. */
  readonly proofRequired?: true; readonly actionProof?: true;
};
export function isPlatformApiTokenContext(context: unknown): context is PlatformApiTokenContext {
  const value = context as Partial<PlatformApiTokenContext> | null;
  return !!value && typeof value === 'object' && value.authorizationMode === 'platform' && value.billingExemption === 'platform'
    && value.billingAuthorized === false && typeof value.operation === 'string' && Object.hasOwn(API_TOKEN_PLATFORM_OPERATIONS, value.operation);
}
export type BillingReadApiTokenContext = ApiTokenIdentityContext & { readonly authorizationMode: 'billing-read' };
export const API_TOKEN_BILLING_HANDOFF_OPERATIONS = Object.freeze({
  'billing.checkout.create': { identity: 'POST /api/stripe/checkout-session' },
  'billing.portal.create': { identity: 'POST /api/stripe/portal-session' },
} as const);
export const API_TOKEN_BILLING_MUTATION_OPERATIONS = Object.freeze({
  'billing.subscription.cancel': { identity: 'POST /api/stripe/cancel-subscription' },
  'billing.subscription.reactivate': { identity: 'POST /api/stripe/reactivate-subscription' },
  'billing.subscription.plan.change': { identity: 'POST /api/stripe/change-plan' },
  'billing.subscription.downgrade.cancel': { identity: 'POST /api/stripe/cancel-scheduled-downgrade' },
} as const);
export type BillingMutationOperation = keyof typeof API_TOKEN_BILLING_MUTATION_OPERATIONS;
export type BillingMutationApiTokenContext = ApiTokenIdentityContext & {
  readonly authorizationMode: 'billing-mutation'; readonly operation: BillingMutationOperation;
};
export type BillingHandoffOperation = keyof typeof API_TOKEN_BILLING_HANDOFF_OPERATIONS;
export type BillingHandoffApiTokenContext = ApiTokenIdentityContext & {
  readonly authorizationMode: 'billing-handoff'; readonly operation: BillingHandoffOperation;
};
export type ReadApiTokenContext = ApiTokenIdentityContext & { readonly authorizationMode: 'principal-metadata' | 'organization-read' | 'account-read' };
export type AnyAuthorizedApiTokenContext = AuthorizedApiTokenContext | ReadApiTokenContext | AccountOrganizationApiTokenContext | OrganizationMutationApiTokenContext | BillingReadApiTokenContext | BillingHandoffApiTokenContext | BillingMutationApiTokenContext | TokenManagementApiTokenContext | AccountSessionApiTokenContext | AccountSessionApiTokenContext | ActionProofStatusApiTokenContext | PlatformApiTokenContext;
export interface ApiTokenResolverPort {
  resolve(raw: unknown): Promise<ApiTokenIdentityContext>;
}
/** FIX-2 last-use telemetry (ApiTokenService in production): best effort,
 *  never throws, never changes an authorization result. */
export interface ApiTokenUseRecorderPort {
  recordAuthenticatedUse(userId: string, id: string, authenticatedAt: Date): Promise<void>;
}
/** `proofRequired` marks a fully authorized context of a `humanProof:
 * 'required'` route: it must not reach a handler until the J/4 gate has
 * redeemed an action proof and replaced it with an `actionProof` context. */
export type AuthorizedApiTokenContext = Omit<ApiTokenIdentityContext, 'billingAuthorized'> & {
  readonly billingAuthorized: true; readonly proofRequired?: true; readonly actionProof?: true;
};
/** A context the J/4 gate may admit: a billing-authorized workspace/account
 *  one, a K/1b platform one (never billing-authorized) or F/2b's
 *  organization deletion (never billing-authorized). */
export type ProofRequiredApiTokenContext = AuthorizedApiTokenContext | PlatformApiTokenContext | OrganizationMutationApiTokenContext;

/** Closed policy; no headers, cookies, URL parsing, SQL, session fallback or
 * caller-controlled billing exception. Account policies are limited to H/1's
 * publishing grant (paired with a page grant), H/2's three own-profile
 * operations, H/3's three own-domain operations, J/1's two own-account
 * metadata reads, J/3's token self/owned-token lifecycle operations and
 * F/3's own-account organization directory, slug check and create;
 * J/2's own browser-session list and sign-out;
 * the platform policy admits only its registered reads and its three
 * proof-required mutations behind the live `isTokenPlatformAdmin`
 * predicate (K/1a, K/1b); auth-admin policies remain absent;
 * recovery is restricted to closed billing operations and cannot authorize workspace access. */
export class ApiTokenAccessPolicyService {
  constructor(
    readonly enabled: boolean = false,
    private readonly principal: ApiTokenResolverPort | null = null,
    private readonly billing: RequestBillingService | null = null,
    private readonly usage: ApiTokenUseRecorderPort | null = null,
  ) {}

  /** FIX-2: record the token's last authenticated use. The boundary calls this
   *  only after the complete C/1 decision (and a redeemed J/4 proof where the
   *  route requires one), once the response is produced. Tracked in the
   *  background, never awaited by the request; the recorder swallows errors. */
  recordAuthorizedUse(context: AnyAuthorizedApiTokenContext): void {
    const usage = this.usage;
    if (!usage) return;
    const userId = context.user.id, tokenId = context.principal.tokenId, at = new Date();
    // Swallowed here too, so no recorder failure reaches the background log.
    void backgroundTasks.run('api-token.last-use', async () => {
      try { await usage.recordAuthenticatedUse(userId, tokenId, at); } catch { /* best-effort telemetry */ }
    });
  }

  static selectCredential(facts: { authorization: boolean; session: boolean; agent: boolean }): 'session' | 'apiToken' {
    if (!facts.authorization) return 'session';
    if (facts.session || facts.agent) throw new CredentialPolicyError('MIXED_CREDENTIALS');
    return 'apiToken';
  }

  requireRoute(policy: ApiTokenRoutePolicy | undefined, identity?: string): Exclude<ApiTokenRoutePolicy, { mode: 'deny' }> {
    if (this.enabled && policy?.mode === 'billing-mutation') {
      const operation = Object.hasOwn(API_TOKEN_BILLING_MUTATION_OPERATIONS, policy.operation)
        ? API_TOKEN_BILLING_MUTATION_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'recovery'
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== 'billing:manage') {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'billing-handoff') {
      const operation = Object.hasOwn(API_TOKEN_BILLING_HANDOFF_OPERATIONS, policy.operation)
        ? API_TOKEN_BILLING_HANDOFF_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'recovery'
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== 'billing:manage') {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'billing-read') {
      const operation = Object.hasOwn(API_TOKEN_BILLING_READ_OPERATIONS, policy.operation)
        ? API_TOKEN_BILLING_READ_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'recovery'
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== 'billing:read') {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'publishing-page') {
      const operation = Object.hasOwn(API_TOKEN_PUBLISHING_PAGE_OPERATIONS, policy.operation)
        ? API_TOKEN_PUBLISHING_PAGE_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'strict' || policy.humanProof !== 'not-required'
        || !Array.isArray(policy.scopes) || policy.scopes.length !== operation.scopes.length
        || operation.scopes.some((scope, index) => policy.scopes[index] !== scope)
        || !Object.hasOwn(policy, 'permission') || JSON.stringify(policy.permission) !== JSON.stringify(operation.permission)) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'publishing-account') {
      const operation = Object.hasOwn(API_TOKEN_PUBLISHING_ACCOUNT_OPERATIONS, policy.operation)
        ? API_TOKEN_PUBLISHING_ACCOUNT_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'strict' || policy.humanProof !== operation.humanProof
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== operation.scope
        || !Object.hasOwn(policy, 'permission') || policy.permission !== null) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'platform') {
      const operation = Object.hasOwn(API_TOKEN_PLATFORM_OPERATIONS, policy.operation)
        ? API_TOKEN_PLATFORM_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'platform' || policy.humanProof !== operation.humanProof
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== operation.scope
        || !Object.hasOwn(policy, 'permission') || policy.permission !== null) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'token-management') {
      const operation = Object.hasOwn(API_TOKEN_MANAGEMENT_OPERATIONS, policy.operation)
        ? API_TOKEN_MANAGEMENT_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'cleanup' || !Array.isArray(policy.scopes)
        || policy.scopes.length !== (operation.scope === null ? 0 : 1)
        || (operation.scope !== null && policy.scopes[0] !== operation.scope)) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'account-session') {
      const operation = Object.hasOwn(API_TOKEN_ACCOUNT_SESSION_OPERATIONS, policy.operation)
        ? API_TOKEN_ACCOUNT_SESSION_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'cleanup'
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== operation.scope) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'action-proof') {
      const operation = Object.hasOwn(API_TOKEN_ACTION_PROOF_STATUS_OPERATIONS, policy.operation)
        ? API_TOKEN_ACTION_PROOF_STATUS_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'cleanup'
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 0) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'account-organizations') {
      const operation = Object.hasOwn(API_TOKEN_ACCOUNT_ORGANIZATION_OPERATIONS, policy.operation)
        ? API_TOKEN_ACCOUNT_ORGANIZATION_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'source-delegated'
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== operation.scope) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'organization-mutation') {
      const operation = Object.hasOwn(API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS, policy.operation)
        ? API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== operation.billing || policy.humanProof !== operation.humanProof
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== operation.scope
        || !Object.hasOwn(policy, 'permission') || JSON.stringify(policy.permission) !== JSON.stringify(operation.permission)) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && policy?.mode === 'account-read') {
      const operation = Object.hasOwn(API_TOKEN_ACCOUNT_READ_OPERATIONS, policy.operation)
        ? API_TOKEN_ACCOUNT_READ_OPERATIONS[policy.operation] : null;
      if (!operation || operation.identity !== identity || policy.billing !== 'source-delegated'
        || !Array.isArray(policy.scopes) || policy.scopes.length !== 1 || policy.scopes[0] !== operation.scope) {
        throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      }
      return policy;
    }
    if (this.enabled && (policy?.mode === 'principal-metadata' || policy?.mode === 'organization-read')) {
      const operation = Object.hasOwn(API_TOKEN_READ_OPERATIONS, policy.operation) ? API_TOKEN_READ_OPERATIONS[policy.operation] : null;
      const principal = policy.mode === 'principal-metadata';
      if (!operation || operation.identity !== identity || principal !== (policy.operation === 'principal.get')
        || policy.billing !== (principal ? 'metadata' : 'source-delegated')
        || !Array.isArray(policy.scopes) || policy.scopes.length !== (principal ? 0 : 1)
        || (!principal && policy.scopes[0] !== operation.scope)) throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
      return policy;
    }
    if (!this.enabled || policy?.mode !== 'workspace' || policy.billing !== 'strict'
      || !Array.isArray(policy.scopes) || policy.scopes.length === 0
      || !policy.scopes.every(scope => WORKSPACE_SCOPES.has(scope))
      || new Set(policy.scopes).size !== policy.scopes.length
      || !Object.hasOwn(policy, 'permission')
      || (policy.humanProof !== 'not-required' && policy.humanProof !== 'required')) {
      throw new CredentialPolicyError('AUTH_METHOD_NOT_ALLOWED');
    }
    // J/4.2 (§5.1): proof is decided AFTER credential, scope, static role,
    // strict billing and validation, by the boundary's proof gate. A PAT, a
    // scope or a session-like object still never stands in for the proof:
    // authorize() marks the context proofRequired and no handler accepts it
    // until the gate has redeemed an action proof.
    return policy;
  }

  async authorize(raw: unknown, policy: ApiTokenRoutePolicy | undefined, identity?: string): Promise<AnyAuthorizedApiTokenContext> {
    const allowed = this.requireRoute(policy, identity);
    if (!this.principal) throw new ApiTokenAuthenticationError('AUTH_CHECK_UNAVAILABLE');
    const context = await this.principal.resolve(raw);
    if (!allowed.scopes.every(scope => context.principal.scopes.includes(scope))) {
      throw new CredentialPolicyError('INSUFFICIENT_SCOPE');
    }
    // K/1 decision 25: the live platform predicate runs here, after B/3
    // resolution and the scope check, before any proof marking, gate,
    // budget, event or handler. Any recognized workspace role suffices and
    // no workspace billing gate applies (decision 2); the context carries
    // only the literal `platform` exemption, never billing authorization.
    if (allowed.mode === 'platform') {
      this.requirePermission(context, null);
      if (!isTokenPlatformAdmin(context, allowed.scopes[0])) throw new CredentialPolicyError('FORBIDDEN');
      // K/1b: a proof-required platform mutation is marked only after the
      // predicate, so a demoted token never reaches the gate (decision 25).
      return Object.freeze({ ...context, authorizationMode: allowed.mode, operation: allowed.operation, billingExemption: 'platform' as const,
        ...(allowed.humanProof === 'required' ? { proofRequired: true as const } : {}) });
    }
    if (allowed.mode === 'billing-read' || allowed.mode === 'billing-handoff' || allowed.mode === 'billing-mutation') this.requirePermission(context, { organization: ['update'] });
    if (allowed.mode === 'billing-mutation') return Object.freeze({ ...context, authorizationMode: allowed.mode, operation: allowed.operation });
    if (allowed.mode === 'billing-handoff') return Object.freeze({ ...context, authorizationMode: allowed.mode, operation: allowed.operation });
    // Cleanup exception: no billing call and a false-billing context, so it can
    // never satisfy authenticate() or any other workspace/account route.
    if (allowed.mode === 'token-management') return Object.freeze({ ...context, authorizationMode: allowed.mode, operation: allowed.operation });
    // J/2: the same literal cleanup exception and false-billing context.
    if (allowed.mode === 'account-session') return Object.freeze({ ...context, authorizationMode: allowed.mode, operation: allowed.operation });
    // Same literal cleanup exception: a false-billing context that no
    // workspace route or authenticate() accepts.
    if (allowed.mode === 'action-proof') return Object.freeze({ ...context, authorizationMode: allowed.mode, operation: allowed.operation });
    // F/3: source-delegated, so no billing call and a false-billing context
    // that only the F/3 middleware accepts, for its one bound operation.
    if (allowed.mode === 'account-organizations') return Object.freeze({ ...context, authorizationMode: allowed.mode, operation: allowed.operation });
    // F/2: the static permission first, then the operation's billing literal.
    // A source-delegated context is never billing-authorized and is accepted
    // only by the F/2 PAT-only middleware for its one bound operation; a
    // strict one is exactly a workspace decision (requireRoute already bound
    // the route identity). A proof-required operation is marked here, so it
    // can never reach a handler without a redeemed J/4 proof.
    if (allowed.mode === 'organization-mutation') {
      this.requirePermission(context, allowed.permission);
      const proof = allowed.humanProof === 'required' ? { proofRequired: true as const } : {};
      // The deletion's evidence decision belongs to its own use case (the
      // PAT-only group's pre-gate check and the deletion transaction).
      if (allowed.billing === 'source-delegated' || allowed.billing === 'deletion-evidence') {
        return Object.freeze({ ...context, authorizationMode: allowed.mode, operation: allowed.operation, ...proof });
      }
      if (!this.billing) throw new RequestBillingError('BILLING_CHECK_UNAVAILABLE');
      return this.billing.requireWorkspaceAccess({ ...context, ...proof });
    }
    if (allowed.mode !== 'workspace' && allowed.mode !== 'publishing-page' && allowed.mode !== 'publishing-account') {
      return Object.freeze({ ...context, authorizationMode: allowed.mode });
    }
    // Publishing-page and publishing-account policies differ from a workspace
    // policy only in their closed, route-bound account grants: role and
    // billing stay strict, as for the session handlers' authenticate().
    this.requirePermission(context, allowed.permission);
    if (!this.billing) throw new RequestBillingError('BILLING_CHECK_UNAVAILABLE');
    if ((allowed.mode === 'workspace' || allowed.mode === 'publishing-account') && allowed.humanProof === 'required') {
      return this.billing.requireWorkspaceAccess({ ...context, proofRequired: true as const });
    }
    return this.billing.requireWorkspaceAccess(context);
  }

  requirePermission(context: ApiTokenIdentityContext | AuthorizedApiTokenContext, permission: RoutePermission | null) {
    const role = roles[context.member.role];
    if (!role || (permission && !role.authorize(permission as never).success)) {
      throw new CredentialPolicyError('FORBIDDEN');
    }
  }
}
