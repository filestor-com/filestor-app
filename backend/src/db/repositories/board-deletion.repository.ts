// The catalog side of board deletion (docs/design/board-deletion.md): the
// deleting flag, the board's image purge and the row's removal.
import { sql } from "drizzle-orm";
import { BOARD_ASSET_CLEANUP_KIND, BOARD_ASSET_KEY_PREFIX } from "@filestor/shared/boards";
import type { DbExecutor } from "../executor";
import type { BoardDeletionRepository } from "../../services/board-delete.consumer";
import { DrizzleBoardJobRepository } from "./board-job.repository";

type Transactional = DbExecutor & { transaction: <T>(work: (tx: DbExecutor) => Promise<T>) => Promise<T> };

/** Records a purge of one board's images, with T the later of now and the
 *  latest admitted write deadline under its prefix, and enqueues its
 *  cleanup job. The record has no board foreign key, so it outlives the row. */
async function recordBoardImagePurge(db: DbExecutor, organizationId: string, boardId: string): Promise<string> {
  const prefix = `${BOARD_ASSET_KEY_PREFIX}${organizationId}/${boardId}/`;
  const purgeId = crypto.randomUUID();
  await db.execute(sql`
    INSERT INTO board_asset_purge (id, organization_id, scope, prefix, reason, sweep_after)
    SELECT ${purgeId}::uuid, ${organizationId}, 'prefix', ${prefix}, 'board_delete', greatest(now(), coalesce(max(write_deadline), now()))
    FROM board_asset_write
    WHERE organization_id = ${organizationId} AND starts_with(object_key, ${prefix}) AND state IN ('active', 'uncertain')`);
  await new DrizzleBoardJobRepository(db).enqueue({
    organizationId, kind: BOARD_ASSET_CLEANUP_KIND, payloadVersion: 1, payload: { type: "purge", purgeId }, dedupeKey: `purge:${purgeId}`,
  });
  return purgeId;
}

export class DrizzleBoardDeletionRepository implements BoardDeletionRepository {
  constructor(private readonly db: Transactional) {}

  async deleting(organizationId: string, boardId: string): Promise<boolean | null> {
    const result = await this.db.execute<{ deleting: boolean }>(sql`
      SELECT deleting_at IS NOT NULL AS deleting FROM board WHERE organization_id = ${organizationId} AND id = ${boardId}`);
    const row = result.rows[0];
    return row ? row.deleting : null;
  }

  recordImagePurge(organizationId: string, boardId: string): Promise<string | null> {
    return this.db.transaction((tx) => recordBoardImagePurge(tx, organizationId, boardId));
  }

  async purgeFinished(purgeId: string): Promise<boolean> {
    const result = await this.db.execute<{ done: boolean }>(sql`
      SELECT final_pass_at IS NOT NULL AS done FROM board_asset_purge WHERE id = ${purgeId}::uuid`);
    // A purge that no longer exists has nothing left to do.
    return result.rows[0]?.done ?? true;
  }

  async remove(organizationId: string, boardId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const locked = await tx.execute<{ deleting: boolean }>(sql`
        SELECT deleting_at IS NOT NULL AS deleting FROM board WHERE organization_id = ${organizationId} AND id = ${boardId} FOR UPDATE`);
      if (!locked.rows[0]?.deleting) return;
      await tx.execute(sql`DELETE FROM board WHERE organization_id = ${organizationId} AND id = ${boardId}`);
    });
  }
}
