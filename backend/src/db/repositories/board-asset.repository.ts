import { sql } from "drizzle-orm";
import { BOARD_ASSET_CLEANUP_KIND, BOARD_ASSET_KEY_PREFIX } from "@filestor/shared/boards";
import type { DbExecutor } from "../executor";
import { DrizzleBoardJobRepository } from "./board-job.repository";
import type { BoardAssetBookkeeping, BoardAssetPurgeRecord, BoardAssetWriteRecord, NewBoardAssetPurge } from "../../services/board-asset-ports";

const date = (value: unknown): Date => (value instanceof Date ? value : new Date(String(value)));
const dateOrNull = (value: unknown): Date | null => (value === null || value === undefined ? null : date(value));

/** Board image bookkeeping (docs/design/board-assets.md): the workspace
 *  lock, write intents and purge manifests. The image records are in each
 *  board's file (S1l-4a). Runs inside the caller's transaction. */
export class DrizzleBoardAssetRepository implements BoardAssetBookkeeping {
  constructor(private readonly db: DbExecutor) {}

  async lockOrganization(organizationId: string): Promise<boolean> {
    const rows = await this.db.execute(sql`SELECT 1 FROM organization WHERE id = ${organizationId} FOR NO KEY UPDATE`);
    return rows.rows.length === 1;
  }

  async insertWrite(write: Omit<BoardAssetWriteRecord, "state">): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO board_asset_write (id, organization_id, asset_id, object_key, generation, write_deadline, state)
      VALUES (${write.id}::uuid, ${write.organizationId}, ${write.assetId}, ${write.objectKey}, ${write.generation.toString()}::bigint,
        ${write.writeDeadline.toISOString()}::timestamptz, 'active')`);
  }

  async lockWrite(writeId: string): Promise<BoardAssetWriteRecord | null> {
    const result = await this.db.execute<Record<string, unknown>>(sql`
      SELECT id::text AS id, organization_id, asset_id, object_key, generation::text AS generation, write_deadline, state
      FROM board_asset_write WHERE id = ${writeId}::uuid FOR UPDATE`);
    const r = result.rows[0];
    if (!r) return null;
    return {
      id: String(r.id), organizationId: String(r.organization_id), assetId: String(r.asset_id), objectKey: String(r.object_key),
      generation: BigInt(String(r.generation)), writeDeadline: date(r.write_deadline), state: r.state as BoardAssetWriteRecord["state"],
    };
  }

  async settleWrite(writeId: string, state: "settled" | "uncertain"): Promise<void> {
    await this.db.execute(sql`UPDATE board_asset_write SET state = ${state}, updated_at = now() WHERE id = ${writeId}::uuid AND state = 'active'`);
  }

  async latestWriteDeadline(objectKeys: readonly string[]): Promise<Date | null> {
    if (objectKeys.length === 0) return null;
    const result = await this.db.execute<{ latest: unknown }>(sql`
      SELECT max(write_deadline) AS latest FROM board_asset_write
      WHERE object_key = ANY(${`{${objectKeys.map((key) => `"${key}"`).join(",")}}`}::text[]) AND state IN ('active', 'uncertain')`);
    return dateOrNull(result.rows[0]?.latest);
  }

  async insertPurge(purge: NewBoardAssetPurge): Promise<void> {
    const keys = "objectKeys" in purge.target ? `{${purge.target.objectKeys.map((key) => `"${key}"`).join(",")}}` : null;
    await this.db.execute(sql`
      INSERT INTO board_asset_purge (id, organization_id, scope, prefix, object_keys, reason, sweep_after)
      VALUES (${purge.id}::uuid, ${purge.organizationId}, ${"prefix" in purge.target ? "prefix" : "keys"},
        ${"prefix" in purge.target ? purge.target.prefix : null}, ${keys}::text[], ${purge.reason}, ${purge.sweepAfter.toISOString()}::timestamptz)`);
  }

  async findPurge(purgeId: string): Promise<BoardAssetPurgeRecord | null> {
    const result = await this.db.execute<Record<string, unknown>>(sql`
      SELECT id::text AS id, organization_id, scope, prefix, object_keys, sweep_after, immediate_at, first_pass_at, final_pass_at,
        deleted_count::text AS deleted_count
      FROM board_asset_purge WHERE id = ${purgeId}::uuid`);
    const r = result.rows[0];
    if (!r) return null;
    return {
      id: String(r.id), organizationId: String(r.organization_id), scope: r.scope as "prefix" | "keys",
      prefix: (r.prefix ?? null) as string | null, objectKeys: (r.object_keys ?? null) as string[] | null,
      sweepAfter: date(r.sweep_after), immediateAt: dateOrNull(r.immediate_at), firstPassAt: dateOrNull(r.first_pass_at),
      finalPassAt: dateOrNull(r.final_pass_at), deletedCount: Number(r.deleted_count),
    };
  }

  async recordPass(purgeId: string, pass: "immediate" | "first" | "final", deleted: number, at: Date): Promise<void> {
    const iso = at.toISOString();
    const column = pass === "immediate" ? sql`immediate_at = ${iso}::timestamptz`
      : pass === "first" ? sql`first_pass_at = ${iso}::timestamptz`
      : sql`final_pass_at = ${iso}::timestamptz, completion_basis = 'delayed_resweeps'`;
    await this.db.execute(sql`UPDATE board_asset_purge SET ${column}, deleted_count = deleted_count + ${deleted} WHERE id = ${purgeId}::uuid`);
  }

  async addDeleted(purgeId: string, deleted: number): Promise<void> {
    if (deleted > 0) await this.db.execute(sql`UPDATE board_asset_purge SET deleted_count = deleted_count + ${deleted} WHERE id = ${purgeId}::uuid`);
  }
}

const ORG_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Workspace deletion's Board image step (docs/design/board-assets.md §
 * Cleanup and lifecycle): inside the deletion transaction, after its
 * organization lock and before the cascade, record a purge of the
 * workspace's owned prefix with T = the later of now and the latest admitted
 * write deadline, and enqueue its cleanup job. Neither row has a tenant FK,
 * so both survive the cascade. The organization lock also closes upload
 * admission: reservations wait on it and then find no workspace, and a
 * pending finalize finds its asset row gone. Nothing is recorded when the
 * workspace never admitted an asset.
 */
export async function recordWorkspaceAssetPurge(db: DbExecutor, organizationId: string): Promise<string | null> {
  if (!ORG_ID.test(organizationId)) return null;
  const found = await db.execute<{ used: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM board_asset_write WHERE organization_id = ${organizationId}) AS used`);
  if (!found.rows[0]?.used) return null;
  const purgeId = crypto.randomUUID();
  await db.execute(sql`
    INSERT INTO board_asset_purge (id, organization_id, scope, prefix, reason, sweep_after)
    SELECT ${purgeId}::uuid, ${organizationId}, 'prefix', ${`${BOARD_ASSET_KEY_PREFIX}${organizationId}/`}, 'workspace_delete',
      greatest(now(), coalesce(max(write_deadline), now()))
    FROM board_asset_write WHERE organization_id = ${organizationId} AND state IN ('active', 'uncertain')`);
  await new DrizzleBoardJobRepository(db).enqueue({
    organizationId, kind: BOARD_ASSET_CLEANUP_KIND, payloadVersion: 1, payload: { type: "purge", purgeId }, dedupeKey: `purge:${purgeId}`,
  });
  return purgeId;
}
