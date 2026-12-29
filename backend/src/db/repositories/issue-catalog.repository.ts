import { and, count, eq, exists, getTableColumns, isNull, or, sql } from "drizzle-orm";
import type { BoardReadScope } from "../../services/board-ports";
import type { IssueCatalogReads, IssueCatalogWrites, IssueSettingsChange, NewIssueDatabase } from "../../services/issue-catalog-ports";
import { groupMember } from "../app-schema";
import { member } from "../auth-schema";
import type { DbExecutor } from "../executor";
import { issueBoardPair as pair, issueDatabase as catalog, issueDatabaseGroupGrant as grant, issueDatabasePrefix as prefix } from "../issue-schema";

export class DrizzleIssueCatalogRepository implements IssueCatalogReads, IssueCatalogWrites {
  constructor(private readonly db: DbExecutor) {}

  private readable(organizationId: string, scope: BoardReadScope) {
    const granted = this.db.select({ one: sql`1` }).from(grant)
      .innerJoin(groupMember, eq(grant.groupId, groupMember.groupId))
      .innerJoin(member, and(eq(member.userId, groupMember.userId), eq(member.organizationId, grant.organizationId)))
      .where(and(eq(grant.organizationId, catalog.organizationId), eq(grant.databaseId, catalog.id),
        scope.kind === "viewer" ? eq(groupMember.userId, scope.userId) : undefined));
    return and(eq(catalog.organizationId, organizationId), isNull(catalog.deletingAt),
      scope.kind === "viewer" ? or(eq(catalog.readMode, "open"), exists(granted)) : undefined);
  }

  private entries() {
    const { deletingAt, ...columns } = getTableColumns(catalog);
    return this.db.select({ ...columns, key: prefix.key, pairedBoardId: pair.boardId }).from(catalog).innerJoin(prefix,
      and(eq(catalog.organizationId, prefix.organizationId), eq(catalog.id, prefix.databaseId)))
      .leftJoin(pair, and(eq(catalog.organizationId, pair.organizationId), eq(catalog.id, pair.databaseId)));
  }

  async pairedDatabase(organizationId: string, boardId: string) {
    const [row] = await this.db.select({ id: pair.databaseId }).from(pair)
      .where(and(eq(pair.organizationId, organizationId), eq(pair.boardId, boardId)));
    return row?.id ?? null;
  }

  // Caller holds the database lock. A failed claim rolls the whole settings transaction back.
  async replacePair(organizationId: string, databaseId: string, boardId: string | null) {
    await this.db.delete(pair).where(and(eq(pair.organizationId, organizationId), eq(pair.databaseId, databaseId)));
    if (boardId === null) return true;
    const rows = await this.db.insert(pair).values({ organizationId, databaseId, boardId }).onConflictDoNothing().returning();
    return rows.length === 1;
  }

  list(organizationId: string, scope: BoardReadScope, includeArchived: boolean) {
    return this.entries().where(and(this.readable(organizationId, scope), includeArchived ? undefined : isNull(catalog.archivedAt)))
      .orderBy(catalog.name, catalog.id);
  }

  async find(organizationId: string, id: string, scope: BoardReadScope) {
    const [row] = await this.entries().where(and(this.readable(organizationId, scope), eq(catalog.id, id)));
    return row ?? null;
  }

  async groups(organizationId: string, id: string) {
    const rows = await this.db.select({ id: grant.groupId }).from(grant)
      .where(and(eq(grant.organizationId, organizationId), eq(grant.databaseId, id))).orderBy(grant.groupId);
    return rows.map((row) => row.id);
  }

  async count(organizationId: string) {
    const [row] = await this.db.select({ n: count() }).from(catalog).where(eq(catalog.organizationId, organizationId));
    return row!.n;
  }

  async markDeleting(organizationId: string, id: string) {
    await this.db.update(catalog).set({ deletingAt: sql`now()` })
      .where(and(eq(catalog.organizationId, organizationId), eq(catalog.id, id)));
  }

  async lock(organizationId: string, id: string) {
    const [row] = await this.entries().where(and(eq(catalog.organizationId, organizationId), eq(catalog.id, id),
      isNull(catalog.deletingAt))).for("update", { of: catalog });
    return row ?? null;
  }

  async update(organizationId: string, id: string, change: IssueSettingsChange & { archived?: boolean }) {
    if (change.groupIds !== undefined) {
      await this.db.delete(grant).where(and(eq(grant.organizationId, organizationId), eq(grant.databaseId, id)));
      await this.addGroups(organizationId, id, change.groupIds);
    }
    await this.db.update(catalog).set({
      name: change.name, readMode: change.readMode,
      archivedAt: change.archived === undefined ? undefined : change.archived ? sql`now()` : null,
      updatedAt: sql`now()`, settingsRev: sql`${catalog.settingsRev} + 1`,
    }).where(and(eq(catalog.organizationId, organizationId), eq(catalog.id, id)));
  }

  async insert({ groupIds, ...entry }: NewIssueDatabase) {
    await this.db.insert(catalog).values(entry);
    await this.addGroups(entry.organizationId, entry.id, groupIds);
  }

  private async addGroups(organizationId: string, databaseId: string, groupIds: readonly string[]) {
    if (groupIds.length) {
      await this.db.insert(grant).values([...new Set(groupIds)].map((groupId) => ({
        organizationId, databaseId, groupId,
      })));
    }
  }
}
