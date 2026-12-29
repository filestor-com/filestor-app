import { and, asc, count, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import type { DbExecutor } from "../executor";
import {
  agent, agentRelease, apiTokenActionRequest as request, auditLog, securityAuditEvent, apiTokenAuthProvenance as provenance, apiTokenMintAttempt as attempt,
  apiTokenMintIntent as intent, apiTokenSecurityState, group, groupAcl, groupMember, publishProfile, root, shareToken, userApiToken as token,
} from "../app-schema";
import { publishPreStateIds } from "../../utils/publish-prestate";
import { releaseTargetPreStateIds, releaseTuplePreStateIds } from "../../utils/agent-release-prestate";
import { retentionPreStateIds } from "../../utils/platform-audit-values";
import { readReleaseTargetPreState, readReleaseTuplePreState } from "./agent-release.repository";
import { readRetentionRaw } from "./app-settings.repository";
import { invitation, member, organization, session, user } from "../auth-schema";
import { organizationCascadeIds } from "../../utils/organization-prestate";
import { DrizzleApiTokenRateBudgetTransactionRepository } from "./api-token-rate-budget.repository";
import { DrizzleApiTokenTransactionRepository } from "./api-token.repository";
import type { ApiTokenBinding } from "../../services/api-token-lifecycle-ports";
import type {
  ApiTokenActionApprovalReadPort, ApiTokenActionApprovalView,
  ApiTokenActionBinding, ApiTokenActionBoundDeleteTransactionPort, ApiTokenActionBoundDeleteUnitOfWork,
  ApiTokenActionCleanupPort, ApiTokenActionDisplayFactsQuery, ApiTokenActionDisplayFactsRecord, ApiTokenActionDisplayReadPort,
  ApiTokenActionExpectation,
  ApiTokenActionImpactKey, ApiTokenActionImpactQuery, ApiTokenActionImpactReadPort, ApiTokenActionMemberFacts,
  ApiTokenActionOwnerFacts, ApiTokenActionResolvedTarget, ApiTokenActionTargetQuery,
  ApiTokenActionProofRepos, ApiTokenActionProofUnitOfWork,
  ApiTokenActionRequestReadPort, ApiTokenActionRequestRecord, ApiTokenActionRequestState,
  ApiTokenActionRequestTransactionPort, ApiTokenActionTokenFacts, ApiTokenPlatformImpactQuery, ApiTokenPlatformRetentionFactsRecord,
} from "../../services/api-token-action-proof-ports";
import { API_TOKEN_RETENTION_COUNT_CAP, isPlatformImpactQuery } from "../../utils/platform-action-kinds";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];
const OPEN: ApiTokenActionRequestState[] = ["pending", "approving", "approved"];
const TERMINAL: ApiTokenActionRequestState[] = ["redeemed", "denied", "canceled", "expired", "invalid"];
const MAX_VERSION = 2_147_483_647;
const RETENTION = sql`interval '15 minutes'`;
const at = (date: Date) => sql`${date.toISOString()}::timestamptz`;
const asDate = (value: unknown): Date | null => value === null || value === undefined ? null : value instanceof Date ? value : new Date(String(value));
const record = (row: typeof request.$inferSelect): ApiTokenActionRequestRecord =>
  ({ ...row, securityEpoch: row.securityEpoch === null ? null : row.securityEpoch.toString() });
const finishedNow = (now: Date) => sql<Date>`greatest(${request.createdAt}, ${request.approvingAt}, ${request.approvedAt}, ${at(now)})`;
const nextVersion = sql<number>`${request.version} + 1`;

/** A.4 dead-`approving` predicate, correlated on the request row: a bound,
 *  active action intent with an active D/1 attempt inside its applicable
 *  deadline. All four active attempt states count; `verified` until its proof
 *  deadline, the others until their pending deadline. Lock-free read: once
 *  admission has closed no attempt can be admitted, so it cannot race one. */
function liveAttempt(now: Date): SQL {
  return sql`EXISTS (SELECT 1 FROM ${intent} JOIN ${attempt} ON ${attempt.intentId} = ${intent.id}
      AND ${attempt.userId} = ${intent.userId} AND ${attempt.initialSessionId} = ${intent.initialSessionId}
    WHERE ${intent.actionRequestId} = ${request.id} AND ${intent.userId} = ${request.userId} AND ${intent.purpose} = 'action'
      AND ${intent.state} = 'active' AND ${intent.requestHash} = ${request.actionDigest}
      AND ((${attempt.state} IN ('pending', 'first_factor_complete', 'challenge_bound') AND ${attempt.pendingExpiresAt} > ${at(now)})
        OR (${attempt.state} = 'verified' AND ${attempt.proofExpiresAt} > ${at(now)})))`;
}

/** Stale by each state's effective deadline (A.4). Equality is expired. */
function stale(now: Date): SQL {
  return or(
    lte(request.hardExpiresAt, now),
    and(eq(request.state, "pending"), lte(request.admissionExpiresAt, now)),
    and(eq(request.state, "approved"), lte(request.proofExpiresAt, now)),
    and(eq(request.state, "approving"), lte(request.admissionExpiresAt, now), sql`NOT ${liveAttempt(now)}`),
  )!;
}

function uniqueViolation(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: string; constraint?: string; cause?: unknown };
    if (candidate.code) return candidate.code === "23505" && candidate.constraint === "api_token_action_request_open_uniq";
    current = candidate.cause;
  }
  return false;
}

const encodeDependents = (keys: readonly ApiTokenActionImpactKey[]) => keys.map(key => JSON.stringify(key));

/** J/4.6 account pre-state (§4.4): the binding's own user's publishing
 *  profile row, mapped by the one pure helper the handler's compare-and-set
 *  also uses. With `lock` the row is locked `FOR UPDATE` as a leaf after the
 *  request lock; an absent row locks nothing (the handler's compare-and-set is
 *  then authoritative). */
async function accountPreState(db: DbExecutor, kind: "account-handle" | "account-domain", userId: string, lock: boolean): Promise<string[]> {
  const select = db.select({ slug: publishProfile.slug, customDomain: publishProfile.customDomain,
    customDomainVerifiedAt: publishProfile.customDomainVerifiedAt, customDomainCloudflareHostnameId: publishProfile.customDomainCloudflareHostnameId })
    .from(publishProfile).where(eq(publishProfile.userId, userId));
  const [row] = lock ? await select.for("update") : await select;
  return publishPreStateIds(kind === "account-handle" ? "handle" : "domain", row ?? null);
}

/** K/1b platform pre-state (docs/design/api-token-platform-authority.md §6.2–
 *  §6.4): raw global catalog or setting rows, mapped by the one pure helper
 *  the handler's compare-and-set also uses. With `lock` (redemption, after the
 *  request lock) the domain lock is a leaf: `agent_release` in SHARE mode
 *  (blocks every catalog insert/delete until commit, never a plain SELECT and
 *  never another redemption), or the `app_settings` row `FOR UPDATE`. */
async function platformPreState(db: DbExecutor, query: ApiTokenPlatformImpactQuery, lock: boolean): Promise<string[]> {
  if (query.kind === "platform-retention") return retentionPreStateIds(await readRetentionRaw(db, lock));
  if (lock) await db.execute(sql`LOCK TABLE ${agentRelease} IN SHARE MODE`);
  if (query.kind === "platform-release-tuple") {
    const rows = await readReleaseTuplePreState(db, query);
    return releaseTuplePreStateIds(query, rows.tuple, rows.sameHash);
  }
  if (query.kind === "platform-release-target") {
    const rows = await readReleaseTargetPreState(db, query.releaseId);
    return releaseTargetPreStateIds(query.releaseId, rows.target, rows.tuple);
  }
  throw new Error("Unsupported impact query");
}

/** F/2b `organization-cascade` (docs/design/api-token-organization-mutations.md
 *  §7.3): the bound organization's member and invitation IDs, read WITHOUT
 *  locks in both the find-or-create and the redemption transaction. Member
 *  rows precede the request in the canonical order, so they may not be locked
 *  after it; the deletion's own transaction re-reads them under MED-597's
 *  organization and member locks and is authoritative. */
export async function readOrganizationCascadeIds(db: DbExecutor, organizationId: string): Promise<string[]> {
  const members = await db.select({ id: member.id }).from(member).where(eq(member.organizationId, organizationId)).orderBy(asc(member.id));
  const invitations = await db.select({ id: invitation.id }).from(invitation).where(eq(invitation.organizationId, organizationId)).orderBy(asc(invitation.id));
  return organizationCascadeIds(members.map(row => row.id), invitations.map(row => row.id));
}

/** The dependent set of one cascading delete, confined to the bound workspace.
 *  With `lock`, it is stable until the transaction ends (A.11):
 *  - every dependent table references its parent by a foreign key
 *    (`group_acl.root_id`/`share_token.root_id` → root, `group_member.group_id`/
 *    `group_acl.group_id` → group), so the parent `FOR UPDATE` blocks every
 *    concurrent dependent insert, whose FK check takes `FOR KEY SHARE`;
 *  - the dependent rows themselves are locked `FOR UPDATE`, which blocks a
 *    concurrent change or removal;
 *  - `root.agent_id` has NO foreign key to `agent`, so an agent's roots are
 *    stabilized by `LOCK TABLE root IN SHARE ROW EXCLUSIVE MODE`, which blocks
 *    every concurrent root insert/update/delete (and is self-exclusive) for
 *    the duration of this short transaction;
 *  - a root delete takes `ROW EXCLUSIVE` on `root` first, the mode its DELETE
 *    needs anyway, so it orders against the agent path's table lock before
 *    any row lock and the two cannot deadlock.
 *  The table lock always comes first, then parents, then dependents. */
async function dependents(db: DbExecutor, query: ApiTokenActionImpactQuery, lock: boolean): Promise<ApiTokenActionImpactKey[]> {
  const locked = <T>(statement: { for(mode: "update"): T } & T): T => (lock ? statement.for("update") : statement);
  const rootCascade = async (rootIds: readonly string[]): Promise<ApiTokenActionImpactKey[]> => {
    // The `root_id` FK cascades that carry access: group ACL grants and every
    // share/publish link. The search index rows are a derived cache of the
    // root's own content and are not part of the reviewed set (A.11).
    if (!rootIds.length) return [];
    const acls = await locked(db.select({ groupId: groupAcl.groupId, rootId: groupAcl.rootId, path: groupAcl.path }).from(groupAcl)
      .where(inArray(groupAcl.rootId, [...rootIds])).orderBy(asc(groupAcl.rootId), asc(groupAcl.groupId), asc(groupAcl.path)));
    const shares = await locked(db.select({ shareId: shareToken.id }).from(shareToken)
      .where(inArray(shareToken.rootId, [...rootIds])).orderBy(asc(shareToken.id)));
    return [...acls.map(row => ["acl", row.groupId, row.rootId, row.path] as const), ...shares.map(row => ["share", row.shareId] as const)];
  };
  switch (query.kind) {
    case "agent-roots": {
      // AgentService.delete removes these roots (RootRepository.deleteByAgent);
      // each removal cascades the root's group ACL grants and share links.
      if (lock) {
        await db.execute(sql`LOCK TABLE ${root} IN SHARE ROW EXCLUSIVE MODE`);
        await db.select({ id: agent.id }).from(agent).where(and(eq(agent.id, query.agentId), eq(agent.organizationId, query.organizationId))).for("update");
      }
      const roots = await locked(db.select({ id: root.id }).from(root)
        .where(and(eq(root.organizationId, query.organizationId), eq(root.agentId, query.agentId))).orderBy(asc(root.id)));
      const rootIds = roots.map(row => row.id);
      return [...rootIds.map(rootId => ["root", rootId] as const), ...await rootCascade(rootIds)];
    }
    case "root-cascade": {
      // RootRepository.deleteById matches the bound workspace only.
      if (lock) await db.execute(sql`LOCK TABLE ${root} IN ROW EXCLUSIVE MODE`);
      const [target] = await locked(db.select({ id: root.id }).from(root)
        .where(and(eq(root.id, query.rootId), eq(root.organizationId, query.organizationId))));
      return target ? rootCascade([target.id]) : [];
    }
    case "group-cascade": {
      // GroupRepository.deleteGroup matches the bound workspace only; the
      // FK cascade removes the group's members and ACL grants.
      const [target] = await locked(db.select({ id: group.id }).from(group)
        .where(and(eq(group.id, query.groupId), eq(group.organizationId, query.organizationId))));
      if (!target) return [];
      const members = await locked(db.select({ userId: groupMember.userId }).from(groupMember)
        .where(eq(groupMember.groupId, target.id)).orderBy(asc(groupMember.userId)));
      const acls = await locked(db.select({ groupId: groupAcl.groupId, rootId: groupAcl.rootId, path: groupAcl.path }).from(groupAcl)
        .where(eq(groupAcl.groupId, target.id)).orderBy(asc(groupAcl.rootId), asc(groupAcl.path)));
      return [...members.map(row => ["member", row.userId] as const), ...acls.map(row => ["acl", row.groupId, row.rootId, row.path] as const)];
    }
    default: throw new Error("Unsupported impact query");
  }
}

/** Handler-time bound delete (A.11): one short primary transaction that locks
 *  the dependent set, lets the service compare its fingerprint, then runs the
 *  exact statements of the domain delete. Locks are mechanical; the
 *  comparison and refusal stay in the service. */
export class DrizzleApiTokenActionBoundDeleteRepository implements ApiTokenActionBoundDeleteTransactionPort {
  #locked: string | null = null;
  constructor(private readonly db: Transaction) {}
  async lockDependentIds(query: ApiTokenActionImpactQuery): Promise<string[]> {
    const ids = encodeDependents(await dependents(this.db, query, true));
    this.#locked = JSON.stringify(query);
    return ids;
  }
  async deleteTarget(query: ApiTokenActionImpactQuery): Promise<void> {
    if (this.#locked !== JSON.stringify(query)) throw new Error("Bound delete requires its locked dependent set");
    switch (query.kind) {
      case "root-cascade":
        // RootRepository.deleteById.
        await this.db.delete(root).where(and(eq(root.id, query.rootId), eq(root.organizationId, query.organizationId)));
        return;
      case "agent-roots":
        // AgentService.delete: RootRepository.deleteByAgent, then AgentRepository.deleteById.
        await this.db.delete(root).where(and(eq(root.agentId, query.agentId), eq(root.organizationId, query.organizationId)));
        await this.db.delete(agent).where(and(eq(agent.id, query.agentId), eq(agent.organizationId, query.organizationId)));
        return;
      case "group-cascade":
        // GroupRepository.deleteGroup; the FK cascade removes members and grants.
        await this.db.delete(group).where(and(eq(group.id, query.groupId), eq(group.organizationId, query.organizationId)));
        return;
      default: throw new Error("Unsupported impact query");
    }
  }
}

export class DrizzleApiTokenActionBoundDeleteUnitOfWork implements ApiTokenActionBoundDeleteUnitOfWork {
  constructor(private readonly db: AppDb) {}
  run<T>(work: (repo: ApiTokenActionBoundDeleteTransactionPort) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => work(new DrizzleApiTokenActionBoundDeleteRepository(tx)), { isolationLevel: "read committed", accessMode: "read write" });
  }
}

const enum Phase { None, Owner, Security, Member, Token, Request }

/** Transaction-bound J/4 persistence (§4.8, A.3). Each method enforces the
 *  global order owner → security → member → token → request; budget rows are
 *  charged after it by the separate budget repository on the same transaction.
 *  Locks are mechanical; authorization decisions stay in the service. */
export class DrizzleApiTokenActionRequestRepository implements ApiTokenActionRequestTransactionPort, ApiTokenActionImpactReadPort,
  ApiTokenActionDisplayReadPort {
  #ownerId: string | null = null;
  #phase = Phase.None;
  constructor(private readonly db: Transaction) {}

  async lockOwner(userId: string): Promise<ApiTokenActionOwnerFacts | null> {
    if (this.#ownerId !== null && this.#ownerId !== userId) throw new Error("API token action lock order violation");
    this.advance(Phase.Owner);
    // K/1b: the stored appRole and enrolled-MFA flag are separate fields
    // from the Better Auth `role` (§6.4).
    const [row] = await this.db.select({ id: user.id, banned: user.banned, banExpires: user.banExpires, role: user.role,
      appRole: user.appRole, twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, userId)).for("update");
    if (row) this.#ownerId = userId;
    return row ?? null;
  }

  async lockSecurityEpoch(): Promise<string> {
    const ownerId = this.requireOwner();
    this.advance(Phase.Security);
    const [state] = await this.db.select({ epoch: apiTokenSecurityState.epoch }).from(apiTokenSecurityState)
      .where(eq(apiTokenSecurityState.userId, ownerId)).for("update");
    if (!state || state.epoch < 0n) throw new Error("Issuance security state unavailable");
    return state.epoch.toString();
  }

  async lockMember(binding: ApiTokenBinding): Promise<ApiTokenActionMemberFacts | null> {
    this.requireOwner(binding.userId);
    this.advance(Phase.Member);
    const [row] = await this.db.select({ id: member.id, userId: member.userId, organizationId: member.organizationId, role: member.role })
      .from(member).where(and(eq(member.id, binding.memberId), eq(member.userId, binding.userId), eq(member.organizationId, binding.organizationId)))
      .for("update");
    return row ?? null;
  }

  async lockToken(binding: ApiTokenActionBinding): Promise<ApiTokenActionTokenFacts | null> {
    this.requireOwner(binding.userId);
    this.advance(Phase.Token);
    const [row] = await this.db.select({ tokenId: token.id, userId: token.userId, organizationId: token.organizationId,
      memberId: token.memberId, revokedAt: token.revokedAt, expiresAt: token.expiresAt }).from(token)
      .where(and(eq(token.id, binding.tokenId), eq(token.userId, binding.userId), eq(token.organizationId, binding.organizationId),
        eq(token.memberId, binding.memberId))).for("update");
    return row ?? null;
  }

  async expireStale(userId: string, now: Date): Promise<number> {
    this.requireOwner(userId);
    this.advance(Phase.Request);
    const rows = await this.db.update(request).set({ state: "expired", version: nextVersion, finishedAt: finishedNow(now) })
      .where(and(eq(request.userId, userId), inArray(request.state, OPEN), lt(request.version, MAX_VERSION), stale(now)))
      .returning({ id: request.id });
    return rows.length;
  }

  async lockOpenByDigest(binding: ApiTokenActionBinding, actionDigest: string): Promise<ApiTokenActionRequestRecord | null> {
    this.requireOwner(binding.userId);
    this.advance(Phase.Request);
    const [row] = await this.db.select().from(request).where(and(this.bound(binding), eq(request.actionDigest, actionDigest),
      inArray(request.state, OPEN))).for("update");
    return row ? record(row) : null;
  }

  async countOpen(binding: ApiTokenActionBinding) {
    this.requireOwner(binding.userId);
    this.advance(Phase.Request);
    const deadline = sql`CASE ${request.state} WHEN 'pending' THEN ${request.admissionExpiresAt}
      WHEN 'approved' THEN ${request.proofExpiresAt} ELSE ${request.hardExpiresAt} END`;
    const [row] = await this.db.select({
      token: sql<number>`count(*) FILTER (WHERE ${request.tokenId} = ${binding.tokenId})::int`,
      user: sql<number>`count(*)::int`,
      nextToken: sql<unknown>`min(${deadline}) FILTER (WHERE ${request.tokenId} = ${binding.tokenId})`,
      nextUser: sql<unknown>`min(${deadline})`,
    }).from(request).where(and(eq(request.userId, binding.userId), inArray(request.state, OPEN)));
    return { token: Number(row?.token ?? 0), user: Number(row?.user ?? 0),
      nextTokenExpiry: asDate(row?.nextToken), nextUserExpiry: asDate(row?.nextUser) };
  }

  async insert(row: ApiTokenActionRequestRecord): Promise<"inserted" | "duplicate"> {
    this.requireOwner(row.userId);
    this.advance(Phase.Request);
    if (row.state !== "pending" || row.version !== 0) throw new Error("New action request state required");
    try {
      // Own savepoint: a lost unique race leaves the caller's transaction usable.
      await this.db.transaction(savepoint => savepoint.insert(request).values({ ...row, securityEpoch: null }));
      return "inserted";
    } catch (error) {
      if (uniqueViolation(error)) return "duplicate";
      throw error;
    }
  }

  /** Only the locked owner's own rows: a foreign reference is never locked. */
  async lockRequest(requestId: string): Promise<ApiTokenActionRequestRecord | null> {
    const ownerId = this.requireOwner();
    this.advance(Phase.Request);
    const [row] = await this.db.select().from(request).where(and(eq(request.id, requestId), eq(request.userId, ownerId))).for("update");
    return row ? record(row) : null;
  }

  async hasLiveAttempt(row: ApiTokenActionRequestRecord, now: Date): Promise<boolean> {
    this.requireOwner(row.userId);
    return hasLiveAttempt(this.db, row.id, now);
  }

  async compareAndSwap(expected: ApiTokenActionExpectation, next: ApiTokenActionRequestRecord): Promise<ApiTokenActionRequestRecord | null> {
    const ownerId = this.requireOwner();
    this.advance(Phase.Request);
    if (next.id !== expected.requestId || next.userId !== ownerId || next.version !== expected.version + 1) {
      throw new Error("Immutable action request binding changed");
    }
    // Only lifecycle columns are written; once set they can never change.
    const immutable = (column: typeof request.approvingAt | typeof request.approvedAt | typeof request.proofExpiresAt
      | typeof request.redeemedAt, value: Date | null) => or(isNull(column), value === null ? sql`false` : eq(column, value));
    const [updated] = await this.db.update(request).set({
      state: next.state, version: next.version, approvingAt: next.approvingAt, approvedAt: next.approvedAt,
      securityEpoch: next.securityEpoch === null ? null : BigInt(next.securityEpoch), proofExpiresAt: next.proofExpiresAt,
      redeemedAt: next.redeemedAt, finishedAt: next.finishedAt,
    }).where(and(eq(request.id, expected.requestId), eq(request.userId, ownerId), eq(request.version, expected.version),
      eq(request.state, expected.state), lt(request.version, MAX_VERSION),
      immutable(request.approvingAt, next.approvingAt), immutable(request.approvedAt, next.approvedAt),
      immutable(request.proofExpiresAt, next.proofExpiresAt), immutable(request.redeemedAt, next.redeemedAt),
      or(isNull(request.securityEpoch), next.securityEpoch === null ? sql`false` : eq(request.securityEpoch, BigInt(next.securityEpoch))),
    )).returning();
    return updated ? record(updated) : null;
  }

  /** Plain reads inside the bound workspace; the dependent set is bound by a
   *  keyed fingerprint at creation and recomputed at redemption. Each query
   *  returns exactly the rows the matching domain delete removes (A.11). */
  async dependentIds(query: ApiTokenActionImpactQuery): Promise<string[]> {
    if (query.kind === "account-handle" || query.kind === "account-domain") return accountPreState(this.db, query.kind, query.userId, false);
    if (isPlatformImpactQuery(query)) return platformPreState(this.db, query, false);
    if (query.kind === "organization-cascade") return readOrganizationCascadeIds(this.db, query.organizationId);
    return encodeDependents(await dependents(this.db, query, false));
  }

  /** Redemption: the same set under the parent and dependent locks, taken
   *  after the request lock (the domain rows are leaves of the J/4 order). */
  async lockDependentIds(query: ApiTokenActionImpactQuery): Promise<string[]> {
    this.requireOwner();
    this.advance(Phase.Request);
    if (query.kind === "account-handle" || query.kind === "account-domain") {
      // Only the locked owner's own profile is ever locked (TA5).
      this.requireOwner(query.userId);
      return accountPreState(this.db, query.kind, query.userId, true);
    }
    if (isPlatformImpactQuery(query)) return platformPreState(this.db, query, true);
    // F/2b: a plain read, never a lock after the request (see the helper).
    if (query.kind === "organization-cascade") return readOrganizationCascadeIds(this.db, query.organizationId);
    return encodeDependents(await dependents(this.db, query, true));
  }

  /** J/4.6 display-only facts (decision 45): raw rows, two plain reads, no
   *  lock, no policy and no provider configuration. Routability is evaluated
   *  by the service-layer evaluator, never here. */
  async readFacts(query: ApiTokenActionDisplayFactsQuery, now: Date): Promise<ApiTokenActionDisplayFactsRecord | ApiTokenPlatformRetentionFactsRecord> {
    if (query?.kind === "platform-retention") return this.readRetentionFacts(query.cutoffDays, now);
    if (query?.kind !== "own-publishing") throw new Error("Unsupported display facts query");
    this.requireOwner(query.userId);
    // Exactly the pretty-alias join's share predicate (ShareRepository
    // findPageByProfileAlias), counted across every workspace: the user's own
    // live, unexpired page shares with a page slug.
    const [pages] = await this.db.select({ value: count() }).from(shareToken).where(and(
      eq(shareToken.createdByUserId, query.userId), eq(shareToken.kind, "page"), isNotNull(shareToken.pageSlug),
      isNull(shareToken.revokedAt), or(isNull(shareToken.expiresAt), gt(shareToken.expiresAt, now))));
    const [profile] = await this.db.select({ customDomain: publishProfile.customDomain, verifiedAt: publishProfile.customDomainVerifiedAt,
      cloudflareHostnameId: publishProfile.customDomainCloudflareHostnameId, cloudflareStatus: publishProfile.customDomainCloudflareStatus,
      cloudflareSslStatus: publishProfile.customDomainCloudflareSslStatus, cloudflareError: publishProfile.customDomainCloudflareError })
      .from(publishProfile).where(eq(publishProfile.userId, query.userId));
    return { aliasPages: Number(pages?.value ?? 0), profile: profile ?? null };
  }

  /** K/1b `platform-retention` facts (decision 20): raw values only, plain
   *  unlocked reads on the find-or-create transaction after its clock sample:
   *  the stored raw setting and the counts of org and security audit rows
   *  older than `now − cutoffDays`, each capped by a LIMIT subquery. */
  private async readRetentionFacts(cutoffDays: number, now: Date): Promise<ApiTokenPlatformRetentionFactsRecord> {
    this.requireOwner();
    if (!Number.isSafeInteger(cutoffDays) || cutoffDays < 1) throw new Error("Invalid retention facts query");
    const cutoff = new Date(now.getTime() - cutoffDays * 86_400_000);
    const limit = API_TOKEN_RETENTION_COUNT_CAP + 1;
    const capped = async (table: typeof auditLog | typeof securityAuditEvent) => {
      const { rows } = await this.db.execute(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM ${table}
        WHERE ${table.createdAt} < ${cutoff.toISOString()}::timestamptz LIMIT ${limit}) AS older`);
      return Number((rows[0] as { n: number } | undefined)?.n ?? 0);
    };
    const observedRaw = await readRetentionRaw(this.db, false);
    return { kind: "platform-retention", observedRaw, auditLog: await capped(auditLog), securityAudit: await capped(securityAuditEvent) };
  }

  /** Display names, read only inside the bound workspace (decision 9). */
  async resolveTargets(organizationId: string, queries: readonly ApiTokenActionTargetQuery[]): Promise<Array<ApiTokenActionResolvedTarget | null>> {
    const resolved: Array<ApiTokenActionResolvedTarget | null> = [];
    for (const query of queries) {
      switch (query.kind) {
        case "root": {
          const [row] = await this.db.select({ id: root.id, name: root.name, provider: root.provider, readMode: root.readMode }).from(root)
            .where(and(eq(root.id, query.id), eq(root.organizationId, organizationId)));
          resolved.push(row ? { kind: "root", ...row } : null);
          break;
        }
        case "agent": {
          const [row] = await this.db.select({ id: agent.id, name: agent.name }).from(agent)
            .where(and(eq(agent.id, query.id), eq(agent.organizationId, organizationId)));
          resolved.push(row ? { kind: "agent", ...row } : null);
          break;
        }
        case "group": {
          const [row] = await this.db.select({ id: group.id, name: group.name }).from(group)
            .where(and(eq(group.id, query.id), eq(group.organizationId, organizationId)));
          resolved.push(row ? { kind: "group", ...row } : null);
          break;
        }
        case "member": {
          // Only a member of the bound workspace resolves to a name.
          const [row] = await this.db.select({ userId: user.id, name: user.name }).from(member).innerJoin(user, eq(user.id, member.userId))
            .where(and(eq(member.userId, query.userId), eq(member.organizationId, organizationId))).limit(1);
          resolved.push(row ? { kind: "member", ...row } : null);
          break;
        }
        case "membership": {
          // Only a member row of the bound organization resolves to a name.
          const [row] = await this.db.select({ memberId: member.id, userId: member.userId, name: user.name, role: member.role }).from(member)
            .innerJoin(user, eq(user.id, member.userId)).where(and(eq(member.id, query.memberId), eq(member.organizationId, organizationId)));
          resolved.push(row ? { kind: "membership", ...row } : null);
          break;
        }
        default: throw new Error("Unsupported display target");
      }
    }
    return resolved;
  }

  private bound(binding: ApiTokenActionBinding) {
    return and(eq(request.tokenId, binding.tokenId), eq(request.userId, binding.userId),
      eq(request.organizationId, binding.organizationId), eq(request.memberId, binding.memberId));
  }
  private advance(phase: Phase): void {
    if (phase < this.#phase) throw new Error("API token action lock order violation");
    this.#phase = phase;
  }
  private requireOwner(userId?: string): string {
    if (this.#ownerId === null || (userId !== undefined && userId !== this.#ownerId)) throw new Error("API token action owner lock required");
    return this.#ownerId;
  }
}

async function hasLiveAttempt(db: DbExecutor, requestId: string, now: Date): Promise<boolean> {
  const [row] = await db.select({ live: sql<boolean>`${liveAttempt(now)}` }).from(request).where(eq(request.id, requestId));
  return row?.live === true;
}

/** One primary READ COMMITTED transaction per J/4 operation. */
export class DrizzleApiTokenActionProofUnitOfWork implements ApiTokenActionProofUnitOfWork {
  constructor(private readonly db: AppDb) {}
  run<T>(work: (repos: ApiTokenActionProofRepos) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => {
      const requests = new DrizzleApiTokenActionRequestRepository(tx);
      return work({ requests, budget: new DrizzleApiTokenRateBudgetTransactionRepository(tx), impacts: requests, displays: requests,
        tokens: new DrizzleApiTokenTransactionRepository(tx) });
    }, { isolationLevel: "read committed", accessMode: "read write" });
  }
}

/** Lock-free status reads against the primary. */
export class DrizzleApiTokenActionRequestReadRepository implements ApiTokenActionRequestReadPort {
  constructor(private readonly db: AppDb) {}
  async findRequest(requestId: string): Promise<ApiTokenActionRequestRecord | null> {
    const [row] = await this.db.select().from(request).where(eq(request.id, requestId)).limit(1);
    return row ? record(row) : null;
  }
  hasLiveAttempt(row: ApiTokenActionRequestRecord, now: Date): Promise<boolean> { return hasLiveAttempt(this.db, row.id, now); }
}

/** J/4.3 session approval reads (§5.4): lock-free primary reads of one
 *  user's own requests with the requesting token's name and public ID and
 *  the bound workspace. Never selects the token's secret hash. */
export class DrizzleApiTokenActionApprovalReadRepository implements ApiTokenActionApprovalReadPort {
  constructor(private readonly db: AppDb) {}
  private select() {
    return this.db.select({ request, token: { id: token.id, name: token.name, createdAt: token.createdAt },
      organization: { id: organization.id, name: organization.name } }).from(request)
      .innerJoin(token, and(eq(token.id, request.tokenId), eq(token.userId, request.userId),
        eq(token.organizationId, request.organizationId), eq(token.memberId, request.memberId)))
      .leftJoin(organization, eq(organization.id, request.organizationId));
  }
  private view(row: { request: typeof request.$inferSelect; token: ApiTokenActionApprovalView["token"];
    organization: { id: string; name: string } | null }, organizationId: string): ApiTokenActionApprovalView {
    return { request: record(row.request), token: row.token, organization: row.organization ?? { id: organizationId, name: null } };
  }
  async listOpen(userId: string, limit: number): Promise<ApiTokenActionApprovalView[]> {
    const rows = await this.select().where(and(eq(request.userId, userId), inArray(request.state, OPEN)))
      .orderBy(sql`${request.createdAt} DESC`, asc(request.id)).limit(limit);
    return rows.map(row => this.view(row, row.request.organizationId));
  }
  async find(userId: string, requestId: string): Promise<ApiTokenActionApprovalView | null> {
    const [row] = await this.select().where(and(eq(request.id, requestId), eq(request.userId, userId))).limit(1);
    return row ? this.view(row, row.request.organizationId) : null;
  }
  hasLiveAttempt(row: ApiTokenActionRequestRecord, now: Date): Promise<boolean> { return hasLiveAttempt(this.db, row.id, now); }
}

class CleanupSkipped extends Error {}

/** Cleanup-only session reservation (A.4): the linked D/1 rows' session
 *  parents, sorted, same user, FOR KEY SHARE, with NO liveness or
 *  impersonation check (expired and impersonated sessions still own intents).
 *  It blocks a concurrent session DELETE before either side touches a child
 *  row, without changing any MED-484 writer. D/1 `lockBinding` is untouched;
 *  missing parents are skipped because their cascade already removed them. */
export async function lockCleanupParents(db: DbExecutor, userId: string, sessionIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(sessionIds)].sort();
  if (!ids.length) return [];
  const rows = await db.select({ id: session.id }).from(session)
    .where(and(eq(session.userId, userId), inArray(session.id, ids))).orderBy(asc(session.id)).for("key share");
  return rows.map(row => row.id);
}

/** Linked D/1 rows of the given requests and every session they reference. */
async function linkedRows(db: DbExecutor, userId: string, requestIds: readonly string[], lock: boolean) {
  if (!requestIds.length) return { intents: [] as string[], attempts: [] as string[], sessions: [] as string[] };
  const intentQuery = db.select({ id: intent.id, sessionId: intent.initialSessionId }).from(intent)
    .where(and(eq(intent.userId, userId), inArray(intent.actionRequestId, [...requestIds]))).orderBy(asc(intent.id));
  const intents = lock ? await intentQuery.for("update") : await intentQuery;
  const intentIds = intents.map(row => row.id);
  if (!intentIds.length) return { intents: [], attempts: [], sessions: [] };
  const attemptQuery = db.select({ id: attempt.id, sessionId: attempt.finalSessionId }).from(attempt)
    .where(inArray(attempt.intentId, intentIds)).orderBy(asc(attempt.id));
  const attempts = lock ? await attemptQuery.for("update") : await attemptQuery;
  const attemptIds = attempts.map(row => row.id);
  const provenanceQuery = db.select({ id: provenance.attemptId, sessionId: provenance.candidateSessionId }).from(provenance)
    .where(inArray(provenance.attemptId, attemptIds.length ? attemptIds : [""])).orderBy(asc(provenance.attemptId));
  const provenances = lock ? await provenanceQuery.for("update") : await provenanceQuery;
  const sessions = [...intents, ...attempts, ...provenances].map(row => row.sessionId).filter((id): id is string => id !== null);
  return { intents: intentIds, attempts: attemptIds, sessions: [...new Set(sessions)].sort() };
}

/** D/4-order removal of linked D/1 rows: sessions (KEY SHARE) → intents →
 *  attempts → provenance, then DELETE the intents (cascading the rest). Fails
 *  closed if the locked set references a session that was not reserved. */
async function removeLinkedIntents(tx: Transaction, userId: string, requestIds: readonly string[]): Promise<void> {
  const before = await linkedRows(tx, userId, requestIds, false);
  const reserved = new Set(await lockCleanupParents(tx, userId, before.sessions));
  const locked = await linkedRows(tx, userId, requestIds, true);
  // Every session a locked child still references must be reserved, and no
  // intent may have appeared after the first read; otherwise retry later.
  if (locked.sessions.some(id => !reserved.has(id)) || locked.intents.some(id => !before.intents.includes(id))) throw new CleanupSkipped();
  if (locked.intents.length) await tx.delete(intent).where(and(eq(intent.userId, userId), inArray(intent.id, locked.intents)));
}

/** Cleanup and ordered deletion, one short primary transaction each, in the
 *  D/4 order owner → security → member → session parents → intent → attempt
 *  → provenance → token → request. No transaction spans another. */
export class DrizzleApiTokenActionCleanupRepository implements ApiTokenActionCleanupPort {
  constructor(private readonly db: AppDb) {}

  async expirePastHard(now: Date, limit: number): Promise<number> {
    // Request rows only (a subsequence of the global order); contended rows
    // are skipped, and a concurrent winner's state is re-checked by WHERE.
    const rows = await this.db.update(request).set({ state: "expired", version: nextVersion, finishedAt: finishedNow(now) })
      .where(and(inArray(request.state, OPEN), lte(request.hardExpiresAt, now), lt(request.version, MAX_VERSION),
        inArray(request.id, this.db.select({ id: request.id }).from(request)
          .where(and(inArray(request.state, OPEN), lte(request.hardExpiresAt, now)))
          .orderBy(asc(request.hardExpiresAt), asc(request.id)).limit(limit).for("update", { skipLocked: true }))))
      .returning({ id: request.id });
    return rows.length;
  }

  async listDeletable(now: Date, limit: number): Promise<string[]> {
    const rows = await this.db.select({ id: request.id }).from(request).where(this.retained(now))
      .orderBy(asc(request.hardExpiresAt), asc(request.id)).limit(limit);
    return rows.map(row => row.id);
  }

  async deleteRetained(requestId: string, now: Date): Promise<"deleted" | "skipped"> {
    try {
      return await this.db.transaction(async tx => {
        const [candidate] = await tx.select({ userId: request.userId, organizationId: request.organizationId, memberId: request.memberId })
          .from(request).where(and(eq(request.id, requestId), this.retained(now)));
        if (!candidate) return "skipped" as const;
        // A contended owner is skipped, never waited on, by the sweeper.
        const [owner] = await tx.select({ id: user.id }).from(user).where(eq(user.id, candidate.userId)).for("update", { skipLocked: true });
        if (!owner) return "skipped" as const;
        if (!await this.lockSecurityAndMember(tx, candidate)) return "skipped" as const;
        await removeLinkedIntents(tx, candidate.userId, [requestId]);
        const [locked] = await tx.select({ id: request.id }).from(request)
          .where(and(eq(request.id, requestId), eq(request.userId, candidate.userId), this.retained(now))).for("update");
        if (!locked) throw new CleanupSkipped();
        await tx.delete(request).where(eq(request.id, requestId));
        return "deleted" as const;
      }, { isolationLevel: "read committed", accessMode: "read write" });
    } catch (error) {
      if (error instanceof CleanupSkipped) return "skipped";
      throw error;
    }
  }

  async deleteTokenOrdered(binding: ApiTokenActionBinding): Promise<boolean> {
    return this.db.transaction(async tx => {
      const [owner] = await tx.select({ id: user.id }).from(user).where(eq(user.id, binding.userId)).for("update");
      if (!owner || !await this.lockSecurityAndMember(tx, binding)) return false;
      const requestRows = await tx.select({ id: request.id }).from(request).where(and(eq(request.tokenId, binding.tokenId),
        eq(request.userId, binding.userId), eq(request.organizationId, binding.organizationId), eq(request.memberId, binding.memberId)));
      await removeLinkedIntents(tx, binding.userId, requestRows.map(row => row.id));
      const [locked] = await tx.select({ id: token.id }).from(token).where(and(eq(token.id, binding.tokenId), eq(token.userId, binding.userId),
        eq(token.organizationId, binding.organizationId), eq(token.memberId, binding.memberId))).for("update");
      if (!locked) return false;
      await tx.select({ id: request.id }).from(request).where(eq(request.tokenId, binding.tokenId)).orderBy(asc(request.id)).for("update");
      // The FK cascade removes the token's requests; a linked intent that
      // somehow remains fails this statement under NO ACTION.
      await tx.delete(token).where(eq(token.id, binding.tokenId));
      return true;
    }, { isolationLevel: "read committed", accessMode: "read write" });
  }

  private async lockSecurityAndMember(tx: Transaction, binding: ApiTokenBinding): Promise<boolean> {
    const [state] = await tx.select({ id: apiTokenSecurityState.userId }).from(apiTokenSecurityState)
      .where(eq(apiTokenSecurityState.userId, binding.userId)).for("update");
    if (!state) throw new Error("Issuance security state unavailable");
    const [row] = await tx.select({ id: member.id }).from(member).where(and(eq(member.id, binding.memberId),
      eq(member.userId, binding.userId), eq(member.organizationId, binding.organizationId))).for("update");
    return !!row;
  }

  /** §4.6 retention: terminal, and now ≥ max(hard deadline, finished + 15 min). */
  private retained(now: Date) {
    return and(inArray(request.state, TERMINAL), lte(request.hardExpiresAt, now),
      sql`${request.finishedAt} + ${RETENTION} <= ${at(now)}`);
  }
}
