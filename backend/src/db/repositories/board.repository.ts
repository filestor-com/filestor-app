import { and, count, eq, inArray, sql, isNull } from "drizzle-orm";
import { boardKeyTaken, lockPrefixWorkspace } from "./issue-prefix.repository";
import { group } from "../app-schema";
import { board, boardGroupGrant } from "../board-schema";
import type { DbExecutor } from "../executor";
import type {
  BoardReadMode,
  BoardRecord,
  BoardSettingsChange,
  BoardWriteRepository,
  NewBoard,
} from "../../services/board-ports";
import { root as rootTable } from "../app-schema";
import { findRootById } from "./root.repository";
import type { Root } from "../../types";

type BoardRow = typeof board.$inferSelect;

function toBoard(row: BoardRow): BoardRecord {
  return {
    organizationId: row.organizationId,
    id: row.id,
    key: row.key,
    name: row.name,
    readMode: row.readMode as BoardReadMode,
    settingsRev: row.settingsRev,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    rootId: row.rootId,
  };
}

/** Drizzle implementation of the Board persistence port. Callers run these
 *  inside a transaction (DrizzleUnitOfWork); the methods never open one. */
export class DrizzleBoardRepository implements BoardWriteRepository {
  constructor(private readonly db: DbExecutor) {}

  async createBoard(input: NewBoard): Promise<BoardRecord> {
    const [row] = await this.db.insert(board).values({
      organizationId: input.organizationId,
      id: input.id,
      key: input.key,
      name: input.name,
      readMode: input.readMode,
      // Every board lives in its root (S1l-2).
      rootId: input.rootId,
    }).returning();
    if (input.groupIds.length > 0) {
      await this.db.insert(boardGroupGrant).values([...new Set(input.groupIds)].map((groupId) => ({
        organizationId: input.organizationId,
        boardId: input.id,
        groupId,
      })));
    }
    return toBoard(row!);
  }

  async lockOrganization(organizationId: string): Promise<boolean> {
    // NO KEY UPDATE serializes admission counting without blocking foreign-key
    // inserts (which take KEY SHARE) elsewhere in the workspace.
    return lockPrefixWorkspace(this.db, organizationId);
  }

  async countBoards(organizationId: string): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(board).where(eq(board.organizationId, organizationId));
    return Number(row?.n ?? 0);
  }

  async keyExists(organizationId: string, key: string): Promise<boolean> {
    return boardKeyTaken(this.db, organizationId, key);
  }

  async countGroups(organizationId: string, groupIds: readonly string[]): Promise<number> {
    if (groupIds.length === 0) return 0;
    const [row] = await this.db.select({ n: count() }).from(group)
      .where(and(eq(group.organizationId, organizationId), inArray(group.id, [...new Set(groupIds)])));
    return Number(row?.n ?? 0);
  }

  /** The catalog row without a lock: a bucket board's write takes no
   *  Postgres row lock (board-storage-sqlite-r2.md section 15.3). */
  async readBoard(organizationId: string, boardId: string): Promise<BoardRecord | null> {
    // A deleting board is gone for every reader and writer (board deletion).
    const [row] = await this.db.select().from(board).where(and(eq(board.organizationId, organizationId), eq(board.id, boardId), isNull(board.deletingAt)));
    return row ? toBoard(row) : null;
  }

  async lockBoard(organizationId: string, boardId: string): Promise<BoardRecord | null> {
    const [row] = await this.db.select().from(board)
      .where(and(eq(board.organizationId, organizationId), eq(board.id, boardId), isNull(board.deletingAt))).for("update");
    return row ? toBoard(row) : null;
  }

  async lockRoot(organizationId: string, rootId: string): Promise<Root | null> {
    const held = await this.db.select({ id: rootTable.id }).from(rootTable)
      .where(and(eq(rootTable.id, rootId), eq(rootTable.organizationId, organizationId))).for("key share");
    if (held.length === 0) return null;
    return findRootById(this.db, rootId, organizationId);
  }

  async markDeleting(organizationId: string, boardId: string): Promise<void> {
    await this.db.update(board).set({ deletingAt: sql`now()` }).where(and(eq(board.organizationId, organizationId), eq(board.id, boardId)));
  }

  async listGroupIds(organizationId: string, boardId: string): Promise<string[]> {
    const rows = await this.db.select({ groupId: boardGroupGrant.groupId }).from(boardGroupGrant)
      .where(and(eq(boardGroupGrant.organizationId, organizationId), eq(boardGroupGrant.boardId, boardId)))
      .orderBy(boardGroupGrant.groupId);
    return rows.map((r) => r.groupId);
  }

  async updateBoardSettings(organizationId: string, boardId: string, change: BoardSettingsChange): Promise<BoardRecord> {
    const scope = and(eq(board.organizationId, organizationId), eq(board.id, boardId));
    if (change.groupIds !== undefined) {
      await this.db.delete(boardGroupGrant).where(and(eq(boardGroupGrant.organizationId, organizationId), eq(boardGroupGrant.boardId, boardId)));
      const ids = [...new Set(change.groupIds)];
      if (ids.length > 0) await this.db.insert(boardGroupGrant).values(ids.map((groupId) => ({ organizationId, boardId, groupId })));
    }
    const [row] = await this.db.update(board).set({
      ...(change.name === undefined ? {} : { name: change.name }),
      ...(change.readMode === undefined ? {} : { readMode: change.readMode }),
      settingsRev: sql`${board.settingsRev} + 1`,
      updatedAt: sql`now()`,
    }).where(scope).returning();
    return toBoard(row!);
  }

  async setBoardArchived(organizationId: string, boardId: string, archived: boolean): Promise<BoardRecord> {
    const [row] = await this.db.update(board).set({
      archivedAt: archived ? sql`now()` : null,
      settingsRev: sql`${board.settingsRev} + 1`,
      updatedAt: sql`now()`,
    }).where(and(eq(board.organizationId, organizationId), eq(board.id, boardId))).returning();
    return toBoard(row!);
  }
}
