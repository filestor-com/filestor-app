import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type {
  BoardReceiptAcquire, BoardReceiptKey, BoardReceiptRepository, BoardReceiptResult,
} from "../../services/board-ports";

/** Idempotency receipts (docs/design/board-m1-domain.md § Patch, ordering and
 *  retry rules). Runs inside the mutation's transaction: a rollback leaves
 *  no receipt, and a concurrent same-key insert waits for the first one. */
export class DrizzleBoardReceiptRepository implements BoardReceiptRepository {
  constructor(private readonly db: DbExecutor) {}

  async lockActor(userId: string): Promise<void> {
    await this.db.execute(sql`SELECT 1 FROM "user" WHERE id = ${userId} FOR KEY SHARE`);
  }

  async findMemberRole(organizationId: string, userId: string): Promise<string | null> {
    const result = await this.db.execute<{ role: string }>(sql`
      SELECT role FROM member WHERE organization_id = ${organizationId} AND user_id = ${userId} LIMIT 1`);
    return result.rows[0]?.role ?? null;
  }

  async peek(key: BoardReceiptKey): Promise<{ inputHash: string; result: BoardReceiptResult; expired: boolean } | null> {
    const result = await this.db.execute<{ input_hash: string; result_ref: BoardReceiptResult; expired: boolean }>(sql`
      SELECT input_hash, result_ref, expires_at < now() AS expired FROM board_request
      WHERE organization_id = ${key.organizationId} AND actor_member_id = ${key.actorMemberId}
        AND operation = ${key.operation} AND request_key = ${key.requestKey}::uuid`);
    const row = result.rows[0];
    return row ? { inputHash: row.input_hash, result: row.result_ref, expired: row.expired } : null;
  }

  async findMemberId(organizationId: string, userId: string): Promise<string | null> {
    const result = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM member WHERE organization_id = ${organizationId} AND user_id = ${userId} LIMIT 1`);
    return result.rows[0]?.id ?? null;
  }

  async acquire(key: BoardReceiptKey, inputHash: string, expiresAt: Date): Promise<BoardReceiptAcquire> {
    // Bounded, tenant-scoped pruning through the expiry index.
    await this.db.execute(sql`
      DELETE FROM board_request WHERE ctid IN (
        SELECT ctid FROM board_request
        WHERE organization_id = ${key.organizationId} AND expires_at < now()
        ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED)`);
    const inserted = await this.db.execute<{ request_key: string }>(sql`
      INSERT INTO board_request (organization_id, actor_member_id, operation, request_key, input_hash, result_ref, expires_at)
      VALUES (${key.organizationId}, ${key.actorMemberId}, ${key.operation}, ${key.requestKey}::uuid, ${inputHash}, '{}'::jsonb, ${expiresAt.toISOString()}::timestamptz)
      ON CONFLICT DO NOTHING RETURNING request_key`);
    if (inserted.rows.length === 1) return { kind: "new" };
    // Lock the committed receipt before deciding: a concurrent takeover of an
    // expired key then waits, re-reads the new receipt and replays or refuses.
    const existing = await this.db.execute<{ input_hash: string; result_ref: BoardReceiptResult; expired: boolean }>(sql`
      SELECT input_hash, result_ref, expires_at < now() AS expired FROM board_request
      WHERE organization_id = ${key.organizationId} AND actor_member_id = ${key.actorMemberId}
        AND operation = ${key.operation} AND request_key = ${key.requestKey}::uuid
      FOR UPDATE`);
    const row = existing.rows[0];
    if (!row) return { kind: "key_reused" };
    if (row.expired) {
      // An expired receipt no longer protects anything: take the key over.
      await this.db.execute(sql`
        UPDATE board_request SET input_hash = ${inputHash}, result_ref = '{}'::jsonb, expires_at = ${expiresAt.toISOString()}::timestamptz
        WHERE organization_id = ${key.organizationId} AND actor_member_id = ${key.actorMemberId}
          AND operation = ${key.operation} AND request_key = ${key.requestKey}::uuid`);
      return { kind: "new" };
    }
    return row.input_hash === inputHash ? { kind: "replay", result: row.result_ref } : { kind: "key_reused" };
  }

  async complete(key: BoardReceiptKey, result: BoardReceiptResult): Promise<void> {
    await this.db.execute(sql`
      UPDATE board_request SET result_ref = ${JSON.stringify(result)}::jsonb
      WHERE organization_id = ${key.organizationId} AND actor_member_id = ${key.actorMemberId}
        AND operation = ${key.operation} AND request_key = ${key.requestKey}::uuid`);
  }
}
