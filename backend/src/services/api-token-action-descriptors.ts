import { roles } from "@filestor/shared/permissions";
import { API_TOKEN_ACTION_OPERATIONS } from "./api-token-action-proof-ports";
import type {
  ApiTokenAccountActionOperation, ApiTokenActionBinding, ApiTokenActionCanonicalInput, ApiTokenActionDescriptor,
  ApiTokenActionDisplayFactsQuery, ApiTokenActionImpactQuery, ApiTokenActionLiveFacts, ApiTokenActionOperation,
  ApiTokenActionTargetQuery, ApiTokenInvitationActionOperation, ApiTokenOrganizationActionOperation, ApiTokenPlatformActionOperation,
} from "./api-token-action-proof-ports";
import type { RoutePermission } from "./api-token-access-policy.service";
import type { ApiTokenPlatformBudgetAction } from "./api-token-rate-budget.service";
import { isActiveBan } from "./identity-policy";
import { effectiveReleaseChannel } from "../utils/agent-release-input";
import { acceptedRetentionDays } from "../utils/platform-audit-values";
import type { PlatformScope } from "../security";

/** Elysia's validated, normalized route input as the gate sees it in
 *  onBeforeHandle (§4.2): unknown body members are already dropped. */
export interface ApiTokenWorkspaceActionInput {
  readonly params: unknown;
  readonly query: unknown;
  readonly body: unknown;
}

/** A J/4.2 workspace descriptor: the J/4.1 contract plus the exact Elysia
 *  route registration it adopts and the static permission its live-authority
 *  predicate re-evaluates (the route policy's own permission, census-checked). */
export interface ApiTokenWorkspaceActionDescriptor extends ApiTokenActionDescriptor<ApiTokenWorkspaceActionInput> {
  /** `${method} ${matched Elysia route}`, e.g. `POST /api/roots/`. */
  readonly routeKey: string;
  readonly permission: RoutePermission;
  /** True when the projection binds a request body (the route declares a body
   *  schema); a params-only route's gate must never read the body. */
  readonly bindsBody: boolean;
}

class ActionInputMismatch extends Error {}
type Field = { readonly kind: "string" | "boolean" | "number"; readonly required: boolean; readonly nullable?: true };
const required = (kind: Field["kind"]): Field => ({ kind, required: true });
const optional = (kind: Field["kind"]): Field => ({ kind, required: false });
/** J/4.6: an optional member whose validated value may also be `null`. Absent,
 *  `null` and `""` stay distinct digests (§4.3). */
const optionalNullable = (kind: Field["kind"]): Field => ({ kind, required: false, nullable: true });
type Picked = string | boolean | number | null;

/** Explicit projection of a validated record: only the declared members, an
 *  omitted optional member stays absent (never `null`), a `null` survives only
 *  for a declared nullable member, and a type mismatch fails closed rather
 *  than digesting something the handler would not see. */
function pick(source: unknown, fields: Readonly<Record<string, Field>>): Record<string, Picked> {
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new ActionInputMismatch();
  const record = source as Record<string, unknown>, out: Record<string, Picked> = {};
  for (const [key, field] of Object.entries(fields)) {
    const value = Object.hasOwn(record, key) ? record[key] : undefined;
    if (value === undefined) { if (field.required) throw new ActionInputMismatch(); continue; }
    if (value === null && field.nullable === true) { out[key] = null; continue; }
    if (typeof value !== field.kind) throw new ActionInputMismatch();
    out[key] = value as string | boolean | number;
  }
  return out;
}
const text = (value: Picked | undefined): string => {
  if (typeof value !== "string") throw new ActionInputMismatch();
  return value;
};

const ROOTS_MANAGE: RoutePermission = Object.freeze({ roots: Object.freeze(["manage"]) }) as RoutePermission;
const MEMBER_CREATE: RoutePermission = Object.freeze({ member: Object.freeze(["create"]) }) as RoutePermission;

/** §4.5: no active ban on the locked owner row; the exact member binding
 *  with a recognized role; and that role authorizes the route's static
 *  permission. The lock transaction has already matched the member's ID,
 *  user and workspace to the token binding. Role, scope and billing are never
 *  frozen at approval: this is re-evaluated at redemption. */
function liveAuthority(permission: RoutePermission) {
  return (facts: ApiTokenActionLiveFacts): boolean => {
    if (!facts?.owner || !facts.member || isActiveBan(facts.owner, new Date())) return false;
    if (facts.member.userId !== facts.owner.id || !Object.hasOwn(roles, facts.member.role)) return false;
    const role = roles[facts.member.role as keyof typeof roles];
    return role.authorize(permission as never).success === true;
  };
}

type Spec = {
  operationId: ApiTokenActionOperation;
  routeKey: string;
  permission: RoutePermission;
  params?: Readonly<Record<string, Field>>;
  body?: Readonly<Record<string, Field>>;
  targets: (input: { params: Record<string, Picked>; body: Record<string, Picked> }) => ApiTokenActionTargetQuery[];
  impact?: (params: Record<string, Picked>, binding: ApiTokenActionBinding) => ApiTokenActionImpactQuery;
};

function descriptor(spec: Spec): ApiTokenWorkspaceActionDescriptor {
  const operation = API_TOKEN_ACTION_OPERATIONS[spec.operationId];
  const read = (input: ApiTokenWorkspaceActionInput) => ({
    params: spec.params ? pick(input?.params, spec.params) : {},
    body: spec.body ? pick(input?.body, spec.body) : {},
  });
  return Object.freeze({
    operationId: spec.operationId,
    route: operation.identity,
    routeKey: spec.routeKey,
    permission: spec.permission,
    bindsBody: spec.body !== undefined,
    selfDestructive: false,
    // Only the route's declared params/body are bound. No adopted route
    // declares a query, so a query string is never digested (and never read
    // as a proof reference).
    project(input: ApiTokenWorkspaceActionInput): ApiTokenActionCanonicalInput {
      const { params, body } = read(input);
      return { ...(spec.params ? { params } : {}), ...(spec.body ? { body } : {}) };
    },
    targets: (input: ApiTokenWorkspaceActionInput) => spec.targets(read(input)),
    liveAuthority: liveAuthority(spec.permission),
    impact(input: ApiTokenWorkspaceActionInput, binding: ApiTokenActionBinding): ApiTokenActionImpactQuery | null {
      return spec.impact ? spec.impact(read(input).params, binding) : null;
    },
    // Workspace displays read no display-only facts (J/4.6 decision 45).
    displayFacts: () => null,
  });
}

const id = Object.freeze({ id: required("string") });
const root = (rootId: string): ApiTokenActionTargetQuery => ({ kind: "root", id: rootId });
const agent = (agentId: string): ApiTokenActionTargetQuery => ({ kind: "agent", id: agentId });
const group = (groupId: string): ApiTokenActionTargetQuery => ({ kind: "group", id: groupId });

/** The 13 §6.1 workspace descriptors. Their route policies, scopes and role
 *  thresholds are unchanged; only the gate's behavior changes. None is
 *  self-destructive (§5.5). */
export const API_TOKEN_WORKSPACE_ACTION_DESCRIPTORS: readonly ApiTokenWorkspaceActionDescriptor[] = Object.freeze([
  descriptor({ operationId: "roots.create", routeKey: "POST /api/roots/", permission: ROOTS_MANAGE,
    // The whole validated body is digested, secrets included: the digest is
    // keyed and the caller re-sends the secret at redemption (T8). Nothing
    // here is persisted except through the secret-free display projector.
    body: { name: required("string"), provider: required("string"), bucket: optional("string"), endpoint: optional("string"),
      region: optional("string"), accessKeyId: optional("string"), secretAccessKey: optional("string"), prefix: optional("string"),
      agentId: optional("string"), agentRootPath: optional("string") },
    targets: ({ body }) => body.agentId !== undefined ? [agent(text(body.agentId))] : [] }),
  descriptor({ operationId: "roots.delete", routeKey: "DELETE /api/roots/:id", permission: ROOTS_MANAGE, params: id,
    targets: ({ params }) => [root(text(params.id))],
    impact: (params, binding) => ({ kind: "root-cascade", organizationId: binding.organizationId, rootId: text(params.id) }) }),
  descriptor({ operationId: "roots.updateReadMode", routeKey: "PATCH /api/roots/:id", permission: ROOTS_MANAGE, params: id,
    body: { readMode: required("string") }, targets: ({ params }) => [root(text(params.id))] }),
  descriptor({ operationId: "roots.updateVersioning", routeKey: "PATCH /api/roots/:id/versioning", permission: ROOTS_MANAGE, params: id,
    body: { enabled: required("boolean") }, targets: ({ params }) => [root(text(params.id))] }),
  descriptor({ operationId: "agents.create", routeKey: "POST /api/agents/", permission: ROOTS_MANAGE,
    body: { name: required("string"), tunnelHostname: required("string") }, targets: () => [] }),
  descriptor({ operationId: "agents.delete", routeKey: "DELETE /api/agents/:id", permission: ROOTS_MANAGE, params: id,
    targets: ({ params }) => [agent(text(params.id))],
    impact: (params, binding) => ({ kind: "agent-roots", organizationId: binding.organizationId, agentId: text(params.id) }) }),
  descriptor({ operationId: "agents.setTunnel", routeKey: "PUT /api/agents/:id/tunnel", permission: ROOTS_MANAGE, params: id,
    body: { action: required("string"), hostname: optional("string") }, targets: ({ params }) => [agent(text(params.id))] }),
  descriptor({ operationId: "groups.delete", routeKey: "DELETE /api/groups/:id", permission: MEMBER_CREATE, params: id,
    targets: ({ params }) => [group(text(params.id))],
    impact: (params, binding) => ({ kind: "group-cascade", organizationId: binding.organizationId, groupId: text(params.id) }) }),
  descriptor({ operationId: "groups.addMember", routeKey: "POST /api/groups/:id/members", permission: MEMBER_CREATE, params: id,
    body: { userId: required("string") },
    targets: ({ params, body }) => [group(text(params.id)), { kind: "member", userId: text(body.userId) }] }),
  descriptor({ operationId: "groups.removeMember", routeKey: "DELETE /api/groups/:id/members/:userId", permission: MEMBER_CREATE,
    params: { id: required("string"), userId: required("string") },
    targets: ({ params }) => [group(text(params.id)), { kind: "member", userId: text(params.userId) }] }),
  descriptor({ operationId: "groups.grantAcl", routeKey: "PUT /api/groups/:id/acl", permission: MEMBER_CREATE, params: id,
    body: { rootId: required("string"), permission: optional("string"), path: optional("string") },
    targets: ({ params, body }) => [group(text(params.id)), root(text(body.rootId))] }),
  descriptor({ operationId: "groups.revokeAcl", routeKey: "DELETE /api/groups/:id/acl", permission: MEMBER_CREATE, params: id,
    body: { rootId: required("string"), path: optional("string") },
    targets: ({ params, body }) => [group(text(params.id)), root(text(body.rootId))] }),
]);

/** A J/4.6 account-scope descriptor (docs/design/api-token-account-action-descriptors.md):
 *  the target is the token user's own global publishing profile, never a
 *  workspace object. It keeps the full token, user, workspace and member
 *  binding (decision 31), checks no workspace permission (decision 32) and
 *  binds the reviewed pre-state as its impact fingerprint (decision 34). */
export interface ApiTokenAccountActionDescriptor extends ApiTokenActionDescriptor<ApiTokenWorkspaceActionInput> {
  readonly operationId: ApiTokenAccountActionOperation;
  readonly routeKey: string;
  /** Equal to the `publishing-account` route policy's (census-checked). */
  readonly permission: null;
  readonly bindsBody: true;
  displayFacts(input: ApiTokenWorkspaceActionInput, binding: ApiTokenActionBinding): ApiTokenActionDisplayFactsQuery;
}

/** §4.2 (decision 32), over the freshly locked owner and member rows: no
 *  active ban, the exact member's user is the owner, and a recognized role.
 *  No workspace permission: the account grant is the user's own authority. */
function accountLiveAuthority(facts: ApiTokenActionLiveFacts): boolean {
  if (!facts?.owner || !facts.member || isActiveBan(facts.owner, new Date())) return false;
  return facts.member.userId === facts.owner.id && Object.hasOwn(roles, facts.member.role);
}

function accountDescriptor(spec: {
  operationId: ApiTokenAccountActionOperation; routeKey: string; body: Readonly<Record<string, Field>>;
  impact: "account-handle" | "account-domain";
}): ApiTokenAccountActionDescriptor {
  const operation = API_TOKEN_ACTION_OPERATIONS[spec.operationId];
  return Object.freeze({
    operationId: spec.operationId,
    route: operation.identity,
    routeKey: spec.routeKey,
    permission: null,
    bindsBody: true as const,
    selfDestructive: false,
    // The validated body exactly as the handler receives it (§4.3).
    project: (input: ApiTokenWorkspaceActionInput): ApiTokenActionCanonicalInput => ({ body: pick(input?.body, spec.body) }),
    targets: () => [],
    liveAuthority: accountLiveAuthority,
    // Confined to the binding's own user (TA5); validImpact re-checks it.
    impact: (_input: ApiTokenWorkspaceActionInput, binding: ApiTokenActionBinding): ApiTokenActionImpactQuery =>
      ({ kind: spec.impact, organizationId: binding.organizationId, userId: binding.userId }),
    displayFacts: (_input: ApiTokenWorkspaceActionInput, binding: ApiTokenActionBinding): ApiTokenActionDisplayFactsQuery =>
      ({ kind: "own-publishing", userId: binding.userId }),
  });
}

/** The two J/4.6 account-scope descriptors. Neither is self-destructive. */
export const API_TOKEN_ACCOUNT_ACTION_DESCRIPTORS: readonly ApiTokenAccountActionDescriptor[] = Object.freeze([
  accountDescriptor({ operationId: "publish.handle.update", routeKey: "PUT /api/publish/profile",
    body: { slug: required("string") }, impact: "account-handle" }),
  accountDescriptor({ operationId: "publish.domain.update", routeKey: "PUT /api/publish/domain",
    body: { domain: optionalNullable("string") }, impact: "account-domain" }),
]);

/** A K/1b platform-scope descriptor (docs/design/api-token-platform-authority.md
 *  §6.2–§6.4): the target is Filestor's global release catalog or audit
 *  retention setting, never a workspace object. It keeps the full token,
 *  user, workspace and member binding (J/4.6 decision 31), checks no
 *  workspace permission, re-evaluates the stored `appRole` under the owner
 *  lock (decision 11), binds the reviewed pre-state as its impact
 *  fingerprint (decisions 7, 9 and 10) and charges its own execution budget
 *  in the redemption transaction (decision 15). */
export interface ApiTokenPlatformActionDescriptor extends ApiTokenActionDescriptor<ApiTokenWorkspaceActionInput> {
  readonly operationId: ApiTokenPlatformActionOperation;
  readonly routeKey: string;
  /** Equal to the `platform` route policy's (census-checked). */
  readonly permission: null;
  readonly scope: PlatformScope;
  readonly bindsBody: boolean;
  readonly executionBudget: ApiTokenPlatformBudgetAction;
  displayFacts(input: ApiTokenWorkspaceActionInput, binding: ApiTokenActionBinding): ApiTokenActionDisplayFactsQuery | null;
}

/** §6.2 live-authority predicate, over the freshly locked owner and member
 *  rows at redemption: no active ban; the exact member with a recognized
 *  role; and the STORED `appRole = 'app_admin'` (no env fallback, never a
 *  session fact). No workspace permission. */
export function platformLiveAuthority(facts: ApiTokenActionLiveFacts): boolean {
  if (!facts?.owner || !facts.member || isActiveBan(facts.owner, new Date())) return false;
  return facts.member.userId === facts.owner.id && Object.hasOwn(roles, facts.member.role) && facts.owner.appRole === "app_admin";
}

const RELEASE_BODY = Object.freeze({ version: required("string"), channel: optional("string"), os: required("string"), arch: required("string"),
  url: required("string"), sha256: required("string"), ed25519Signature: required("string"), mandatory: optional("boolean"),
  releaseNotes: optional("string") });

function platformDescriptor(spec: {
  operationId: ApiTokenPlatformActionOperation; routeKey: string; scope: PlatformScope; executionBudget: ApiTokenPlatformBudgetAction;
  params?: Readonly<Record<string, Field>>; body?: Readonly<Record<string, Field>>;
  impact: (input: { params: Record<string, Picked>; body: Record<string, Picked> }, binding: ApiTokenActionBinding) => ApiTokenActionImpactQuery;
  displayFacts?: (input: { params: Record<string, Picked>; body: Record<string, Picked> }) => ApiTokenActionDisplayFactsQuery | null;
}): ApiTokenPlatformActionDescriptor {
  const operation = API_TOKEN_ACTION_OPERATIONS[spec.operationId];
  const read = (input: ApiTokenWorkspaceActionInput) => ({
    params: spec.params ? pick(input?.params, spec.params) : {},
    body: spec.body ? pick(input?.body, spec.body) : {},
  });
  return Object.freeze({
    operationId: spec.operationId,
    route: operation.identity,
    routeKey: spec.routeKey,
    permission: null,
    scope: spec.scope,
    bindsBody: spec.body !== undefined,
    selfDestructive: false,
    executionBudget: spec.executionBudget,
    // The validated params or body exactly as the handler receives them,
    // absent optionals left absent (§6.2): an uppercase sha256 re-sent in
    // lower case is a different digest.
    project(input: ApiTokenWorkspaceActionInput): ApiTokenActionCanonicalInput {
      const { params, body } = read(input);
      return { ...(spec.params ? { params } : {}), ...(spec.body ? { body } : {}) };
    },
    targets: () => [],
    liveAuthority: platformLiveAuthority,
    impact: (input: ApiTokenWorkspaceActionInput, binding: ApiTokenActionBinding): ApiTokenActionImpactQuery => spec.impact(read(input), binding),
    displayFacts: (input: ApiTokenWorkspaceActionInput): ApiTokenActionDisplayFactsQuery | null => spec.displayFacts?.(read(input)) ?? null,
  });
}

/** The three K/1b platform-scope descriptors. None is self-destructive (§6.4). */
export const API_TOKEN_PLATFORM_ACTION_DESCRIPTORS: readonly ApiTokenPlatformActionDescriptor[] = Object.freeze([
  // Publish binds the effective tuple's release set and the hash-reuse set
  // (decision 7). The hash is lowercased exactly as the handler stores and
  // compares it; only the digest keeps the raw spelling.
  platformDescriptor({ operationId: "agentReleases.publish", routeKey: "POST /api/agent-releases/", scope: "platform:releases:manage",
    executionBudget: "platform_release_publish", body: RELEASE_BODY,
    impact: ({ body }, binding) => ({ kind: "platform-release-tuple", organizationId: binding.organizationId,
      channel: effectiveReleaseChannel(body.channel === undefined ? undefined : text(body.channel)), os: text(body.os), arch: text(body.arch),
      sha256: text(body.sha256).toLowerCase() }) }),
  // Delete binds the reviewed row by ID and its tuple (decision 9). No body
  // is read (params-only gate).
  platformDescriptor({ operationId: "agentReleases.delete", routeKey: "DELETE /api/agent-releases/:id", scope: "platform:releases:manage",
    executionBudget: "platform_release_delete", params: id,
    impact: ({ params }, binding) => ({ kind: "platform-release-target", organizationId: binding.organizationId, releaseId: text(params.id) }) }),
  // Retention binds the stored raw value (decision 10). The unbound counts
  // are read through the display-facts channel for an acceptable value
  // (decision 20); the projector renders them only when the bound change
  // makes history prunable and the observed value equals the bound one.
  platformDescriptor({ operationId: "audit.updateRetention", routeKey: "PATCH /api/admin/audit-settings", scope: "platform:audit:manage",
    executionBudget: "platform_audit_settings", body: Object.freeze({ retentionDays: required("number") }),
    impact: (_input, binding) => ({ kind: "platform-retention", organizationId: binding.organizationId }),
    displayFacts: ({ body }) => {
      const to = acceptedRetentionDays(body.retentionDays);
      return to === null ? null : { kind: "platform-retention", cutoffDays: to };
    } }),
]);

/** An F/2b bound-organization descriptor (docs/design/api-token-organization-mutations.md
 *  §§6–7): the target is the token's bound organization or one of its member
 *  rows. It keeps the full token, user, workspace and member binding, and its
 *  live-authority predicate re-evaluates the operation's exact role rule on
 *  the rows the redemption locked. */
export interface ApiTokenOrganizationActionDescriptor extends ApiTokenActionDescriptor<ApiTokenWorkspaceActionInput> {
  readonly operationId: ApiTokenOrganizationActionOperation;
  readonly routeKey: string;
  /** Equal to the `organization-mutation` route policy's (census-checked). */
  readonly permission: RoutePermission;
  readonly bindsBody: boolean;
}

const ORGANIZATION_UPDATE: RoutePermission = Object.freeze({ organization: Object.freeze(["update"]) }) as RoutePermission;
const ORGANIZATION_DELETE: RoutePermission = Object.freeze({ organization: Object.freeze(["delete"]) }) as RoutePermission;

/** §6: the transfer is the current owner's alone (the session route's
 *  `isOwnerRole`), so the predicate is the exact `owner` role on the locked
 *  member row, beyond the route's static `organization:update`. */
function ownerLiveAuthority(facts: ApiTokenActionLiveFacts): boolean {
  if (!facts?.owner || !facts.member || isActiveBan(facts.owner, new Date())) return false;
  return facts.member.userId === facts.owner.id && facts.member.role === "owner";
}

/** The two F/2b descriptors. Only the deletion is self-destructive (§5.5):
 *  its cascade removes the presenting token. */
export const API_TOKEN_ORGANIZATION_ACTION_DESCRIPTORS: readonly ApiTokenOrganizationActionDescriptor[] = Object.freeze([
  Object.freeze({
    operationId: "organization.transferOwnership" as const,
    route: API_TOKEN_ACTION_OPERATIONS["organization.transferOwnership"].identity,
    routeKey: "POST /api/organization/transfer-ownership",
    permission: ORGANIZATION_UPDATE,
    bindsBody: true,
    selfDestructive: false,
    // Only the target member ID. A PAT body never carries `password` (the
    // route refuses it before validation), so nothing secret is digested.
    project: (input: ApiTokenWorkspaceActionInput): ApiTokenActionCanonicalInput => ({ body: pick(input?.body, { memberId: required("string") }) }),
    targets: (input: ApiTokenWorkspaceActionInput): ApiTokenActionTargetQuery[] =>
      [{ kind: "membership", memberId: text(pick(input?.body, { memberId: required("string") }).memberId) }],
    liveAuthority: ownerLiveAuthority,
    impact: () => null,
    displayFacts: () => null,
  }),
  Object.freeze({
    operationId: "organization.bound.delete" as const,
    route: API_TOKEN_ACTION_OPERATIONS["organization.bound.delete"].identity,
    routeKey: "DELETE /api/organization",
    permission: ORGANIZATION_DELETE,
    bindsBody: false,
    selfDestructive: true,
    // No params, query or body: the digest still binds the operation, the
    // route and the full token, user, organization and member binding.
    project: (): ApiTokenActionCanonicalInput => ({}),
    targets: (): ApiTokenActionTargetQuery[] => [],
    liveAuthority: liveAuthority(ORGANIZATION_DELETE),
    impact: (_input: ApiTokenWorkspaceActionInput, binding: ApiTokenActionBinding): ApiTokenActionImpactQuery =>
      ({ kind: "organization-cascade", organizationId: binding.organizationId }),
    displayFacts: () => null,
  }),
]);

/** A G/1 invitation descriptor (docs/design/api-token-invitations-membership.md
 *  §6): the target is the token's bound organization; the invitee is not a
 *  member, so there is no target row. The full token, user, workspace and
 *  member binding is kept, and the live-authority predicate re-evaluates the
 *  route's static permission on the rows the redemption locked. */
export interface ApiTokenInvitationActionDescriptor extends ApiTokenActionDescriptor<ApiTokenWorkspaceActionInput> {
  readonly operationId: ApiTokenInvitationActionOperation;
  readonly routeKey: string;
  /** Equal to the `organization-mutation` route policy's (census-checked). */
  readonly permission: RoutePermission;
  readonly bindsBody: boolean;
}

const INVITATION_CREATE: RoutePermission = Object.freeze({ invitation: Object.freeze(["create"]) }) as RoutePermission;

/** The one G/1 descriptor. The owner-invitation rule depends on the body and
 *  is re-decided under the create transaction's locks (§4.3). */
export const API_TOKEN_INVITATION_ACTION_DESCRIPTORS: readonly ApiTokenInvitationActionDescriptor[] = Object.freeze([
  Object.freeze({
    operationId: "organization.invitations.create" as const,
    route: API_TOKEN_ACTION_OPERATIONS["organization.invitations.create"].identity,
    routeKey: "POST /api/organization/invitations",
    permission: INVITATION_CREATE,
    bindsBody: true,
    selfDestructive: false,
    // The route's validated, lowercased body: exactly the address and role.
    project: (input: ApiTokenWorkspaceActionInput): ApiTokenActionCanonicalInput =>
      ({ body: pick(input?.body, { email: required("string"), role: required("string") }) }),
    targets: (): ApiTokenActionTargetQuery[] => [],
    liveAuthority: liveAuthority(INVITATION_CREATE),
    impact: () => null,
    displayFacts: () => null,
  }),
]);

export type ApiTokenAdoptedActionDescriptor = ApiTokenWorkspaceActionDescriptor | ApiTokenAccountActionDescriptor | ApiTokenPlatformActionDescriptor
  | ApiTokenOrganizationActionDescriptor | ApiTokenInvitationActionDescriptor;
/** The combined registry: one lookup covers every kind (gate, census and the
 *  approval page's `selfDestructive`). */
export const API_TOKEN_ACTION_DESCRIPTORS: readonly ApiTokenAdoptedActionDescriptor[] = Object.freeze([
  ...API_TOKEN_WORKSPACE_ACTION_DESCRIPTORS, ...API_TOKEN_ACCOUNT_ACTION_DESCRIPTORS, ...API_TOKEN_PLATFORM_ACTION_DESCRIPTORS,
  ...API_TOKEN_ORGANIZATION_ACTION_DESCRIPTORS, ...API_TOKEN_INVITATION_ACTION_DESCRIPTORS,
]);

const WORKSPACE_BY_ROUTE: ReadonlyMap<string, ApiTokenWorkspaceActionDescriptor> = new Map(API_TOKEN_WORKSPACE_ACTION_DESCRIPTORS.map(d => [d.routeKey, d]));
const BY_ROUTE: ReadonlyMap<string, ApiTokenAdoptedActionDescriptor> = new Map(API_TOKEN_ACTION_DESCRIPTORS.map(d => [d.routeKey, d]));

/** The workspace descriptor adopted by an exact matched route, or undefined. */
export function workspaceActionDescriptor(routeKey: string): ApiTokenWorkspaceActionDescriptor | undefined {
  return WORKSPACE_BY_ROUTE.get(routeKey);
}

/** The descriptor (workspace, account or platform) adopted by an exact matched route, or
 *  undefined. A proof-required route without one cannot be redeemed (fail
 *  closed). */
export function actionDescriptor(routeKey: string): ApiTokenAdoptedActionDescriptor | undefined {
  return BY_ROUTE.get(routeKey);
}
