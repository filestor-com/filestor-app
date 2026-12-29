import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import type {
  BoardJobCapability, BoardJobClaimRequest, BoardJobFence, BoardJobProcessRepository, BoardJobRecord, BoardJobRepository,
  BoardJobState, BoardJobStats, BoardJobTransition, NewBoardJob,
} from "../../services/board-job-ports";

type Row = Record<string, unknown>;
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(v as string));
/** Arbitrary constant for the deployment-wide claim lock. */
const CLAIM_LOCK = 742_011_001;

const COLUMNS = sql.raw(`id, organization_id, kind, payload_version, payload, dedupe_key, state, available_at, attempt,
  lease_owner, lease_epoch::text AS lease_epoch, lease_until, cursor, last_error_code,
  requested_generation::text AS requested_generation, claimed_generation::text AS claimed_generation,
  completed_generation::text AS completed_generation`);
/** A run starts (rather than resumes) when it has no saved cursor. */
const EMPTY_CURSOR = sql.raw(`(cursor IS NULL OR cursor = 'null'::jsonb)`);
/** Finished states a re-armable enqueue queues again. */
const FINISHED = sql.raw(`board_job.state IN ('done', 'canceled', 'failed')`);

function toJob(r: Row): BoardJobRecord {
  return {
    id: r.id as string,
    organizationId: r.organization_id as string,
    kind: r.kind as string,
    payloadVersion: Number(r.payload_version),
    payload: r.payload,
    dedupeKey: r.dedupe_key as string,
    state: r.state as BoardJobState,
    availableAt: date(r.available_at),
    attempt: Number(r.attempt),
    leaseOwner: (r.lease_owner as string | null) ?? null,
    leaseEpoch: BigInt(r.lease_epoch as string),
    leaseUntil: r.lease_until === null || r.lease_until === undefined ? null : date(r.lease_until),
    cursor: r.cursor ?? null,
    lastErrorCode: (r.last_error_code as string | null) ?? null,
    requestedGeneration: BigInt(r.requested_generation as string),
    claimedGeneration: r.claimed_generation === null || r.claimed_generation === undefined ? null : BigInt(r.claimed_generation as string),
    completedGeneration: BigInt(r.completed_generation as string),
  };
}

/** Postgres implementation of the jobs runtime port. `claim` opens its own
 *  short transaction on the root database; nothing else holds a lock across
 *  provider work. */
export class DrizzleBoardJobRepository implements BoardJobRepository, BoardJobProcessRepository {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

  async enqueue(job: NewBoardJob): Promise<{ job: BoardJobRecord; created: boolean }> {
    if (job.rearm) return this.enqueueRearming(job);
    const inserted = await this.db.execute<Row>(sql`
      INSERT INTO board_job (id, organization_id, kind, payload_version, payload, dedupe_key, available_at)
      VALUES (${job.id ?? crypto.randomUUID()}, ${job.organizationId}, ${job.kind}, ${job.payloadVersion}, ${JSON.stringify(job.payload)}::jsonb,
        ${job.dedupeKey}, ${job.availableAt ? sql`${job.availableAt.toISOString()}::timestamptz` : sql`now()`})
      ON CONFLICT (organization_id, kind, dedupe_key) DO NOTHING
      RETURNING ${COLUMNS}`);
    if (inserted.rows[0]) return { job: toJob(inserted.rows[0]), created: true };
    const existing = await this.db.execute<Row>(sql`SELECT ${COLUMNS} FROM board_job
      WHERE organization_id = ${job.organizationId} AND kind = ${job.kind} AND dedupe_key = ${job.dedupeKey}`);
    return { job: toJob(existing.rows[0]!), created: false };
  }

  /** The § 3.9 upsert, atomic on the unique key: a burst while queued is one
   *  run; an enqueue during a run asks for exactly one more; a finished job
   *  is queued again from the beginning. A receipt pruned concurrently is
   *  re-inserted rather than lost (the upsert retries its conflict check). */
  private async enqueueRearming(job: NewBoardJob): Promise<{ job: BoardJobRecord; created: boolean }> {
    const result = await this.db.execute<Row>(sql`
      INSERT INTO board_job (id, organization_id, kind, payload_version, payload, dedupe_key, available_at)
      VALUES (${job.id ?? crypto.randomUUID()}, ${job.organizationId}, ${job.kind}, ${job.payloadVersion}, ${JSON.stringify(job.payload)}::jsonb,
        ${job.dedupeKey}, ${job.availableAt ? sql`${job.availableAt.toISOString()}::timestamptz` : sql`now()`})
      ON CONFLICT (organization_id, kind, dedupe_key) DO UPDATE SET
        requested_generation = board_job.requested_generation + 1,
        state = CASE WHEN ${FINISHED} THEN 'queued' ELSE board_job.state END,
        available_at = CASE WHEN ${FINISHED} THEN now() ELSE board_job.available_at END,
        attempt = CASE WHEN ${FINISHED} THEN 0 ELSE board_job.attempt END,
        cursor = CASE WHEN ${FINISHED} THEN NULL ELSE board_job.cursor END,
        last_error_code = CASE WHEN ${FINISHED} THEN NULL ELSE board_job.last_error_code END,
        updated_at = now()
      RETURNING ${COLUMNS}, (xmax = 0) AS inserted`);
    const row = result.rows[0]!;
    return { job: toJob(row), created: row.inserted === true };
  }

  async claim(request: BoardJobClaimRequest): Promise<BoardJobRecord | null> {
    if (request.capabilities.length === 0) return null;
    const supported = sql.join(request.capabilities.flatMap((c) => c.payloadVersions.map((v) => sql`(${c.kind}, ${v})`)), sql`, `);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${CLAIM_LOCK})`);
      // Recover expired leases: the work runs again (at least once).
      await tx.execute(sql`UPDATE board_job SET state = 'queued', lease_owner = NULL, lease_until = NULL, available_at = now(), updated_at = now()
        WHERE state = 'running' AND lease_until <= now()`);
      await tx.execute(sql`UPDATE board_job_tenant SET active_job_id = NULL, lease_until = NULL
        WHERE active_job_id IS NOT NULL AND (lease_until <= now() OR NOT EXISTS (
          SELECT 1 FROM board_job j WHERE j.id = board_job_tenant.active_job_id AND j.state = 'running'))`);
      const live = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM board_job WHERE state = 'running' AND lease_until > now()`);
      if ((live.rows[0]?.n ?? 0) >= request.maxActive) return null;
      const picked = await tx.execute<{ id: string }>(sql`
        WITH eligible AS (
          SELECT j.id, j.organization_id, j.available_at FROM board_job j
          WHERE j.state IN ('queued', 'retry') AND j.available_at <= now()
            AND (j.kind, j.payload_version) IN (${supported})
            AND NOT EXISTS (SELECT 1 FROM board_job r WHERE r.organization_id = j.organization_id AND r.state = 'running' AND r.lease_until > now())
        ), tenant AS (
          SELECT e.organization_id FROM eligible e
          LEFT JOIN board_job_tenant t ON t.organization_id = e.organization_id
          GROUP BY e.organization_id, t.last_started_at
          ORDER BY coalesce(t.last_started_at, 'epoch'), e.organization_id
          LIMIT 1
        )
        SELECT e.id FROM eligible e JOIN tenant ON tenant.organization_id = e.organization_id
        ORDER BY e.available_at, e.id LIMIT 1`);
      const id = picked.rows[0]?.id;
      if (!id) return null;
      // A run's generation is fixed when it starts; resuming a saved cursor
      // keeps the generation the run started under.
      const claimed = await tx.execute<Row>(sql`UPDATE board_job SET state = 'running', lease_owner = ${request.processId},
          claimed_generation = CASE WHEN ${EMPTY_CURSOR} THEN requested_generation ELSE claimed_generation END,
          lease_epoch = lease_epoch + 1, lease_until = now() + ${request.leaseMs} * interval '1 millisecond', updated_at = now()
        WHERE id = ${id} RETURNING ${COLUMNS}`);
      const job = toJob(claimed.rows[0]!);
      await tx.execute(sql`INSERT INTO board_job_tenant (organization_id, last_started_at, active_job_id, lease_until)
        VALUES (${job.organizationId}, now(), ${job.id}, ${job.leaseUntil!.toISOString()}::timestamptz)
        ON CONFLICT (organization_id) DO UPDATE SET last_started_at = now(), active_job_id = excluded.active_job_id, lease_until = excluded.lease_until`);
      return job;
    });
  }

  private fenced(fence: BoardJobFence) {
    return sql`id = ${fence.jobId} AND state = 'running' AND lease_owner = ${fence.owner}
      AND lease_epoch = ${fence.epoch.toString()}::bigint AND lease_until > now()`;
  }

  async checkpoint(fence: BoardJobFence, cursor: unknown): Promise<boolean> {
    const result = await this.db.execute(sql`UPDATE board_job SET cursor = ${JSON.stringify(cursor ?? null)}::jsonb, updated_at = now()
      WHERE ${this.fenced(fence)} RETURNING id`);
    return result.rows.length > 0;
  }

  async extendLease(fence: BoardJobFence, leaseMs: number): Promise<boolean> {
    const result = await this.db.execute(sql`UPDATE board_job SET lease_until = now() + ${leaseMs} * interval '1 millisecond', updated_at = now()
      WHERE ${this.fenced(fence)} RETURNING id`);
    if (result.rows.length === 0) return false;
    await this.db.execute(sql`UPDATE board_job_tenant SET lease_until = now() + ${leaseMs} * interval '1 millisecond' WHERE active_job_id = ${fence.jobId}`);
    return true;
  }

  async transition(fence: BoardJobFence, to: BoardJobTransition): Promise<boolean> {
    const set = (() => {
      switch (to.state) {
        // A newer generation requested during the run: run again from the
        // beginning. Column references read the row before this update.
        case "done": return sql`completed_generation = claimed_generation, last_error_code = NULL,
          state = CASE WHEN requested_generation > claimed_generation THEN 'queued' ELSE 'done' END,
          cursor = CASE WHEN requested_generation > claimed_generation THEN NULL ELSE cursor END,
          attempt = CASE WHEN requested_generation > claimed_generation THEN 0 ELSE attempt END,
          available_at = CASE WHEN requested_generation > claimed_generation THEN now() ELSE available_at END`;
        case "queued": return sql`state = 'queued', cursor = ${JSON.stringify(to.cursor ?? null)}::jsonb,
          available_at = ${to.notBefore ? sql`greatest(now(), ${to.notBefore.toISOString()}::timestamptz)` : sql`now()`},
          ${to.resetAttempts ? sql`attempt = 0,` : sql``} last_error_code = NULL`;
        case "retry": return sql`state = 'retry', attempt = ${to.attempt}, last_error_code = ${to.errorCode},
          available_at = now() + ${to.delayMs} * interval '1 millisecond'`;
        case "paused": return sql`state = 'paused', last_error_code = ${to.errorCode}`;
        case "failed": return sql`state = 'failed', last_error_code = ${to.errorCode}`;
        case "canceled": return sql`state = 'canceled', last_error_code = ${to.errorCode}`;
      }
    })();
    return this.db.transaction(async (tx) => {
      const result = await tx.execute(sql`UPDATE board_job SET ${set}, lease_owner = NULL, lease_until = NULL, updated_at = now()
        WHERE ${this.fenced(fence)} RETURNING id`);
      if (result.rows.length === 0) return false;
      await tx.execute(sql`UPDATE board_job_tenant SET active_job_id = NULL, lease_until = NULL WHERE active_job_id = ${fence.jobId}`);
      return true;
    });
  }

  async requeue(organizationId: string, jobId: string): Promise<boolean> {
    const result = await this.db.execute(sql`UPDATE board_job SET state = 'queued', attempt = 0, available_at = now(), updated_at = now()
      WHERE id = ${jobId} AND organization_id = ${organizationId} AND state IN ('failed', 'paused') RETURNING id`);
    return result.rows.length === 1;
  }

  async find(jobId: string): Promise<BoardJobRecord | null> {
    const result = await this.db.execute<Row>(sql`SELECT ${COLUMNS} FROM board_job WHERE id = ${jobId}`);
    return result.rows[0] ? toJob(result.rows[0]) : null;
  }

  async prune(): Promise<number> {
    const result = await this.db.execute(sql`DELETE FROM board_job WHERE
      -- A done receipt only when no newer generation is waiting. DELETE
      -- rechecks this against a row a concurrent enqueue just re-armed.
      (state = 'done' AND completed_generation = requested_generation AND updated_at < now() - interval '7 days')
      OR (state = 'canceled' AND updated_at < now() - interval '7 days')
      OR (state = 'failed' AND updated_at < now() - interval '30 days') RETURNING id`);
    return result.rows.length;
  }

  async heartbeat(processId: string, capabilities: readonly BoardJobCapability[]): Promise<void> {
    await this.db.execute(sql`INSERT INTO board_job_process (process_id, consumers, heartbeat_at)
      VALUES (${processId}, ${JSON.stringify(capabilities)}::jsonb, now())
      ON CONFLICT (process_id) DO UPDATE SET consumers = excluded.consumers, heartbeat_at = now()`);
  }

  async hasFreshConsumer(kind: string, payloadVersion: number, maxAgeMs: number): Promise<boolean> {
    const result = await this.db.execute<{ ok: boolean }>(sql`SELECT EXISTS (
      SELECT 1 FROM board_job_process p, jsonb_array_elements(p.consumers) c
      WHERE p.heartbeat_at > now() - ${maxAgeMs} * interval '1 millisecond'
        AND c->>'kind' = ${kind} AND c->'payloadVersions' @> ${JSON.stringify([payloadVersion])}::jsonb) AS ok`);
    return result.rows[0]?.ok === true;
  }

  async stats(staleAfterMs: number): Promise<BoardJobStats> {
    const kinds = await this.db.execute<Row>(sql`SELECT kind,
        count(*) FILTER (WHERE state = 'queued')::int AS queued, count(*) FILTER (WHERE state = 'running')::int AS running,
        count(*) FILTER (WHERE state = 'retry')::int AS retry, count(*) FILTER (WHERE state = 'paused')::int AS paused,
        count(*) FILTER (WHERE state = 'failed')::int AS failed,
        (extract(epoch FROM now() - min(available_at) FILTER (WHERE state IN ('queued', 'retry') AND available_at <= now())) * 1000)::bigint AS oldest
      FROM board_job GROUP BY kind ORDER BY kind`);
    const stale = await this.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM board_job_process
      WHERE heartbeat_at <= now() - ${staleAfterMs} * interval '1 millisecond'`);
    return {
      byKind: kinds.rows.map((r) => ({
        kind: r.kind as string, queued: Number(r.queued), running: Number(r.running), retry: Number(r.retry),
        paused: Number(r.paused), failed: Number(r.failed), oldestEligibleAgeMs: r.oldest === null ? null : Number(r.oldest),
      })),
      staleProcesses: stale.rows[0]?.n ?? 0,
    };
  }
}
