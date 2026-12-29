import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type { BoardOutboxDrainRepository } from "../../services/board-outbox-drain.service";

/** The drain's Postgres side (S1i-2, docs/design/board-storage-sqlite-r2.md
 *  sections 5.1 and 6). Runs inside the drain's transaction. */
export class DrizzleBoardOutboxDrainRepository implements BoardOutboxDrainRepository {
  constructor(private readonly db: DbExecutor) {}

  async claimEvent(organizationId: string, boardId: string, eventId: string): Promise<boolean> {
    const result = await this.db.execute(sql`INSERT INTO board_outbox_event (organization_id, board_id, event_id)
      VALUES (${organizationId}, ${boardId}, ${eventId}::uuid) ON CONFLICT DO NOTHING RETURNING event_id`);
    return result.rows.length === 1;
  }

  async appliedEvents(organizationId: string, boardId: string, eventIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (eventIds.length === 0) return new Set();
    const result = await this.db.execute<{ event_id: string }>(sql`SELECT event_id::text AS event_id FROM board_outbox_event
      WHERE organization_id = ${organizationId} AND board_id = ${boardId}
        AND event_id = ANY(${`{${eventIds.join(",")}}`}::uuid[])`);
    return new Set(result.rows.map((r) => r.event_id));
  }

  async advanceDrained(organizationId: string, boardId: string, sequence: bigint): Promise<void> {
    await this.db.execute(sql`UPDATE board SET outbox_drained_seq = GREATEST(outbox_drained_seq, ${sequence.toString()}::bigint)
      WHERE organization_id = ${organizationId} AND id = ${boardId}`);
  }

  async drainedSequence(organizationId: string, boardId: string): Promise<bigint> {
    const result = await this.db.execute<{ seq: string }>(sql`SELECT outbox_drained_seq::text AS seq FROM board
      WHERE organization_id = ${organizationId} AND id = ${boardId}`);
    return BigInt(result.rows[0]?.seq ?? "0");
  }
}
