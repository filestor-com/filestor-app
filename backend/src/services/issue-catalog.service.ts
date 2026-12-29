import { BOARD_KEY_PATTERN } from "@filestor/shared/boards";
import { hasPermission } from "../permissions";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { boardRoleTier, type BoardRoleTier } from "./board-access.service";
import type { BoardAuditRequest, BoardReadScope } from "./board-ports";
import { peekIdempotent, requireRequestKey, runIdempotent } from "./board-receipts";
import { ISSUE_DELETE_KIND, ISSUE_DELETE_VERSION } from "./issue-delete.consumer";
import { BOARD_LIMIT_PER_WORKSPACE, supportsWorkspaceDatabase } from "./board.service";
import type { IssueCatalogTransaction, IssueDatabaseRecord, IssueSettingsChange, NewIssueDatabase } from "./issue-catalog-ports";
import { accessChanges, checkRevision, revision, settings } from "./issue-catalog-policy";
import { IssueError, receiptFailure } from "./issue-errors";
import { IssueStorageError, type IssueStore } from "./issue-store-ports";
import type { RequestContext } from "./request-context";
import type { UnitOfWork } from "./unit-of-work";

export interface CreateIssueDatabase extends Omit<NewIssueDatabase, "id" | "organizationId"> {
  key: string;
}

function normalize(input: CreateIssueDatabase) {
  if (!BOARD_KEY_PATTERN.test(input.key) || !input.rootId) throw new IssueError("ISSUE_DATABASE_INVALID_INPUT");
  const { name, readMode, groupIds } = settings(input);
  if (!name || !readMode || !groupIds) throw new IssueError("ISSUE_DATABASE_INVALID_INPUT");
  return { key: input.key, name, readMode, rootId: input.rootId, groupIds };
}

type Grant = "issues:read" | "issues:write" | "issues:manage";

function requireActor(ctx: RequestContext, ...allowed: Grant[]) {
  const { principal } = ctx;
  if (!boardRoleTier(ctx.member.role) || (principal?.kind === "apiToken" && !allowed.some(scope => principal.scopes.includes(scope)))) {
    throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
  }
}

async function actor(tx: IssueCatalogTransaction, ctx: RequestContext, creating = false) {
  const role = await tx.receipts.findMemberRole(ctx.organizationId, ctx.user.id);
  const tier = boardRoleTier(role);
  if (!role || !tier || (creating && (tier !== "manager" || !hasPermission(role, { roots: ["manage"] })))) {
    throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
  }
  const scope: BoardReadScope = tier === "viewer" ? { kind: "viewer", userId: ctx.user.id } : { kind: "all" };
  return { role, tier, scope };
}

async function liveManager(tx: IssueCatalogTransaction, ctx: RequestContext) {
  if ((await actor(tx, ctx)).tier !== "manager") throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
}

export interface ReadableIssueDatabase {
  showPair: boolean;
  database: IssueDatabaseRecord;
  groupIds: string[] | null;
  capabilities: { read: boolean; write: boolean; manage: boolean };
}

function readable(ctx: RequestContext, tier: BoardRoleTier, database: IssueDatabaseRecord, groupIds: string[] | null): ReadableIssueDatabase {
  const write = tier !== "viewer" && !database.archivedAt;
  return { showPair: ctx.principal?.kind !== "apiToken" && tier !== "viewer", database, groupIds, capabilities: { read: true, write, manage: tier === "manager" } };
}

export class IssueCatalogService {
  constructor(
    private readonly uow: UnitOfWork<IssueCatalogTransaction>,
    private readonly store: Pick<IssueStore, "create">,
    private readonly writesBlocked: (organizationId: string) => Promise<boolean>,
    private readonly jobs: { requireConsumer(kind: string, version: number): Promise<void> },
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(ctx: RequestContext, includeArchived = false) {
    requireActor(ctx, "issues:read");
    return this.uow.run(async (tx) => {
      const { tier, scope, role } = await actor(tx, ctx);
      const rows = await tx.catalog.list(ctx.organizationId, scope, includeArchived);
      return {
        canCreate: tier === "manager" && hasPermission(role, { roots: ["manage"] }),
        items: rows.map((row) => readable(ctx, tier, row, null)),
      };
    });
  }

  async get(ctx: RequestContext, id: string) {
    // Also called internally to authorize commands and refresh their results.
    // Public GET routes separately require issues:read.
    requireActor(ctx, "issues:read", "issues:write", "issues:manage");
    return this.detail(ctx, id, false);
  }

  private detail(ctx: RequestContext, id: string, creating: boolean) {
    return this.uow.run(async (tx) => {
      const { tier, scope } = await actor(tx, ctx, creating);
      const database = await tx.catalog.find(ctx.organizationId, id, scope);
      if (!database) throw new IssueError("ISSUE_DATABASE_NOT_FOUND");
      const groupIds = tier === "manager" ? await tx.catalog.groups(ctx.organizationId, id) : null;
      return readable(ctx, tier, database, groupIds);
    });
  }

  async create(ctx: RequestContext, request: BoardAuditRequest, key: string, input: CreateIssueDatabase) {
    requireActor(ctx, "issues:manage");
    if (boardRoleTier(ctx.member.role) !== "manager" || !hasPermission(ctx.member.role, { roots: ["manage"] })) {
      throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
    }
    const { organizationId } = ctx;
    const payload = normalize(input);
    if (await this.writesBlocked(organizationId)) throw new IssueError("ISSUE_DATABASE_BILLING_BLOCKED");
    try {
      const outcome = await runIdempotent(this.uow, ctx, AUDIT_ACTIONS.IssueDatabaseCreate, requireRequestKey(key), payload, this.now,
        async (tx) => {
          const { key: prefix, ...entry } = payload;
          if (await tx.catalog.count(organizationId) >= BOARD_LIMIT_PER_WORKSPACE) throw new IssueError("ISSUE_DATABASE_LIMIT");
          const id = crypto.randomUUID();
          if (!await tx.prefixes.claim(organizationId, prefix, id)) throw new IssueError("ISSUE_DATABASE_KEY_TAKEN");
          if (await tx.boards.countGroups(organizationId, entry.groupIds) !== entry.groupIds.length) {
            throw new IssueError("ISSUE_DATABASE_INVALID_INPUT");
          }
          const root = await tx.boards.lockRoot(organizationId, entry.rootId);
          if (!root || !supportsWorkspaceDatabase(root.provider)) throw new IssueError("ISSUE_DATABASE_INVALID_INPUT");
          if (!await this.store.create({ root, databaseId: id })) throw new IssueError("ISSUE_DATABASE_STORAGE_UNAVAILABLE");
          await tx.catalog.insert({ ...entry, organizationId, id });
          await this.audit(tx, ctx, request, AUDIT_ACTIONS.IssueDatabaseCreate, id,
            { readMode: entry.readMode, grants: entry.groupIds.length, storage: "bucket" });
          return { status: 201, ids: { databaseId: id }, value: id };
        }, { lockOrganization: true, authorize: async (tx) => { await actor(tx, ctx, true); } });
      const id = outcome.replayed ? outcome.result.ids.databaseId : outcome.value;
      if (!id) throw new IssueError("ISSUE_DATABASE_NOT_FOUND");
      return { detail: await this.detail(ctx, id, true), replayed: outcome.replayed };
    } catch (error) {
      if (error instanceof IssueStorageError) throw new IssueError("ISSUE_DATABASE_STORAGE_UNAVAILABLE");
      receiptFailure(error);
    }
  }

  private audit(tx: IssueCatalogTransaction, ctx: RequestContext, request: BoardAuditRequest, action: string, id: string, metadata: Record<string, unknown>) {
    return tx.audit.insert({
      id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id,
      actorRole: ctx.member.role, action, targetType: "issue_database", targetId: id,
      metadata: principalAuditMetadata(ctx, metadata), ipAddress: request.ipAddress, userAgent: request.userAgent,
    });
  }

  private manager(ctx: RequestContext, ...allowed: Grant[]) {
    requireActor(ctx, ...allowed);
    if (boardRoleTier(ctx.member.role) !== "manager") throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
  }

  private async change(ctx: RequestContext, key: string, id: string, operation: string, input: object,
    apply: (tx: IssueCatalogTransaction, current: IssueDatabaseRecord) => Promise<void>) {
    const authorize = (tx: IssueCatalogTransaction) => liveManager(tx, ctx);
    try {
      const outcome = await runIdempotent(this.uow, ctx, operation, requireRequestKey(key), { id, ...input }, this.now,
        async (tx) => {
          const current = await tx.catalog.lock(ctx.organizationId, id);
          await authorize(tx);
          if (!current) throw new IssueError("ISSUE_DATABASE_NOT_FOUND");
          await apply(tx, current);
          return { status: 200, ids: { databaseId: id }, value: id };
        }, { authorize });
      return { detail: await this.get(ctx, id), replayed: outcome.replayed };
    } catch (error) {
      receiptFailure(error);
    }
  }

  async update(ctx: RequestContext, request: BoardAuditRequest, key: string, id: string,
    input: IssueSettingsChange & { expectedSettingsRev: string }) {
    this.manager(ctx);
    const change = settings(input);
    const expected = revision(input.expectedSettingsRev);
    const blocked = await this.writesBlocked(ctx.organizationId);
    return this.change(ctx, key, id, "issue_database.update", { change, expected: input.expectedSettingsRev }, async (tx, current) => {
      checkRevision(current, expected);
      if (current.archivedAt) throw new IssueError("ISSUE_DATABASE_ARCHIVED");
      const groups = await tx.catalog.groups(ctx.organizationId, id);
      const changed = accessChanges(current, groups, change, blocked);
      if (change.groupIds && await tx.boards.countGroups(ctx.organizationId, change.groupIds) !== change.groupIds.length) {
        throw new IssueError("ISSUE_DATABASE_INVALID_INPUT");
      }
      const next = change.pairedBoardId;
      if (next !== undefined && next !== current.pairedBoardId) {
        if (blocked) throw new IssueError("ISSUE_DATABASE_BILLING_BLOCKED");
        if (next !== null) {
          const board = await tx.boards.lockBoard(ctx.organizationId, next);
          if (!board || board.archivedAt) throw new IssueError("ISSUE_BOARD_UNAVAILABLE");
        }
        if (!await tx.catalog.replacePair(ctx.organizationId, id, next)) throw new IssueError("ISSUE_BOARD_UNAVAILABLE");
        await this.audit(tx, ctx, request, AUDIT_ACTIONS.IssueBoardPair, id,
          { previousBoardId: current.pairedBoardId, boardId: next });
      }
      await tx.catalog.update(ctx.organizationId, id, change);
      if (changed) await this.audit(tx, ctx, request, AUDIT_ACTIONS.IssueDatabaseAccessUpdate, id,
        { readMode: change.readMode ?? null, grants: change.groupIds?.length ?? null });
    });
  }

  async delete(ctx: RequestContext, request: BoardAuditRequest, key: string, id: string, expectedSettingsRev: string) {
    this.manager(ctx);
    const expected = revision(expectedSettingsRev);
    const input = { id, expected: expectedSettingsRev };
    const authorize = (tx: IssueCatalogTransaction) => liveManager(tx, ctx);
    try {
      const requestKey = requireRequestKey(key);
      await this.uow.run(authorize);
      const prior = await peekIdempotent(this.uow, ctx, ISSUE_DELETE_KIND, requestKey, input);
      if (prior) return { id, replayed: true };
      // Check admission outside the write transaction to avoid holding a pool
      // connection while the shared job heartbeat lookup borrows another.
      await this.jobs.requireConsumer(ISSUE_DELETE_KIND, ISSUE_DELETE_VERSION);
      const outcome = await runIdempotent(this.uow, ctx, ISSUE_DELETE_KIND, requestKey, input, this.now, async (tx) => {
        const current = await tx.catalog.lock(ctx.organizationId, id);
        await authorize(tx);
        if (!current) throw new IssueError("ISSUE_DATABASE_NOT_FOUND");
        checkRevision(current, expected);
        if (!current.archivedAt) throw new IssueError("ISSUE_DATABASE_NOT_ARCHIVED");
        await tx.catalog.markDeleting(ctx.organizationId, id);
        await tx.jobs.enqueue({
          kind: ISSUE_DELETE_KIND, payloadVersion: ISSUE_DELETE_VERSION, organizationId: ctx.organizationId,
          dedupeKey: `issue-database-delete:${id}`, payload: { databaseId: id },
        });
        await this.audit(tx, ctx, request, AUDIT_ACTIONS.IssueDatabaseDelete, id, {});
        return { status: 202, ids: { databaseId: id }, value: id };
      }, { authorize });
      return { id, replayed: outcome.replayed };
    } catch (error) {
      receiptFailure(error);
    }
  }

  async setArchived(ctx: RequestContext, request: BoardAuditRequest, key: string, id: string, archived: boolean, expectedSettingsRev: string) {
    this.manager(ctx, "issues:manage");
    const expected = revision(expectedSettingsRev);
    if (!archived && await this.writesBlocked(ctx.organizationId)) throw new IssueError("ISSUE_DATABASE_BILLING_BLOCKED");
    const operation = archived ? AUDIT_ACTIONS.IssueDatabaseArchive : AUDIT_ACTIONS.IssueDatabaseRestore;
    return this.change(ctx, key, id, operation, { expected: expectedSettingsRev }, async (tx, current) => {
      if ((current.archivedAt !== null) === archived) return;
      checkRevision(current, expected);
      await tx.catalog.update(ctx.organizationId, id, { archived });
      await this.audit(tx, ctx, request, operation, id, {});
    });
  }
}
