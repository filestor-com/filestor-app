import type { ApiTokenScope } from "./api-token-ports";
import type { ApiTokenActionOperation, ApiTokenPlatformActionOperation } from "../../shared/src/api-tokens";

/** Audiences are deliberate authority boundaries, never selected org IDs. */
export type PlatformAuditAuthority = "app_admin" | "better_auth_admin";
export type SecurityAuditOutcome = "success" | "denied" | "failed";
export const SECURITY_AUDIT_FAILURES = ["invalid_input", "not_found", "forbidden", "reauth_required", "unavailable"] as const;
export type SecurityAuditFailure = (typeof SECURITY_AUDIT_FAILURES)[number];
export const PLATFORM_AUDIT_PERMISSIONS = [
  "platform:releases:manage", "platform:audit:manage", "auth-admin:users:manage",
  "auth-admin:roles:manage", "auth-admin:sessions:revoke",
] as const;
export type PlatformAuditPermission = (typeof PLATFORM_AUDIT_PERMISSIONS)[number];

/** A minimal projection of an already authorized actor. Structurally accepts
 *  B/3's principal; never retains session ID, scopes, email or membership.
 *  Binding an emitter is NOT authentication or authorization. C/D/J/K must
 *  resolve the actor and authorize the operation before producing events. */
export interface SecurityAuditActor {
  readonly userId: string;
  readonly principal: { readonly kind: "session" }
    | { readonly kind: "apiToken"; readonly tokenId: string };
}

type TokenAction = "api_token.create" | "api_token.rename" | "api_token.revoke" | "api_token.revoke_all";
/** J/4 closed vocabulary (§4.10). request/cancel/redeem are PAT-actor events
 *  naming the presenting token; approve/deny are session-actor events. */
export const ACTION_PROOF_AUDIT_ACTIONS = Object.freeze([
  "api_token.action_proof.request", "api_token.action_proof.cancel", "api_token.action_proof.redeem",
  "api_token.action_proof.approve", "api_token.action_proof.deny",
] as const);
export type ActionProofAuditAction = (typeof ACTION_PROOF_AUDIT_ACTIONS)[number];
export const ACTION_PROOF_TOKEN_ACTOR_ACTIONS = Object.freeze([
  "api_token.action_proof.request", "api_token.action_proof.cancel", "api_token.action_proof.redeem",
] as const);
/** H/2 closed publishing vocabulary (account audience only). Success-only
 *  facts about the actor's own user-global profile: no handle, template,
 *  domain, organization or target identifier. `publish.handle.update` is
 *  added with the J/4 account-scope descriptor that makes it reachable. */
export const PUBLISHING_AUDIT_ACTIONS = Object.freeze(["publish.handle.bootstrap", "publish.template.update"] as const);
/** H/3 closed custom-domain vocabulary (account audience only), kept separate
 *  so H/2's persisted CHECK branch stays byte-identical. Success-only facts
 *  that a credential verified or refreshed the actor's own saved domain: no
 *  hostname, verification value, provider state, organization or target.
 *  `publish.domain.update` is added with the J/4 account-scope descriptor
 *  that makes it reachable. */
export const PUBLISHING_DOMAIN_AUDIT_ACTIONS = Object.freeze(["publish.domain.refresh", "publish.domain.verify"] as const);
export type PublishingAuditAction = (typeof PUBLISHING_AUDIT_ACTIONS)[number] | (typeof PUBLISHING_DOMAIN_AUDIT_ACTIONS)[number];
/** J/4.6 identity vocabulary (account audience only; decision 40), kept
 *  separate so the H/2 and H/3 persisted branches stay byte-identical. The
 *  only account events that carry values: the previous and new handle or
 *  hostname of a committed change, the public identifiers the user chose. */
export const PUBLISHING_IDENTITY_AUDIT_ACTIONS = Object.freeze(["publish.domain.update", "publish.handle.update"] as const);
export type PublishingIdentityAuditAction = (typeof PUBLISHING_IDENTITY_AUDIT_ACTIONS)[number];
/** F/3 own-account organization vocabulary (account audience only), kept
 *  separate so every earlier persisted branch stays byte-identical. A
 *  success-only fact that a credential created an organization owned by the
 *  actor: no organization ID, name, slug or count. */
export const ACCOUNT_ORGANIZATION_AUDIT_ACTIONS = Object.freeze(["account.organization.create"] as const);
export type AccountOrganizationAuditAction = (typeof ACCOUNT_ORGANIZATION_AUDIT_ACTIONS)[number];
/** F/2a own-membership vocabulary (account audience only), kept separate so
 *  every earlier persisted branch stays byte-identical. A success-only fact
 *  that a credential removed one of the actor's own memberships: no
 *  organization ID, member ID, role or count, so a token bound to another
 *  workspace never names the left one (docs/design/api-token-organization-mutations.md §8). */
export const ACCOUNT_MEMBERSHIP_AUDIT_ACTIONS = Object.freeze(["account.membership.leave"] as const);
export type AccountMembershipAuditAction = (typeof ACCOUNT_MEMBERSHIP_AUDIT_ACTIONS)[number];
/** F/2b organization-deletion vocabulary (account audience only), kept
 *  separate so every earlier persisted branch stays byte-identical. A
 *  success-only fact that a credential deleted a workspace: no organization
 *  ID, name, slug or count, because the workspace and its own log are gone
 *  (docs/design/api-token-organization-mutations.md §8). */
export const ACCOUNT_ORGANIZATION_DELETE_AUDIT_ACTIONS = Object.freeze(["account.organization.delete"] as const);
export type AccountOrganizationDeleteAuditAction = (typeof ACCOUNT_ORGANIZATION_DELETE_AUDIT_ACTIONS)[number];
/** J/2 own browser-session vocabulary (account audience only; API-token
 *  actor only), kept separate so every earlier persisted branch stays
 *  byte-identical. Payload-free: no session ID, user agent, IP address,
 *  count or organization (docs/design/api-token-own-sessions.md §7). */
export const ACCOUNT_SESSION_AUDIT_ACTIONS = Object.freeze(["account.session.revoke", "account.session.revoke_all"] as const);
export type AccountSessionAuditAction = (typeof ACCOUNT_SESSION_AUDIT_ACTIONS)[number];
export type AccountSecurityAuditEvent =
  | { action: "api_token.create"; outcome: "success"; tokenId: string; scopes: readonly ApiTokenScope[]; expiresAt: Date }
  | { action: "api_token.rename" | "api_token.revoke"; outcome: "success"; tokenId: string }
  | { action: "api_token.revoke_all"; outcome: "success"; affectedCount: number }
  | { action: TokenAction; outcome: "denied" | "failed"; reason: SecurityAuditFailure }
  /** `tokenId` is the requesting token; no digest, display, params, org or target IDs. */
  | ({ action: ActionProofAuditAction; tokenId: string; operationId: ApiTokenActionOperation; actionRequestId: string }
    & ({ outcome: "success" } | { outcome: "denied" | "failed"; reason: SecurityAuditFailure }))
  | { action: PublishingAuditAction; outcome: "success" }
  | { action: AccountOrganizationAuditAction; outcome: "success" }
  | { action: AccountMembershipAuditAction; outcome: "success" }
  | { action: AccountSessionAuditAction; outcome: "success" }
  | { action: AccountSessionAuditAction; outcome: "denied" | "failed"; reason: SecurityAuditFailure }
  | { action: AccountOrganizationDeleteAuditAction; outcome: "success" }
  /** A handle change always has a target; `previous` is null for a first handle. */
  | { action: "publish.handle.update"; outcome: "success"; previous: string | null; next: string }
  /** `next` is null for a clear; `previous` is null when no domain was saved. */
  | { action: "publish.domain.update"; outcome: "success"; previous: string | null; next: string | null };

/** Minimized platform events only. Future domain adapters must explicitly
 *  review any additional target/metadata fields; no generic JSON escape. */
export type PlatformSecurityAuditEvent = ({
  action: "platform.operation";
  permission: PlatformAuditPermission;
} & ({ outcome: "success" } | { outcome: "denied" | "failed"; reason: SecurityAuditFailure }))
  | PlatformActionProofAuditEvent;

/** K/1b (docs/design/api-token-platform-authority.md §8, decisions 14, 23 and
 *  29): one committed API-token platform mutation, success only, with the
 *  persisted proof marker, the K/1 operation and its typed subject. Every
 *  value is already in its bounded form (utils/platform-audit-values.ts):
 *  `id`/`version` raw when 1–64 characters without a control character,
 *  otherwise `h:` + SHA-256; `artifactSha256` 64 lowercase hex or `h:` form;
 *  `retention.from` the effective predecessor as a decimal of at least 7 or
 *  `h:` form, `retention.to` the validated 7–3650. Nothing else is recorded. */
export type PlatformActionProofAuditEvent =
  | { action: "platform.operation"; outcome: "success"; permission: "platform:releases:manage"; actionProof: true;
      operationId: Extract<ApiTokenPlatformActionOperation, "agentReleases.publish" | "agentReleases.delete">;
      subject: { id: string; version: string; artifactSha256: string } }
  | { action: "platform.operation"; outcome: "success"; permission: "platform:audit:manage"; actionProof: true;
      operationId: "audit.updateRetention"; retention: { from: string; to: number } };

export type AccountSecurityAuditEmit = (event: AccountSecurityAuditEvent) => Promise<void>;
export type PlatformSecurityAuditEmit = (event: PlatformSecurityAuditEvent) => Promise<void>;
/** The narrow platform sink a domain service binds after its own commit
 *  (SecurityAuditService satisfies it). Binding is not authorization. */
export interface PlatformOperationAuditPort {
  bindPlatform(actor: SecurityAuditActor, authority: PlatformAuditAuthority): PlatformSecurityAuditEmit;
}

/** Explicit persistence projection. No organization, arbitrary metadata,
 *  credential hash, request, cookie, IP, user-agent, raw name or proof. */
export interface SecurityAuditRecord {
  readonly id: string;
  readonly audience: "account" | "platform";
  readonly accountUserId: string | null;
  readonly platformAuthority: PlatformAuditAuthority | null;
  readonly actorUserId: string;
  /** `password_reset`: the J/5 recovery actor, only on a successful
   *  account-audience `api_token.revoke_all` (migration 0055). */
  readonly authMethod: "session" | "api_token" | "password_reset";
  readonly apiTokenId: string | null;
  readonly action: TokenAction | ActionProofAuditAction | PublishingAuditAction | PublishingIdentityAuditAction | AccountOrganizationAuditAction | AccountMembershipAuditAction
    | AccountOrganizationDeleteAuditAction | AccountSessionAuditAction | "platform.operation";
  readonly outcome: SecurityAuditOutcome;
  readonly targetTokenId: string | null;
  readonly scopeNames: readonly ApiTokenScope[] | null;
  readonly expiresAt: Date | null;
  readonly affectedCount: number | null;
  readonly permission: PlatformAuditPermission | null;
  readonly reason: SecurityAuditFailure | null;
  readonly createdAt: Date;
  /** J/4 action-proof events only; absent or null for every other event. */
  readonly operationId?: ApiTokenActionOperation | null;
  readonly actionRequestId?: string | null;
  /** J/4.6 identity events only; absent or null for every other event. */
  readonly previousValue?: string | null;
  readonly newValue?: string | null;
  /** K/1b token platform operations only; absent or null otherwise. */
  readonly actionProof?: boolean | null;
  readonly subjectId?: string | null;
  readonly subjectVersion?: string | null;
  readonly artifactSha256?: string | null;
  readonly retentionFrom?: string | null;
  readonly retentionTo?: number | null;
}

export interface SecurityAuditRepositoryPort {
  /** Idempotent by the fixed event ID. Must be bound to a standalone primary
   *  executor, not the business mutation's transaction. No read-all API. */
  insert(row: SecurityAuditRecord): Promise<void>;
  deleteOlderThan(cutoff: Date): Promise<number>;
}

/** Existing AuditService satisfies this port. No additional setting/UI. */
export interface SecurityAuditRetentionPort { getRetentionDays(): Promise<number>; }
export interface SecurityAuditClockPort { now(): Date; }
export interface SecurityAuditTasksPort {
  run(label: string, work: () => Promise<unknown>, options?: { retries?: number }): Promise<void>;
}
