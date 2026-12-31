/** Closed vocabulary from the reviewed design, not a list of enabled routes.
 *  A later mint policy must additionally check availability and live authority.
 *  Account/platform grants are explicit opt-in; none is a default grant. */
export const API_TOKEN_SCOPES = Object.freeze([
  "files:read", "files:write", "roots:read", "roots:manage",
  "groups:read", "groups:manage", "agents:read", "agents:manage",
  "search:reindex", "audit:read", "workspace:read",
  "shares:read", "shares:create", "links:revoke",
  "publishing:pages:read", "publishing:pages:create",
  "account:publishing:read", "account:publishing:manage",
  "billing:read", "billing:manage", "workspace:plan:manage",
  "organization:read", "organization:manage", "organization:delete",
  "members:read", "members:manage", "invitations:read", "invitations:manage",
  // I1 (docs/design/board-token-scopes.md): Board, decided by the live board tier.
  "boards:read", "boards:write", "boards:manage",
  "issues:read", "issues:write", "issues:manage",
  "context:read", "context:team:read",
  "account:profile:read", "account:profile:manage", "account:accounts:read",
  "account:sessions:read", "account:sessions:revoke",
  "account:tokens:read", "account:tokens:rename", "account:tokens:revoke",
  "account:organizations:read", "account:organizations:create",
  "account:invitations:read", "account:memberships:manage",
  "platform:releases:read", "platform:releases:manage",
  "platform:audit:read", "platform:audit:manage",
  "auth-admin:users:read", "auth-admin:users:manage", "auth-admin:roles:manage",
  "auth-admin:sessions:read", "auth-admin:sessions:revoke",
] as const);

export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

/** Intent admission, an admitted attempt, then completed-proof lifetime. */
const pendingMs = 600_000, proofMs = 300_000;
export const API_TOKEN_INTENT_LIMITS = Object.freeze({ pendingMs, proofMs,
  // Correlation is issued once: cover both fixed pending windows plus completed proof.
  // Transport retention never extends signed or primary authorization deadlines.
  cookieSeconds: (2 * pendingMs + proofMs) / 1000 });
const minimumTokenLifetimeMs = 60 * 60 * 1000;

/** Durations are elapsed milliseconds, not calendar-day arithmetic. The
 *  transactional active-token limit and default expiry are enforced in B/2. */
export const API_TOKEN_LIMITS = Object.freeze({
  minimumLifetimeMs: minimumTokenLifetimeMs,
  // Reserve both pending windows and the proof window before fixing expiry.
  minimumIntentLifetimeMs: minimumTokenLifetimeMs + 2 * API_TOKEN_INTENT_LIMITS.pendingMs + API_TOKEN_INTENT_LIMITS.proofMs,
  defaultLifetimeMs: 30 * 24 * 60 * 60 * 1000,
  maximumLifetimeMs: 90 * 24 * 60 * 60 * 1000,
  activePerMembership: 20,
  maximumNameCharacters: 80,
});

export interface ApiTokenMetadataDto {
  id: string; formatVersion: 1; name: string; organizationId: string; memberId: string;
  scopes: readonly ApiTokenScope[]; createdAt: string; expiresAt: string; revokedAt: string | null; lastUsedAt: string | null;
}
export interface ApiTokenListDto { items: ApiTokenMetadataDto[]; nextCursor: string | null; }
/** One-time output only; never put in query cache, URLs or persistent storage. */
export interface ApiTokenCreateDto { token: string; metadata: ApiTokenMetadataDto; }
export interface ApiTokenReviewDto { intentId: string; organizationId: string; name: string; scopes: readonly ApiTokenScope[];
  expiresAt: string; phase: "intent" | "oauth" | "mfa" | "verified"; proofExpiresAt: string | null; }
/** Selects the displayed flow; signed cookies and primary state remain authority. */
export interface ApiTokenCancelInput { intentId: string; }

/** Scope vocabulary is discovery, not authority. E can show every wider family
 * as staged while D/4 continues to check selected-org live role at admission
 * and mint. Human-proof-blocked agents:manage has no useful live subset yet. */
export const API_TOKEN_ISSUABLE_WORKSPACE_SCOPES = Object.freeze({
  "files:read": 0, "roots:read": 0, "agents:read": 0, "workspace:read": 0,
  "shares:read": 0, "links:revoke": 0, "organization:read": 0, "members:read": 0, "files:write": 1, "shares:create": 1,
  "roots:manage": 2, "groups:read": 2, "groups:manage": 2, "search:reindex": 2, "audit:read": 2, "billing:read": 2, "billing:manage": 2,
  // F/2b: proof-required deletion of the bound workspace (admin or owner, source parity).
  "organization:delete": 2,
  // H/1: page list/create also require the explicit account publishing grant below.
  "publishing:pages:read": 0, "publishing:pages:create": 1,
  // F/2a: bound-organization name/slug update (admin or owner) and the
  // owner-only local plan change. Live role is re-decided on every request.
  "organization:manage": 2, "workspace:plan:manage": 3,
  // G/1: the bound workspace's invitations. Reading is any member's (IDs
  // withheld below admin); creating (proof-required) and canceling are
  // admin or owner. Live role is re-decided on every request.
  "invitations:read": 0, "invitations:manage": 2,
  // I1a: Board reads; the services still decide the live board tier per request.
  "boards:read": 0,
  // I1b: issue, comment and image writes at the editor floor.
  "boards:write": 1,
  // I1c: Board management that changes no access, at the admin floor.
  "boards:manage": 2,
  "context:read": 0,
  "context:team:read": 0,
  "issues:read": 0, "issues:write": 1, "issues:manage": 2,
} satisfies Partial<Record<ApiTokenScope, number>>);
/** Reviewed account-boundary grants that issuance may admit. They act only on
 *  the token's own user, never infer authority from the workspace role, and
 *  need the UI's explicit unchecked account-section opt-in. Each family is
 *  added by the slice that implements its adapters (H/1: publishing; J/1:
 *  own profile and linked-account metadata reads; J/3: owned-token metadata,
 *  rename and revoke, never mint, reveal or un-revoke; F/3: own-account
 *  organization directory, and create with its slug check; F/2a: leaving
 *  one of the user's own memberships; J/2: own browser-session metadata and
 *  sign-out by session ID, never a session token). */
export const API_TOKEN_ISSUABLE_ACCOUNT_SCOPES = Object.freeze([
  "account:publishing:read", "account:publishing:manage",
  "account:profile:read", "account:accounts:read",
  "account:tokens:read", "account:tokens:rename", "account:tokens:revoke",
  "account:organizations:read", "account:organizations:create",
  // F/2a: leave one of the user's own memberships (transactional last owner).
  "account:memberships:manage",
  // J/2: own browser-session metadata and sign-out by session ID.
  "account:sessions:read", "account:sessions:revoke",
] as const satisfies readonly ApiTokenScope[]);
const issuableAccountScopes = new Set<string>(API_TOKEN_ISSUABLE_ACCOUNT_SCOPES);
/** K/1 (docs/design/api-token-platform-authority.md): the four Filestor
 *  platform grants, `P` in the K/1a CHECKs. A token carrying any of them
 *  carries only these (exclusivity, decision 4) and lives at most 7 days. */
export const API_TOKEN_PLATFORM_SCOPES = Object.freeze([
  "platform:releases:read", "platform:releases:manage", "platform:audit:read", "platform:audit:manage",
] as const satisfies readonly ApiTokenScope[]);
export type ApiTokenPlatformScope = (typeof API_TOKEN_PLATFORM_SCOPES)[number];
const platformScopes = new Set<string>(API_TOKEN_PLATFORM_SCOPES);
export const isApiTokenPlatformScope = (scope: unknown): scope is ApiTokenPlatformScope => typeof scope === "string" && platformScopes.has(scope);
/** K/1a platform grants that issuance may admit, separate from the workspace
 *  and account lists (decision 3). Never defaults; they need the UI's own
 *  unchecked platform-section opt-in, and issuance admits them only for a
 *  stored app_admin with enrolled MFA (live authority is still rechecked on
 *  every request by `isTokenPlatformAdmin`). */
export const API_TOKEN_ISSUABLE_PLATFORM_SCOPES = Object.freeze([...API_TOKEN_PLATFORM_SCOPES] as const);
const issuablePlatformScopes = new Set<string>(API_TOKEN_ISSUABLE_PLATFORM_SCOPES);
/** Decision 16: a token carrying a platform scope expires at most 7 days after
 *  creation, and 24 hours after it by default. The 1-hour minimum still holds. */
export const API_TOKEN_PLATFORM_LIMITS = Object.freeze({
  defaultLifetimeMs: 24 * 60 * 60 * 1000,
  maximumLifetimeMs: 7 * 24 * 60 * 60 * 1000,
});
export const API_TOKEN_SCOPE_CATALOG = Object.freeze(API_TOKEN_SCOPES.map(scope => Object.freeze({
  scope,
  boundary: scope.startsWith("account:") ? "account" as const : scope.startsWith("platform:") ? "platform" as const
    : scope.startsWith("auth-admin:") ? "auth-admin" as const : "workspace" as const,
  availability: Object.hasOwn(API_TOKEN_ISSUABLE_WORKSPACE_SCOPES, scope) || issuableAccountScopes.has(scope)
    || issuablePlatformScopes.has(scope) ? "implemented" as const : "staged" as const,
})));

/** J/4 action-proof request states. `pending`, `approving` and `approved` are
 *  open; the other five are terminal. A stored open state is overridden by the
 *  effective deadline rules (pending at admission, approved at proof, every
 *  open state at the hard deadline, dead approving after admission). */
export const API_TOKEN_ACTION_REQUEST_STATES = Object.freeze([
  "pending", "approving", "approved", "redeemed", "denied", "canceled", "expired", "invalid",
] as const);
export type ApiTokenActionRequestState = (typeof API_TOKEN_ACTION_REQUEST_STATES)[number];
export const API_TOKEN_ACTION_OPEN_STATES = Object.freeze(["pending", "approving", "approved"] as const);
export type ApiTokenActionOpenState = (typeof API_TOKEN_ACTION_OPEN_STATES)[number];

/** Fixed request lifetimes (decision 13). Admission reuses D/1's pending window,
 *  the hard deadline covers both pending windows plus proof, and terminal rows
 *  stay readable for the retention window after they finish (§4.6). */
export const API_TOKEN_ACTION_PROOF_LIMITS = Object.freeze({
  admissionMs: pendingMs,
  hardMs: 2 * pendingMs + proofMs,
  proofMs,
  retentionMs: 900_000,
  openPerToken: 5,
  openPerUser: 10,
  displayBytes: 2048,
});

/** Persisted closed workspace operation vocabulary (§6.1). Each operation is
 *  bound to its one exact route identity and to whether its descriptor
 *  declares an impact fingerprint. This is NOT a list of adopted routes: J/4.2
 *  supplies the descriptors and the gate. Both persisted CHECK vocabularies of
 *  migration 0041 are generated from this unchanged table, so later adopting
 *  slices add their own table and an appended CHECK branch instead. */
export const API_TOKEN_WORKSPACE_ACTION_OPERATIONS = Object.freeze({
  "roots.create": Object.freeze({ identity: "POST /api/roots", impact: false }),
  "roots.delete": Object.freeze({ identity: "DELETE /api/roots/:id", impact: true }),
  "roots.updateReadMode": Object.freeze({ identity: "PATCH /api/roots/:id", impact: false }),
  "roots.updateVersioning": Object.freeze({ identity: "PATCH /api/roots/:id/versioning", impact: false }),
  "agents.create": Object.freeze({ identity: "POST /api/agents", impact: false }),
  "agents.delete": Object.freeze({ identity: "DELETE /api/agents/:id", impact: true }),
  // Retired by SEC-18b (docs/design/security-agent-release-envelope.md §7):
  // the route and its descriptor are gone because the agent owns its update
  // policy. The entry stays because these vocabularies are persisted and
  // append-only (migrations 0041+); no request can be created for it.
  "agents.updatePolicy": Object.freeze({ identity: "PATCH /api/agents/:id", impact: false }),
  "agents.setTunnel": Object.freeze({ identity: "PUT /api/agents/:id/tunnel", impact: false }),
  "groups.delete": Object.freeze({ identity: "DELETE /api/groups/:id", impact: true }),
  "groups.addMember": Object.freeze({ identity: "POST /api/groups/:id/members", impact: false }),
  "groups.removeMember": Object.freeze({ identity: "DELETE /api/groups/:id/members/:userId", impact: false }),
  "groups.grantAcl": Object.freeze({ identity: "PUT /api/groups/:id/acl", impact: false }),
  "groups.revokeAcl": Object.freeze({ identity: "DELETE /api/groups/:id/acl", impact: false }),
} as const);
/** Operations kept in the persisted, append-only vocabularies above although
 *  no route or descriptor serves them any more. SEC-18b retired
 *  agents.updatePolicy: the agent owns its update policy
 *  (docs/design/security-agent-release-envelope.md §7). */
export const API_TOKEN_RETIRED_ACTION_OPERATIONS = Object.freeze(["agents.updatePolicy"] as const);

/** J/4.6 account-scope operations (docs/design/api-token-account-action-descriptors.md,
 *  decision 33): the token user's own global publishing profile. Both bind a
 *  reviewed pre-state, so both require an impact fingerprint. Migration 0044
 *  appends exactly this table to both persisted `operation_id` CHECKs. */
export const API_TOKEN_ACCOUNT_ACTION_OPERATIONS = Object.freeze({
  "publish.handle.update": Object.freeze({ identity: "PUT /api/publish/profile", impact: true }),
  "publish.domain.update": Object.freeze({ identity: "PUT /api/publish/domain", impact: true }),
} as const);
/** K/1b platform operations (docs/design/api-token-platform-authority.md
 *  §6.4, decision 18): the Filestor release catalog and the audit retention
 *  setting. Each binds a reviewed pre-state, so each requires an impact
 *  fingerprint. Migration 0046 appends exactly this table to both persisted
 *  `operation_id` CHECKs, and it is the vocabulary of the platform audit
 *  rows' `operation_id`. */
export const API_TOKEN_PLATFORM_ACTION_OPERATIONS = Object.freeze({
  "agentReleases.publish": Object.freeze({ identity: "POST /api/agent-releases", impact: true }),
  "agentReleases.delete": Object.freeze({ identity: "DELETE /api/agent-releases/:id", impact: true }),
  "audit.updateRetention": Object.freeze({ identity: "PATCH /api/admin/audit-settings", impact: true }),
} as const);
/** F/2b bound-organization operations (docs/design/api-token-organization-mutations.md
 *  §§6–7, §10). The ownership transfer binds no impact (no cascade; the member
 *  ID binds its user); the organization deletion binds the reviewed member and
 *  invitation set. Migration 0051 appends exactly this table to both persisted
 *  `operation_id` CHECKs. */
export const API_TOKEN_ORGANIZATION_ACTION_OPERATIONS = Object.freeze({
  "organization.transferOwnership": Object.freeze({ identity: "POST /api/organization/transfer-ownership", impact: false }),
  "organization.bound.delete": Object.freeze({ identity: "DELETE /api/organization", impact: true }),
} as const);
/** G/1 bound-organization invitation operations (docs/design/api-token-invitations-membership.md
 *  §6). Creating an invitation binds no impact. Migration 0054 appends exactly
 *  this table to both persisted `operation_id` CHECKs. */
export const API_TOKEN_INVITATION_ACTION_OPERATIONS = Object.freeze({
  "organization.invitations.create": Object.freeze({ identity: "POST /api/organization/invitations", impact: false }),
} as const);
/** The frozen union of the five vocabularies, for TypeScript and the DTO. */
export const API_TOKEN_ACTION_OPERATIONS = Object.freeze({
  ...API_TOKEN_WORKSPACE_ACTION_OPERATIONS, ...API_TOKEN_ACCOUNT_ACTION_OPERATIONS, ...API_TOKEN_PLATFORM_ACTION_OPERATIONS,
  ...API_TOKEN_ORGANIZATION_ACTION_OPERATIONS, ...API_TOKEN_INVITATION_ACTION_OPERATIONS,
});
export type ApiTokenWorkspaceActionOperation = keyof typeof API_TOKEN_WORKSPACE_ACTION_OPERATIONS;
export type ApiTokenAccountActionOperation = keyof typeof API_TOKEN_ACCOUNT_ACTION_OPERATIONS;
export type ApiTokenPlatformActionOperation = keyof typeof API_TOKEN_PLATFORM_ACTION_OPERATIONS;
export type ApiTokenOrganizationActionOperation = keyof typeof API_TOKEN_ORGANIZATION_ACTION_OPERATIONS;
export type ApiTokenInvitationActionOperation = keyof typeof API_TOKEN_INVITATION_ACTION_OPERATIONS;
export const isApiTokenOrganizationActionOperation = (value: unknown): value is ApiTokenOrganizationActionOperation =>
  typeof value === "string" && Object.hasOwn(API_TOKEN_ORGANIZATION_ACTION_OPERATIONS, value);
export const isApiTokenPlatformActionOperation = (value: unknown): value is ApiTokenPlatformActionOperation =>
  typeof value === "string" && Object.hasOwn(API_TOKEN_PLATFORM_ACTION_OPERATIONS, value);
export type ApiTokenActionOperation = keyof typeof API_TOKEN_ACTION_OPERATIONS;

/** J/4.2 redemption selector (§4.5). A request header only: never read from a
 *  query, body or cookie. It is a non-secret reference, not a bearer
 *  capability: it redeems only with the same PAT and an identical digest. */
export const API_TOKEN_ACTION_PROOF_HEADER = "x-filestor-action-proof";
/** Canonical 22-char action request reference (16 random bytes, base64url). */
export const API_TOKEN_ACTION_PROOF_ID_PATTERN = /^[A-Za-z0-9_-]{21}[AQgw]$/;
/** The one fixed, relative approval page shape (§5.2, §4.7). */
export const API_TOKEN_ACTION_APPROVAL_PATH_PATTERN = /^\/account\/approvals\/[A-Za-z0-9_-]{21}[AQgw]$/;
export const apiTokenActionApprovalPath = (id: string): string => `/account/approvals/${id}`;

/** `actionProof` member of a 403 ACTION_REAUTH_REQUIRED continuation and the
 *  PAT status reply (§5.2, §5.3). For `invalid` continuations every
 *  reference field is null, so unknown, foreign, other-token and mismatched
 *  references are indistinguishable. No digest, display or body value. */
export interface ApiTokenActionProofDto {
  readonly id: string | null;
  readonly state: ApiTokenActionRequestState;
  readonly operationId: ApiTokenActionOperation | null;
  readonly expiresAt: string | null;
  readonly approvalPath: string | null;
}

/** J/4.3 progress reply of the shared review URL for an approval flow
 *  (§4.7). `purpose` and `actionRequestId` come only from the signed flow; a
 *  mint flow keeps `ApiTokenReviewDto` unchanged (no `purpose` member). The
 *  review page navigates to `apiTokenActionApprovalPath(actionRequestId)`
 *  after checking `API_TOKEN_ACTION_PROOF_ID_PATTERN`. */
export interface ApiTokenActionReviewDto {
  readonly purpose: "action";
  readonly actionRequestId: string;
  readonly phase: "intent" | "oauth" | "mfa" | "verified";
  readonly proofExpiresAt: string | null;
}

/** One action request as the approving human sees it (§5.4, T3): the stored
 *  secret-free display projection, the requesting token's name and public
 *  ID, and the workspace. Every resolved target in `display` carries its
 *  stable ID. No digest, fingerprint, raw input or credential. */
export interface ApiTokenActionApprovalDto {
  readonly id: string;
  readonly state: ApiTokenActionRequestState;
  readonly operationId: ApiTokenActionOperation;
  readonly display: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
  /** The deadline of the reported state (§5.2). */
  readonly expiresAt: string;
  readonly organization: { readonly id: string; readonly name: string | null };
  readonly token: { readonly id: string; readonly name: string; readonly createdAt: string };
  /** Success deletes the requesting token's own authorization (§5.5). */
  readonly selfDestructive: boolean;
}
export interface ApiTokenActionApprovalListDto { readonly items: readonly ApiTokenActionApprovalDto[]; }
/** `GET /api/account/action-proofs/:id`: the request plus its reauth phase
 *  when this browser holds a valid signed approval flow for it. */
export interface ApiTokenActionApprovalDetailDto {
  readonly request: ApiTokenActionApprovalDto;
  readonly reauth: { readonly phase: "intent" | "oauth" | "mfa" | "verified"; readonly expiresAt: string } | null;
}
/** `POST /api/account/action-proofs/:id/deny`. */
export interface ApiTokenActionDenyInput { readonly revokeToken: boolean; }
