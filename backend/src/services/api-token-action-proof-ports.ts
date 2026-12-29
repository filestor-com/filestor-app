import type { UnitOfWork } from "./unit-of-work";
import type { ApiTokenBinding, ApiTokenTransactionPort } from "./api-token-lifecycle-ports";
import type { ApiTokenBudgetTransactionPort } from "./api-token-rate-budget.service";
import type { ApiTokenActionOperation, ApiTokenActionRequestState } from "../../shared/src/api-tokens";

export {
  API_TOKEN_ACCOUNT_ACTION_OPERATIONS, API_TOKEN_ACTION_OPEN_STATES, API_TOKEN_ACTION_OPERATIONS, API_TOKEN_ACTION_PROOF_LIMITS,
  API_TOKEN_ACTION_REQUEST_STATES, API_TOKEN_INVITATION_ACTION_OPERATIONS, API_TOKEN_ORGANIZATION_ACTION_OPERATIONS, API_TOKEN_PLATFORM_ACTION_OPERATIONS,
  API_TOKEN_RETIRED_ACTION_OPERATIONS, API_TOKEN_WORKSPACE_ACTION_OPERATIONS,
  isApiTokenOrganizationActionOperation, isApiTokenPlatformActionOperation,
} from "../../shared/src/api-tokens";
export type {
  ApiTokenAccountActionOperation, ApiTokenActionOpenState, ApiTokenActionOperation, ApiTokenActionRequestState,
  ApiTokenInvitationActionOperation, ApiTokenOrganizationActionOperation, ApiTokenPlatformActionOperation, ApiTokenWorkspaceActionOperation,
} from "../../shared/src/api-tokens";

/** The exact presenting token and its issuing membership. Every J/4 request,
 *  lock and comparison uses all four identities, never a subset. */
export interface ApiTokenActionBinding extends ApiTokenBinding {
  readonly tokenId: string;
}

/** Stored action request (§4.8). It holds no raw body, secret value, cookie,
 *  correlation, factor or PAT: only the keyed digest, an optional keyed impact
 *  fingerprint and the canonical JSON of a closed, secret-free display
 *  projection (supplied by the J/4.2 descriptor projector). */
export interface ApiTokenActionRequestRecord extends ApiTokenActionBinding {
  readonly id: string;
  readonly operationId: ApiTokenActionOperation;
  readonly routeIdentity: string;
  readonly actionDigest: string;
  readonly impactFingerprint: string | null;
  readonly display: string;
  readonly state: ApiTokenActionRequestState;
  readonly version: number;
  readonly createdAt: Date;
  readonly admissionExpiresAt: Date;
  readonly hardExpiresAt: Date;
  readonly approvingAt: Date | null;
  readonly approvedAt: Date | null;
  /** Approving attempt's admission-time D/2 snapshot; required once approved. */
  readonly securityEpoch: string | null;
  readonly proofExpiresAt: Date | null;
  readonly redeemedAt: Date | null;
  readonly finishedAt: Date | null;
}

export interface ApiTokenActionExpectation {
  readonly requestId: string;
  readonly version: number;
  readonly state: ApiTokenActionRequestState;
}

/** State-machine inputs. Evidence-shaped data is NOT proof: J/4.3 must derive
 *  `approving` from D/3 attempt admission and `approved` from the D/4 verified
 *  attempt it consumes, in the same transaction. */
export type ApiTokenActionTransition =
  | { readonly to: "approving"; readonly at: Date }
  | { readonly to: "approved"; readonly at: Date; readonly securityEpoch: string; readonly proofExpiresAt: Date }
  | { readonly to: "redeemed"; readonly at: Date }
  | { readonly to: "denied" | "canceled" | "invalid" | "expired"; readonly at: Date };

/** Live facts re-read under the transaction's own locks, never the boundary's
 *  pre-gate snapshot. `role` is the Better Auth user role (for K), never appRole.
 *  K/1b adds the stored Filestor `appRole` and the enrolled-MFA flag as
 *  separate fields, for the platform live-authority predicate (§6.4). */
export interface ApiTokenActionOwnerFacts {
  readonly id: string;
  readonly banned: boolean | null;
  readonly banExpires: Date | null;
  readonly role: string | null;
  /** Absent only in a fake; the repository always selects both. An absent or
   *  non-`app_admin` value fails the platform predicate closed. */
  readonly appRole?: string | null;
  readonly twoFactorEnabled?: boolean | null;
}
export interface ApiTokenActionMemberFacts {
  readonly id: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly role: string;
}
export interface ApiTokenActionTokenFacts extends ApiTokenActionBinding {
  readonly revokedAt: Date | null;
  readonly expiresAt: Date;
}
export interface ApiTokenActionLiveFacts {
  readonly owner: ApiTokenActionOwnerFacts;
  readonly member: ApiTokenActionMemberFacts;
}

/** Closed dependent-set queries for impact fingerprints (§4.2, decision 30),
 *  each confined to the bound workspace. J/4.2 enumerated every cascade the
 *  three deleting services trigger (A.11):
 *  - `agent-roots`: AgentService.delete removes the workspace's roots bound to
 *    the agent (RootRepository.deleteByAgent), and each removed root cascades
 *    its group ACL grants and share/publish links;
 *  - `root-cascade`: deleting a root cascades its group ACL grants and its
 *    share/publish links;
 *  - `group-cascade`: deleting a group cascades its members and ACL grants. */
export type ApiTokenActionImpactQuery =
  | { readonly kind: "agent-roots"; readonly organizationId: string; readonly agentId: string }
  | { readonly kind: "root-cascade"; readonly organizationId: string; readonly rootId: string }
  | { readonly kind: "group-cascade"; readonly organizationId: string; readonly groupId: string }
  /** J/4.6 account scope (decisions 34–36): the reviewed pre-state of the
   *  binding's own user's publishing profile. `userId` must equal the
   *  binding's user and `organizationId` the binding's workspace. */
  | ApiTokenAccountImpactQuery
  | ApiTokenPlatformImpactQuery
  /** F/2b (docs/design/api-token-organization-mutations.md §7.1): every member
   *  and invitation row the bound organization's deletion removes. Reviewed
   *  state, verified authoritatively in the deletion's own transaction under
   *  MED-597's organization lock; the redemption reads it without locks
   *  (member rows precede the request in the canonical order). */
  | { readonly kind: "organization-cascade"; readonly organizationId: string };
/** K/1b platform pre-states (docs/design/api-token-platform-authority.md §6.2–
 *  §6.3, decisions 7, 9 and 10), read from the global catalog or setting. They
 *  are not workspace objects: `organizationId` is the binding's own workspace
 *  (it only domain-separates the fingerprint) and must equal it.
 *  - `platform-release-tuple`: the effective tuple's releases and every row
 *    reusing the lowercased input hash (utils/agent-release-prestate.ts);
 *  - `platform-release-target`: the reviewed row by ID and its tuple;
 *  - `platform-retention`: the stored `audit_retention_days` raw value. */
export type ApiTokenPlatformImpactQuery =
  | { readonly kind: "platform-release-tuple"; readonly organizationId: string; readonly channel: string; readonly os: string;
      readonly arch: string; readonly sha256: string }
  | { readonly kind: "platform-release-target"; readonly organizationId: string; readonly releaseId: string }
  | { readonly kind: "platform-retention"; readonly organizationId: string };
export type ApiTokenAccountImpactQuery =
  | { readonly kind: "account-handle"; readonly organizationId: string; readonly userId: string }
  | { readonly kind: "account-domain"; readonly organizationId: string; readonly userId: string };
/** Each dependent ID is the canonical JSON of one tagged key tuple naming a
 *  row the cascade removes: `["root", rootId]`, `["acl", groupId, rootId,
 *  path]`, `["share", shareId]` or `["member", userId]`. The fingerprint binds
 *  the sorted set; display projectors count from the same snapshot. The two
 *  account kinds bind one pre-state tuple instead (utils/publish-prestate.ts):
 *  `["handle", slug or ""]` and `["domain", hostname or "", verified, provider]`. */
export type ApiTokenActionImpactKey =
  | readonly ["root", string] | readonly ["acl", string, string, string] | readonly ["share", string] | readonly ["member", string]
  | readonly ["handle", string] | readonly ["domain", string, "0" | "1", "0" | "1"]
  // F/2b `organization-cascade`: member rows by ID, invitation rows by ID.
  | readonly ["membership", string] | readonly ["invitation", string];
/** Transaction-bound reads within the bound workspace only. */
export interface ApiTokenActionImpactReadPort {
  /** Plain reads (find-or-create: the reviewed snapshot). */
  dependentIds(query: ApiTokenActionImpactQuery): Promise<string[]>;
  /** The same set under the A.11 parent and dependent locks (redemption):
   *  every concurrent insert, change or removal of a dependent row blocks
   *  until this transaction ends. Called after the request lock. */
  lockDependentIds(query: ApiTokenActionImpactQuery): Promise<string[]>;
}

/** One handler-time transaction for a redeemed cascading delete (decision
 *  30 at the delete itself): lock the parents and dependents, let the service
 *  compare the recomputed fingerprint, and only then run the exact domain
 *  delete. A rollback deletes nothing. */
export interface ApiTokenActionBoundDeleteTransactionPort {
  lockDependentIds(query: ApiTokenActionImpactQuery): Promise<string[]>;
  /** The domain delete for the query (RootRepository.deleteById,
   *  AgentService.delete's two statements, GroupRepository.deleteGroup).
   *  Refuses unless the same query's dependents were locked first. */
  deleteTarget(query: ApiTokenActionImpactQuery): Promise<void>;
}
export type ApiTokenActionBoundDeleteUnitOfWork = UnitOfWork<ApiTokenActionBoundDeleteTransactionPort>;

/** Closed display lookups (§4.8, decision 9). Names resolve only inside the
 *  bound workspace; an unresolved target is displayed, never refused. */
export type ApiTokenActionTargetQuery =
  | { readonly kind: "root"; readonly id: string }
  | { readonly kind: "agent"; readonly id: string }
  | { readonly kind: "group"; readonly id: string }
  | { readonly kind: "member"; readonly userId: string }
  /** F/2b: one of the bound organization's member rows by ID. */
  | { readonly kind: "membership"; readonly memberId: string };
export type ApiTokenActionResolvedTarget =
  | { readonly kind: "root"; readonly id: string; readonly name: string; readonly provider: string; readonly readMode: string }
  | { readonly kind: "agent"; readonly id: string; readonly name: string }
  | { readonly kind: "group"; readonly id: string; readonly name: string }
  | { readonly kind: "member"; readonly userId: string; readonly name: string }
  | { readonly kind: "membership"; readonly memberId: string; readonly userId: string; readonly name: string; readonly role: string };
/** J/4.6 display-only facts (decision 45): never fingerprinted, never a
 *  dependent, never a refusal. Closed kinds: `own-publishing`, whose `userId`
 *  must equal the binding's user, and K/1b's `platform-retention` (decision
 *  20), which carries no user and is valid only for `audit.updateRetention`. */
export type ApiTokenActionDisplayFactsQuery =
  | { readonly kind: "own-publishing"; readonly userId: string }
  | { readonly kind: "platform-retention"; readonly cutoffDays: number };
/** K/1b: the raw `platform-retention` read. The stored raw setting value
 *  (`null` without a row) and the counts of `audit_log` and
 *  `security_audit_event` rows created before `now − cutoffDays`, each capped
 *  at `API_TOKEN_RETENTION_COUNT_CAP + 1` (utils/platform-action-kinds.ts) by a LIMIT subquery. */
export interface ApiTokenPlatformRetentionFactsRecord {
  readonly kind: "platform-retention";
  readonly observedRaw: string | null;
  readonly auditLog: number;
  readonly securityAudit: number;
}
/** The evaluator's frozen `platform-retention` output, the projector's third
 *  input. `observedRaw` is the value the counts were taken against; the
 *  projector renders them only when it equals the fingerprinted raw value. */
export interface ApiTokenPlatformRetentionDisplayFacts {
  readonly kind: "platform-retention";
  readonly observedRaw: string | null;
  readonly auditLog: number;
  readonly auditLogCapped: boolean;
  readonly securityAudit: number;
  readonly securityAuditCapped: boolean;
}
/** Raw rows only: the repository evaluates no policy and holds no provider
 *  configuration. `aliasPages` counts the user's own live, unexpired page
 *  shares that have a page slug (exactly the pretty-alias join's predicate). */
export interface ApiTokenActionDisplayFactsRecord {
  readonly aliasPages: number;
  readonly profile: null | {
    readonly customDomain: string | null;
    readonly verifiedAt: Date | null;
    readonly cloudflareHostnameId: string | null;
    readonly cloudflareStatus: string | null;
    readonly cloudflareSslStatus: string | null;
    readonly cloudflareError: string | null;
  };
}
/** The service evaluator's frozen `own-publishing` output, the projector's
 *  third input. */
export interface ApiTokenAccountDisplayFacts {
  readonly aliasPages: number;
  readonly profileExists: boolean;
  /** The record's saved hostname (not necessarily the fingerprinted one). */
  readonly observedHostname: string | null;
  /** Whether `observedHostname` was serving; false when it is null. */
  readonly domainRoutable: boolean;
}
export type ApiTokenActionDisplayFacts = ApiTokenAccountDisplayFacts | ApiTokenPlatformRetentionDisplayFacts;
export interface ApiTokenActionDisplayReadPort {
  /** One entry per query, in order; null when not found in this workspace. */
  resolveTargets(organizationId: string, queries: readonly ApiTokenActionTargetQuery[]): Promise<Array<ApiTokenActionResolvedTarget | null>>;
  /** Two plain, lock-free reads in the find-or-create transaction, after the
   *  dependent read and the target resolution (J/4.6). `now` is the
   *  transaction's own clock sample, for the unexpired-page predicate. */
  readFacts(query: ApiTokenActionDisplayFactsQuery, now: Date): Promise<ApiTokenActionDisplayFactsRecord | ApiTokenPlatformRetentionFactsRecord>;
}

/** J/4.6 handler-time reviewed-state verifier of a redeemed account-scope
 *  request (decisions 38 and 41), the account analogue of the bound delete.
 *  `verify` recomputes the keyed fingerprint from the pre-state IDs the
 *  handler read under its own row lock and throws
 *  `ACTION_PROOF_IMPACT_CHANGED` unless it equals the stored one. It never
 *  returns the fingerprint or any plaintext pre-state. */
export interface ApiTokenActionReviewedState {
  readonly operationId: ApiTokenActionOperation;
  verify(ids: readonly string[]): void;
}
/** Descriptor contract (§4.2, §6.2). Each proof-required operation supplies
 *  one; J/4.2 adds the 13 workspace descriptors. The display projector lives
 *  in the presenter layer and is supplied at composition. An operation
 *  without a transactional live-authority predicate cannot adopt the
 *  mechanism. */
export interface ApiTokenActionDescriptor<Input> {
  readonly operationId: ApiTokenActionOperation;
  /** Must equal API_TOKEN_ACTION_OPERATIONS[operationId].identity. */
  readonly route: string;
  /** Explicit input projection that is digested; absent body ≠ null ≠ {}. */
  project(input: Input): ApiTokenActionCanonicalInput;
  /** Closed display lookups inside the bound workspace. */
  targets(input: Input): readonly ApiTokenActionTargetQuery[];
  /** Evaluated against the freshly locked owner and member rows. */
  liveAuthority(facts: ApiTokenActionLiveFacts): boolean;
  /** `none`, or the dependent-set query whose fingerprint is bound. */
  impact(input: Input, binding: ApiTokenActionBinding): ApiTokenActionImpactQuery | null;
  /** J/4.6 display-only facts query (decision 45); absent or null means none.
   *  The 13 workspace descriptors declare null. */
  displayFacts?(input: Input, binding: ApiTokenActionBinding): ApiTokenActionDisplayFactsQuery | null;
  /** Success deletes this token's own authorization binding (§5.5). */
  readonly selfDestructive: boolean;
}

export interface ApiTokenActionCanonicalInput {
  readonly params?: unknown;
  readonly query?: unknown;
  readonly body?: unknown;
}
export interface ApiTokenActionDigestInput extends ApiTokenActionBinding, ApiTokenActionCanonicalInput {
  readonly operationId: ApiTokenActionOperation;
  readonly route: string;
}

/** Keyed, domain-separated digests under the existing Better Auth secret. No
 *  new persistent secret; rotation invalidates outstanding (short-lived) rows. */
export interface ApiTokenActionProofCryptoPort {
  generateId(): string;
  /** Canonical JSON (sorted keys, no whitespace, finite numbers) or null. */
  canonical(value: unknown): string | null;
  digestAction(input: ApiTokenActionDigestInput): string;
  fingerprintImpact(input: { operationId: ApiTokenActionOperation; organizationId: string; ids: readonly string[] }): string;
  /** Short keyed mark of a full display value, so deterministically
   *  truncated values stay distinguishable without storing them (A.5). */
  displayMark(value: string): string;
}

/** One primary READ COMMITTED transaction. Locks follow the global order
 *  owner → security → member → token → request → budget rows; each method
 *  refuses to run out of order. No session, intent or attempt row is locked
 *  here; the dead-`approving` read of D/1 rows is lock-free (§A.4). */
export interface ApiTokenActionRequestTransactionPort {
  lockOwner(userId: string): Promise<ApiTokenActionOwnerFacts | null>;
  /** Security row after the owner; absence throws, never zero-fills. */
  lockSecurityEpoch(): Promise<string>;
  lockMember(binding: ApiTokenBinding): Promise<ApiTokenActionMemberFacts | null>;
  lockToken(binding: ApiTokenActionBinding): Promise<ApiTokenActionTokenFacts | null>;
  /** User-wide stale-row transition by each state's effective deadline,
   *  including dead `approving` (decision 23). Returns the changed count. */
  expireStale(userId: string, now: Date): Promise<number>;
  lockOpenByDigest(binding: ApiTokenActionBinding, actionDigest: string): Promise<ApiTokenActionRequestRecord | null>;
  /** Plain stored-state counts; call only after expireStale under the owner
   *  lock. The earliest current-state deadlines feed `Retry-After`. */
  countOpen(binding: ApiTokenActionBinding): Promise<{
    token: number; user: number; nextTokenExpiry: Date | null; nextUserExpiry: Date | null;
  }>;
  /** `duplicate` when the open-request unique index lost a race (the insert
   *  is rolled back to its own savepoint; the caller must roll back too). */
  insert(row: ApiTokenActionRequestRecord): Promise<"inserted" | "duplicate">;
  lockRequest(requestId: string): Promise<ApiTokenActionRequestRecord | null>;
  /** Lock-free read of the D/1 attempts bound to this request (§A.4). */
  hasLiveAttempt(request: ApiTokenActionRequestRecord, now: Date): Promise<boolean>;
  compareAndSwap(expected: ApiTokenActionExpectation, next: ApiTokenActionRequestRecord): Promise<ApiTokenActionRequestRecord | null>;
}

/** All are bound to the same primary transaction. */
export interface ApiTokenActionProofRepos {
  readonly requests: ApiTokenActionRequestTransactionPort;
  readonly budget: ApiTokenBudgetTransactionPort;
  readonly impacts: ApiTokenActionImpactReadPort;
  readonly displays: ApiTokenActionDisplayReadPort;
  /** J/4.3 deny-and-revoke (§5.4): B/2's conditional owned revocation on the
   *  same owner-locked transaction. Absent means revocation is unavailable. */
  readonly tokens?: Pick<ApiTokenTransactionPort, "lockOwner" | "revokeOwned">;
}
export type ApiTokenActionProofUnitOfWork = UnitOfWork<ApiTokenActionProofRepos>;

/** Lock-free read for status replies; never a transition. */
export interface ApiTokenActionRequestReadPort {
  findRequest(requestId: string): Promise<ApiTokenActionRequestRecord | null>;
  hasLiveAttempt(request: ApiTokenActionRequestRecord, now: Date): Promise<boolean>;
}

/** Cleanup runs one short transaction per request, in the D/4 order with a
 *  cleanup-only session reservation (FOR KEY SHARE, no liveness check). It
 *  changes no MED-484 writer and never uses D/1 `lockBinding`. */
export interface ApiTokenActionCleanupPort {
  /** Non-terminal rows past `hard_expires_at` → `expired`, bounded, no waits. */
  expirePastHard(now: Date, limit: number): Promise<number>;
  /** Terminal rows with now ≥ max(hard deadline, finished + retention). */
  listDeletable(now: Date, limit: number): Promise<string[]>;
  deleteRetained(requestId: string, now: Date): Promise<"deleted" | "skipped">;
  /** The only supported direct token deletion (decision 24). */
  deleteTokenOrdered(binding: ApiTokenActionBinding): Promise<boolean>;
}

/** J/4.3 approval-page projection of one request (§5.4, T3): the request row,
 *  the requesting token's name, public ID and creation time, and the bound
 *  workspace. No secret hash, digest or fingerprint leaves this port. */
export interface ApiTokenActionApprovalView {
  readonly request: ApiTokenActionRequestRecord;
  readonly token: { readonly id: string; readonly name: string; readonly createdAt: Date };
  readonly organization: { readonly id: string; readonly name: string | null };
}
/** Lock-free primary reads for the session approval routes. Only the given
 *  user's own requests, across every token and workspace (no member or
 *  billing gate, §5.4). */
export interface ApiTokenActionApprovalReadPort {
  /** Rows in a stored open state, newest first, at most `limit`. */
  listOpen(userId: string, limit: number): Promise<ApiTokenActionApprovalView[]>;
  find(userId: string, requestId: string): Promise<ApiTokenActionApprovalView | null>;
  hasLiveAttempt(request: ApiTokenActionRequestRecord, now: Date): Promise<boolean>;
}
