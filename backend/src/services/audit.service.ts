import type { OrganizationRepositoryPort } from "./share-ports";
/**
 * Audit log service: append-only event recorder + retention pruner.
 *
 * Used by route handlers to record mutating actions and security-relevant
 * auth events. The shape is uniform across actions; per-action variance
 * lives in `metadata` (a JSONB payload). Reads go through
 * `listForOrganization` which org-scopes the query.
 *
 * Retention is platform-controlled (app_admin-configurable via the
 * `audit_retention_days` row in `app_settings`). The pruner runs on
 * insert with low-probability sampling so we don't need a separate cron
 * or scheduled job — at sustained activity, the table maintains itself.
 */

import { hasPlatformAuthority, type PlatformScope } from "../security";
import { CredentialPolicyError } from "./api-token-access-policy.service";
import { ApiTokenActionProofError } from "./api-token-action-proof.service";
import type { ApiTokenActionReviewedState } from "./api-token-action-proof-ports";
import { requirePlatformOwner } from "./platform-owner-policy";
import { backgroundTasks } from "./background-tasks";
import { DomainError, ForbiddenError } from "./errors";
import type { AppSettingsRepository, AuditRepository, RetentionSettingUnitOfWork } from "./audit-ports";
import type { RequestContext, RequestPrincipal } from "./request-context";
import type { PlatformOperationAuditPort } from "./security-audit-ports";
import {
  acceptedRetentionDays, AUDIT_RETENTION_SETTING, boundedRetentionValue, DEFAULT_RETENTION_DAYS, effectiveRetentionDays,
  MAX_RETENTION_DAYS, MIN_RETENTION_DAYS, retentionPreStateIds,
} from "../utils/platform-audit-values";

const RETENTION_SETTING_NAME = AUDIT_RETENTION_SETTING;
// One source for the bounds and the effective-value rule, shared with the
// K/1b approval display and audit (utils/platform-audit-values.ts).
export { DEFAULT_RETENTION_DAYS, MAX_RETENTION_DAYS, MIN_RETENTION_DAYS };

/** The retention range refusal (a 400 on both paths, by its message). */
export class RetentionRangeError extends Error {
  constructor() { super(`Retention must be between ${MIN_RETENTION_DAYS} and ${MAX_RETENTION_DAYS} days`); this.name = "RetentionRangeError"; }
}
/** ~1% of inserts trigger a retention sweep. At 10 events/sec that's
 *  one sweep every ~10s, which is plenty without a cron. Low-traffic
 *  deployments rely on the boot-time sweep below to keep the table
 *  pruned. */
const PRUNE_SAMPLE_RATE = 0.01;
/** Cap on the JSON-serialized `metadata` payload size, in bytes.
 *  Audit rows grow linearly with activity, and a careless caller
 *  passing a multi-megabyte object would bloat the table.
 *  Oversized metadata is replaced with a `{ _truncated, _sizeBytes }`
 *  marker so the audit row still records the event. */
const META_MAX_BYTES = 4096;

/** Canonical action names. Keep these stable — they're filtered/grouped on
 *  in the UI and indexed in `audit_log_org_action_idx`. Adding new ones is
 *  safe; renaming existing ones breaks historical queries. */
export const AUDIT_ACTIONS = {
  // Files
  FileCreate: "file.create",
  FileUpload: "file.upload",
  FileDelete: "file.delete",
  FileRename: "file.rename",
  FileMove: "file.move",
  FileCopy: "file.copy",
  FileUpdate: "file.update",
  FileRestore: "file.restore",
  FileUndelete: "file.undelete",
  // Roots
  RootCreate: "root.create",
  RootDelete: "root.delete",
  RootReadModeChange: "root.read_mode_change",
  RootVersioningChange: "root.versioning_change",
  // Members
  MemberInviteCreate: "member.invite.create",
  MemberInviteCancel: "member.invite.cancel",
  MemberRemove: "member.remove",
  MemberRoleChange: "member.role_change",
  OwnershipTransfer: "member.ownership_transfer",
  /** Step-up password verification failed during an ownership-transfer
   *  attempt. The session was valid (passed the cookie check) but the
   *  password didn't — surfaces credential-stuffing / session-theft
   *  scenarios that the basic auth gate alone wouldn't catch. */
  OwnershipTransferStepUpFailed: "member.ownership_transfer.step_up_failed",
  // Organization
  /** F/2 token-native name/slug update of the bound organization. Metadata
   *  names the changed fields only, never their values. */
  OrganizationUpdate: "organization.update",
  TeamContextAttach: "team_context.attach",
  TeamContextDetach: "team_context.detach",
  TeamContextPolicy: "team_context.policy",
  TeamContextCreate: "team_context.create",
  TeamContextUpdate: "team_context.update",
  TeamContextDelete: "team_context.delete",
  AgentContextAttach: "agent_context.attach",
  AgentContextDetach: "agent_context.detach",
  AgentContextCreate: "agent_context.create",
  AgentContextUpdate: "agent_context.update",
  AgentContextDelete: "agent_context.delete",
  IssueDatabaseCreate: "issue_database.create",
  IssueBoardPair: "issue_database.board_pair",
  IssueDatabaseAccessUpdate: "issue_database.access_update",
  IssueDatabaseArchive: "issue_database.archive",
  IssueDatabaseRestore: "issue_database.restore",
  IssueDatabaseStates: "issue_database.states_update",
  IssueDatabaseDelete: "issue_database.delete",
  TicketCreate: "ticket.create",
  TicketPropose: "ticket.propose",
  TicketAccept: "ticket.accept",
  TicketUpdate: "ticket.update",
  TicketArchive: "ticket.archive",
  TicketRestore: "ticket.restore",
  TicketComment: "ticket.comment",
  TicketCommentEdit: "ticket.comment_edit",
  TicketCommentRedact: "ticket.comment_redact",
  // Boards
  BoardCreate: "board.create",
  BoardAccessUpdate: "board.access_update",
  BoardArchive: "board.archive",
  BoardDelete: "board.delete",
  BoardRestore: "board.restore",
  BoardIssueCreate: "board.issue_create",
  BoardIssueUpdate: "board.issue_update",
  BoardIssueLinks: "board.issue_ticket_links",
  BoardIssueMove: "board.issue_move",
  BoardIssueArchive: "board.issue_archive",
  BoardIssueRestore: "board.issue_restore",
  BoardCommentCreate: "board.comment_create",
  BoardCommentUpdate: "board.comment_update",
  BoardCommentRedact: "board.comment_redact",
  BoardNoteCopy: "board.note_copy",
  BoardQuestionAnswer: "board.question_answer",
  BoardGitHubAccountConnect: "board.github_account_connect",
  BoardGitHubAccountDisconnect: "board.github_account_disconnect",
  BoardGitHubImportStart: "board.github_import_start",
  BoardGitHubCommentSuppress: "board.github_comment_suppress",
  BoardGitHubCopyRemove: "board.github_copy_remove",
  BoardGitHubBindingUnlink: "board.github_binding_unlink",
  BoardGitHubSyncPause: "board.github_sync_pause",
  BoardGitHubSyncResume: "board.github_sync_resume",
  BoardPullRequestHide: "board.pull_request_hide",
  /** A manager replaced the board's states (columns); metadata has counts only. */
  BoardStatesUpdate: "board.states_update",
  /** A manager set the board's default view; metadata has the sort and a filter count only. */
  BoardDefaultViewUpdate: "board.default_view_update",
  // Groups + ACL
  GroupCreate: "group.create",
  GroupDelete: "group.delete",
  GroupMemberAdd: "group.member_add",
  GroupMemberRemove: "group.member_remove",
  AclGrant: "acl.grant",
  AclRevoke: "acl.revoke",
  // Billing (subset that's user-initiated or notable; webhooks log their own)
  BillingCancel: "billing.cancel",
  BillingReactivate: "billing.reactivate",
  BillingPlanChange: "billing.plan_change",
  /** Owner/admin opened the Stripe-hosted Customer Portal. Webhook
   *  events on the Portal side don't tell us WHO initiated them, so
   *  recording the open AT LEAST tells operators "someone with these
   *  credentials opened the Portal at this time" — useful for
   *  cross-referencing with downstream subscription changes. */
  BillingPortalOpen: "billing.portal_open",
  /** Emitted by the Stripe webhook handler on inbound subscription
   *  updates that the user didn't initiate via an in-app endpoint
   *  (status flips from outside, plan changes via Portal, etc.).
   *  actorUserId is null because the actor is Stripe / the user-on-
   *  Stripe-Portal. metadata.via = "stripe_webhook". */
  BillingWebhookSubscriptionUpdate: "billing.webhook.subscription_update",
  // Auth (security-relevant)
  AuthSignIn: "auth.sign_in",
  AuthSignOut: "auth.sign_out",
  AuthSignInFailed: "auth.sign_in_failed",
  AuthPasswordReset: "auth.password_reset",
  TwoFactorEnable: "auth.two_factor_enable",
  TwoFactorDisable: "auth.two_factor_disable",
  // Agents
  AgentCreate: "agent.create",
  AgentDelete: "agent.delete",
  AgentRevoke: "agent.revoke",
  AgentTunnelEnable: "agent.tunnel_enable",
  AgentTunnelDisable: "agent.tunnel_disable",
  // Public share links — only owner-initiated events are audited. The
  // public download endpoint bumps access_count on the share row
  // instead (anonymous downloads have no actor_user_id and would
  // otherwise spam audit_log).
  ShareCreate: "share.create",
  ShareRevoke: "share.revoke",
  PublishCreate: "publish.create",
  PublishRevoke: "publish.revoke",
  // The user-global publishing profile events (handle bootstrap and change,
  // template, custom-domain save/verify/refresh) are account events, never
  // workspace events: PublishService writes them to the account sink
  // (security_audit_event) for every caller (owner decision 2026-10-05,
  // docs/design/api-token-publishing-profile.md). Historical
  // `publish.template.update`, `publish.handle.update` and
  // `publish.domain.*` rows already in audit_log stay as they are.
  // Search
  /** Admin-triggered full-text reindex of a root — privileged and
   *  expensive enough to be worth a trail. */
  SearchReindex: "search.reindex",
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export interface AuditEvent {
  organizationId: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** Event payload with the request-bound fields already supplied by the
 *  caller (org, actor, ip, user-agent) — what services emit through an
 *  AuditEmit. Owned here so services never import the middleware type. */
export type BoundAuditEvent = Omit<
  AuditEvent,
  "organizationId" | "actorUserId" | "actorRole" | "ipAddress" | "userAgent"
>;

export interface AuditRow {
  id: string;
  organizationId: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

export class AuditService {
  constructor(
    private readonly auditRepository: AuditRepository,
    private readonly appSettings: AppSettingsRepository,
    /** K/1b: the write transaction of a bound (reviewed) token retention
     *  update only. Session updates keep the upsert. */
    private readonly retentionTx: RetentionSettingUnitOfWork | null = null,
    /** K/1b: the platform audit sink for a committed token update only. */
    private readonly platformAudit: PlatformOperationAuditPort | null = null,
  ) {}

  /** Record an event. Never throws on the caller's behalf — audit failures
   *  must not break user-facing operations. Errors are logged and swallowed. */
  log(event: AuditEvent): Promise<void> {
    // Reuse one immutable row across retry attempts. If Postgres committed an
    // insert but the client saw an ambiguous transport error, retrying with
    // the same primary key conflicts instead of recording the event twice.
    const values = {
      id: crypto.randomUUID(),
      organizationId: event.organizationId,
      actorUserId: event.actorUserId,
      actorRole: event.actorRole,
      action: event.action,
      targetType: event.targetType ?? null,
      targetId: event.targetId ?? null,
      metadata: capMetadata(event.metadata ?? null),
      ipAddress: event.ipAddress ?? null,
      userAgent: event.userAgent ?? null,
      createdAt: new Date(),
    };
    return backgroundTasks.run("audit.log", async () => {
      await this.auditRepository.insert(values);
      // Sampled prune so we don't need a separate scheduler. Failure to
      // prune is fine — the next sample will catch up, and the boot
      // sweep handles the low-traffic case.
      if (Math.random() < PRUNE_SAMPLE_RATE) {
        await this.pruneExpired().catch((err) => {
          console.error("audit pruner failed (sampled run)", { err });
        });
      }
    }, { retries: 2 });
  }

  /** List events for an org. Filterable by actor / action / date range.
   *
   *  Cursor-paginated by `(created_at, id)` so events that share a
   *  millisecond don't get duplicated across pages OR silently dropped
   *  at the cursor boundary. Caller passes both the previous page's
   *  oldest `createdAt` AND its `id` — the query then returns rows
   *  strictly older than that compound key. Cursor is ordered
   *  `(created_at DESC, id DESC)` to give a deterministic tiebreaker
   *  even when two events share `created_at` to the millisecond. */
  async listForOrganization(params: {
    organizationId: string;
    actorUserId?: string | null;
    action?: string | null;
    /** Inclusive lower bound on createdAt */
    since?: Date | null;
    /** Exclusive upper bound on createdAt (cursor for next-page) */
    before?: Date | null;
    /** Tiebreaker for the `before` cursor when multiple rows share
     *  `createdAt`. Required for stable pagination over busy windows.
     *  Caller passes the last row's `id` from the previous page. */
    beforeId?: string | null;
    limit?: number;
  }): Promise<AuditRow[]> {
    return this.auditRepository.listForOrganization(params);
  }

  /** One listing use case: the total shares filters, but excludes the page cursor. */
  async listOrganizationLog(params: Parameters<AuditService["listForOrganization"]>[0]) {
    const { organizationId, actorUserId, action, since } = params;
    const [rows, total] = await Promise.all([
      this.listForOrganization(params),
      this.countForOrganization({ organizationId, actorUserId, action, since }),
    ]);
    return { rows, total };
  }

  /** Count events for an org with the same filters. Used by the UI for
   *  total-count display alongside the paginated list. */
  async countForOrganization(params: {
    organizationId: string;
    actorUserId?: string | null;
    action?: string | null;
    since?: Date | null;
  }): Promise<number> {
    return this.auditRepository.countForOrganization(params);
  }

  /** Delete rows older than the configured retention window. Returns the
   *  number of rows removed. Safe to call from anywhere — uses a single
   *  DELETE statement, no transaction-spanning work. */
  async pruneExpired(): Promise<number> {
    const days = await this.getRetentionDays();
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    return this.auditRepository.deleteOlderThan(cutoff);
  }

  /** Boot sweep: prune rows past retention once per process. The sampled
   *  on-insert pruner handles steady state, but a low-traffic deployment
   *  that logs one event a day would rarely trigger it — this guarantees
   *  retention is enforced at least once per process lifetime. Runs as a
   *  background task with one retry; a failure is logged and never
   *  blocks startup. Scheduled by the index.ts composition root. */
  scheduleBootPrune(): Promise<void> {
    return backgroundTasks.run("boot.audit-prune", () => this.pruneExpired(), { retries: 1 });
  }

  // --- Retention settings (app_admin-managed) ---------------------------

  /** Read the current retention window in days. Falls back to default if
   *  unset (fresh install) or malformed. */
  async getRetentionDays(): Promise<number> {
    return effectiveRetentionDays(await this.appSettings.get(RETENTION_SETTING_NAME));
  }

  /** Set the retention window. Caller must validate `app_admin` —
   *  `updateRetentionDays` is the route-facing variant that enforces it. */
  async setRetentionDays(days: number, updatedByUserId: string): Promise<number> {
    const rounded = acceptedRetentionDays(days);
    if (rounded === null) throw new RetentionRangeError();
    await this.appSettings.upsert(RETENTION_SETTING_NAME, String(rounded), updatedByUserId);
    return rounded;
  }

  /** GET /api/admin/audit-settings — platform retention is a platform
   *  read, not a per-org one: `isAppAdmin` for a session, and
   *  `isTokenPlatformAdmin` with `platform:audit:read` for an API token
   *  (K/1 §5.1). */
  async retentionSettings(ctx: RequestContext): Promise<{ retentionDays: number }> {
    this.assertPlatformAuthority(ctx, "platform:audit:read");
    return { retentionDays: await this.getRetentionDays() };
  }

  /** PATCH /api/admin/audit-settings — platform-gated update. The
   *  range-validation error surfaces as a 400 via the route's existing
   *  catch, the ForbiddenError as a 403 via the global mapper. A token
   *  update runs only with the reviewed-state verifier of a redeemed
   *  approval (K/1 §6.3); any other token request is refused before any
   *  read or write (§6.4). Session updates are unchanged. */
  async updateRetentionDays(ctx: RequestContext, days: number, reviewed?: ApiTokenActionReviewedState): Promise<{ retentionDays: number }> {
    if (ctx.principal?.kind === "apiToken") {
      if (reviewed?.operationId !== "audit.updateRetention") throw new CredentialPolicyError("ACTION_REAUTH_REQUIRED");
      this.assertPlatformAuthority(ctx, "platform:audit:manage");
      return this.updateRetentionReviewed(ctx, days, reviewed);
    }
    this.assertPlatformAuthority(ctx, "platform:audit:manage");
    return { retentionDays: await this.setRetentionDays(days, ctx.user.id) };
  }

  /** K/1b compare-and-set (§6.3, decisions 10 and 29) in one transaction:
   *  owner FOR SHARE (stored role and ban), the setting row FOR UPDATE, the
   *  pre-state verified through the one helper the impact read uses, the
   *  unchanged range check and floor, then a conditional update of exactly
   *  the reviewed value, or an insert-if-absent when no row was reviewed.
   *  Every refusal rolls back, the insert included. The platform event
   *  follows the commit; the pruner reads the new value on its next run. */
  private async updateRetentionReviewed(ctx: RequestContext, days: number, reviewed: ApiTokenActionReviewedState): Promise<{ retentionDays: number }> {
    if (!this.retentionTx) throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    const tx = this.retentionTx, userId = ctx.user.id;
    let committed: { from: number | string; to: number };
    try {
      committed = await tx.run(async ({ settings }) => {
        requirePlatformOwner(await settings.lockOwnerForShare(userId), userId);
        const raw = await settings.lockRetentionRaw();
        reviewed.verify(retentionPreStateIds(raw));
        const to = acceptedRetentionDays(days);
        if (to === null) throw new RetentionRangeError();
        const now = new Date();
        const written = raw === null
          ? await settings.insertRetentionIfAbsent(String(to), userId, now)
          : await settings.updateRetentionIfCurrent(raw, String(to), userId, now);
        // A concurrent insert won, or the reviewed value is gone.
        if (!written) throw new ApiTokenActionProofError("ACTION_PROOF_IMPACT_CHANGED");
        return { from: boundedRetentionValue(raw), to };
      });
    } catch (error) {
      if (error instanceof DomainError || error instanceof ApiTokenActionProofError || error instanceof RetentionRangeError) throw error;
      throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    }
    const principal = ctx.principal;
    if (principal?.kind === "apiToken") {
      try {
        const emit = this.platformAudit?.bindPlatform({ userId, principal: { kind: "apiToken", tokenId: principal.tokenId } }, "app_admin");
        if (emit) {
          Promise.resolve(emit({ action: "platform.operation", outcome: "success", permission: "platform:audit:manage", actionProof: true,
            operationId: "audit.updateRetention", retention: { from: String(committed.from), to: committed.to } }))
            .catch(() => { /* Audit delivery never affects the operation. */ });
        }
      } catch { /* Audit delivery never affects the operation. */ }
    }
    return { retentionDays: committed.to };
  }

  private assertPlatformAuthority(ctx: RequestContext, scope: PlatformScope): void {
    if (!hasPlatformAuthority(ctx, scope)) throw new ForbiddenError("Forbidden");
  }
}

/** Defensive cap on per-event metadata size. Replaces oversized payloads
 *  with a `{ _truncated, _sizeBytes }` marker so the audit row still
 *  records the event without bloating the table. */
function capMetadata(meta: Record<string, unknown> | null): Record<string, unknown> | null {
  if (meta === null) return null;
  let json: string;
  try {
    json = JSON.stringify(meta);
  } catch {
    // Cycle or non-serializable value — don't kill the audit, just drop the metadata.
    return { _truncated: true, _reason: "non_serializable" };
  }
  if (json.length <= META_MAX_BYTES) return meta;
  return { _truncated: true, _sizeBytes: json.length };
}

export type AuthEventAuditInput = {
  userId: string;
  activeOrganizationId: string | null;
  action: string;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
};
export type AuthEventMembershipPort = Pick<OrganizationRepositoryPort, "listMemberships">;
export type AuthEventAuditSinkPort = Pick<AuditService, "log">;

/** Select the active organization or all memberships, then record each
 * audience's role. Await the full fan-out so teardown can observe completion. */
export class AuthEventAuditService {
  constructor(private readonly members: AuthEventMembershipPort, private readonly audit: AuthEventAuditSinkPort) {}

  async record(params: AuthEventAuditInput): Promise<void> {
    const targets = await this.members.listMemberships(
      params.userId,
      params.activeOrganizationId ?? undefined,
    );
    await Promise.all(
      targets.map((m) =>
        this.audit.log({
          organizationId: m.organizationId,
          actorUserId: params.userId,
          actorRole: m.role,
          action: params.action,
          targetType: "user",
          targetId: params.userId,
          metadata: params.metadata,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        }),
      ),
    );
  }
}

/** C/1 PAT audit metadata: the domain payload, then the non-overridable
 *  credential facts. A payload can never claim `actionProof`. */
export function tokenAuditMetadata(metadata: BoundAuditEvent["metadata"], tokenId: string, actionProof: boolean) {
  const { actionProof: _ignored, ...rest } = (metadata ?? {}) as Record<string, unknown>;
  return { ...rest, authMethod: "api_token", apiTokenId: tokenId, ...(actionProof ? { actionProof: true } : {}) };
}

/** I1b: metadata for an audit row a service writes in its own transaction
 *  (Board): an API-token request carries the same C/1 facts `ctx.audit` adds.
 *  Board routes have no proof-required token operations. */
export function principalAuditMetadata(ctx: { principal?: RequestPrincipal }, metadata: Record<string, unknown>): Record<string, unknown> {
  return ctx.principal?.kind === "apiToken" ? tokenAuditMetadata(metadata, ctx.principal.tokenId, false) : metadata;
}
