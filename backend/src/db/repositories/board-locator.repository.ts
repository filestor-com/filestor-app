// Where a board's data lives (S1k-1, docs/design/board-storage-sqlite-r2.md
// section 15.1): the catalog row's storage mode and, for a bucket board, its
// root with credentials (decrypted by the root repository).
import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type { BoardLocator } from "../../services/board-persistence";
import type { BoardOutboxSweepCatalog } from "../../services/board-outbox-sweep.consumer";
import type { BoardLocation } from "../../services/board-store-ports";
import type { BucketBoardRoots } from "../../services/bucket-board-asset-store";
import type { Root } from "../../types";
import { findRootById } from "./root.repository";

export class DrizzleBoardLocator implements BoardLocator, BoardOutboxSweepCatalog, BucketBoardRoots {
  constructor(private readonly db: DbExecutor) {}

  async locate(organizationId: string, boardId: string): Promise<BoardLocation | null> {
    const result = await this.db.execute<{ root_id: string }>(sql`
      SELECT root_id FROM board WHERE organization_id = ${organizationId} AND id = ${boardId}`);
    const row = result.rows[0];
    if (!row) return null;
    // Every board names its root (S1l-4b), and a root a board uses can't be
    // removed; it must still be this workspace's.
    const root = await findRootById(this.db, row.root_id, organizationId);
    if (!root) throw new Error(`Board ${boardId} has no root in its workspace`);
    return { root, boardId };
  }

  /** The workspace's bucket boards with their roots, in ID order (the outbox sweep). */
  async bucketBoards(organizationId: string): Promise<BoardLocation[]> {
    const result = await this.db.execute<{ id: string; root_id: string }>(sql`
      SELECT id, root_id FROM board WHERE organization_id = ${organizationId} ORDER BY id`);
    const roots = new Map<string, Root | null>();
    const boards: BoardLocation[] = [];
    for (const row of result.rows) {
      if (!roots.has(row.root_id)) roots.set(row.root_id, await findRootById(this.db, row.root_id, organizationId));
      const root = roots.get(row.root_id);
      if (root) boards.push({ root, boardId: row.id });
    }
    return boards;
  }

  /** The root holding a bucket board (the bucket asset store's catalog). */
  async boardRoot(organizationId: string, boardId: string): Promise<Root | null> {
    return (await this.locate(organizationId, boardId))?.root ?? null;
  }
}
