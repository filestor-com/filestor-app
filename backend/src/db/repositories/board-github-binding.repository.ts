// Postgres adapter for GitHub bindings
// (docs/design/board-github.md § G2 contract, Records). Since imports were
// removed (docs/design/board-github-imports-removed.md, PR 5b; migration
// 0086) every binding is a pull-request link. Implements service-owned
// ports; no business policy here.
import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type { GitHubSyncState,
  GitHubBindingRecord, GitHubBindingRepository, GitHubBindingStart, GitHubLinkPauseReason,
} from "../../services/board-github-ports";

type Row = Record<string, unknown>;
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(v as string));
const dateOrNull = (v: unknown): Date | null => (v === null || v === undefined ? null : date(v));

/** Binding columns for alias `b`, with the account's login when connected. */
const BINDING_COLUMNS = sql.raw(`b.id, b.organization_id, b.board_id, b.account_id, a.login AS account_login,
  b.repository_id::text AS repository_id, b.repository_node_id, b.repository_full_name, b.repository_private, b.mode,
  b.status, b.pause_reason, b.last_error_code, b.generation::text AS generation, b.started_at, b.finished_at,
  b.pr_reconciled_through, b.pr_list_etag`);
const BINDING_FROM = sql.raw(`board_github_binding b
  LEFT JOIN board_github_account a ON a.organization_id = b.organization_id AND a.id = b.account_id`);

function toBinding(r: Row): GitHubBindingRecord {
  return {
    id: r.id as string,
    organizationId: r.organization_id as string,
    boardId: r.board_id as string,
    accountId: (r.account_id as string | null) ?? null,
    accountLogin: (r.account_login as string | null) ?? null,
    repositoryId: Number(r.repository_id),
    repositoryNodeId: r.repository_node_id as string,
    repositoryFullName: r.repository_full_name as string,
    repositoryPrivate: r.repository_private as boolean,
    mode: r.mode as GitHubBindingRecord["mode"],
    status: r.status as GitHubBindingRecord["status"],
    pauseReason: (r.pause_reason as GitHubBindingRecord["pauseReason"]) ?? null,
    lastErrorCode: (r.last_error_code as string | null) ?? null,
    generation: BigInt(r.generation as string),
    startedAt: date(r.started_at),
    finishedAt: dateOrNull(r.finished_at),
    prReconciledThrough: dateOrNull(r.pr_reconciled_through),
    prListEtag: (r.pr_list_etag as string | null) ?? null,
  };
}

export class DrizzleGitHubBindingRepository implements GitHubBindingRepository {
  constructor(private readonly db: DbExecutor) {}

  private async one(organizationId: string, bindingId: string): Promise<GitHubBindingRecord | null> {
    const result = await this.db.execute<Row>(sql`SELECT ${BINDING_COLUMNS} FROM ${BINDING_FROM}
      WHERE b.organization_id = ${organizationId} AND b.id = ${bindingId}`);
    return result.rows[0] ? toBinding(result.rows[0]) : null;
  }

  async listForBoard(organizationId: string, boardId: string): Promise<GitHubBindingRecord[]> {
    const result = await this.db.execute<Row>(sql`SELECT ${BINDING_COLUMNS} FROM ${BINDING_FROM}
      WHERE b.organization_id = ${organizationId} AND b.board_id = ${boardId}
      ORDER BY lower(b.repository_full_name), b.created_at, b.id`);
    return result.rows.map(toBinding);
  }

  async listLiveForAccountRepositories(organizationId: string, accountId: string, repositoryIds: readonly number[]): Promise<GitHubBindingRecord[]> {
    if (repositoryIds.length === 0) return [];
    const ids = sql.join(repositoryIds.map((id) => sql`${id}`), sql`, `);
    const result = await this.db.execute<Row>(sql`SELECT ${BINDING_COLUMNS} FROM ${BINDING_FROM}
      WHERE b.organization_id = ${organizationId} AND b.account_id = ${accountId} AND b.repository_id = ANY(ARRAY[${ids}]::bigint[])
        AND b.status NOT IN ('unlinked', 'removing')
      ORDER BY b.id`);
    return result.rows.map(toBinding);
  }

  async find(organizationId: string, boardId: string, bindingId: string): Promise<GitHubBindingRecord | null> {
    const found = await this.one(organizationId, bindingId);
    return found && found.boardId === boardId ? found : null;
  }

  async findLive(organizationId: string, boardId: string, repositoryId: number): Promise<GitHubBindingRecord | null> {
    const result = await this.db.execute<Row>(sql`SELECT ${BINDING_COLUMNS} FROM ${BINDING_FROM}
      WHERE b.organization_id = ${organizationId} AND b.board_id = ${boardId} AND b.provider_host = 'github.com'
        AND b.repository_id = ${repositoryId} AND b.status <> 'unlinked'`);
    return result.rows[0] ? toBinding(result.rows[0]) : null;
  }

  async countLive(organizationId: string, boardId: string): Promise<number> {
    const result = await this.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM board_github_binding
      WHERE organization_id = ${organizationId} AND board_id = ${boardId} AND status <> 'unlinked'`);
    return Number(result.rows[0]?.n ?? 0);
  }

  async create(organizationId: string, boardId: string, bindingId: string, start: GitHubBindingStart): Promise<GitHubBindingRecord> {
    await this.db.execute(sql`INSERT INTO board_github_binding (organization_id, board_id, id, account_id, repository_id, repository_node_id,
        repository_full_name, repository_private, status, started_by_user_id, mode)
      VALUES (${organizationId}, ${boardId}, ${bindingId}, ${start.accountId}, ${start.repositoryId}, ${start.repositoryNodeId},
        ${start.repositoryFullName}, ${start.repositoryPrivate}, 'queued', ${start.startedByUserId}, 'pull_requests')`);
    return (await this.one(organizationId, bindingId))!;
  }

  async restart(organizationId: string, bindingId: string, start: GitHubBindingStart): Promise<GitHubBindingRecord> {
    await this.db.execute(sql`UPDATE board_github_binding SET
        account_id = ${start.accountId}, repository_node_id = ${start.repositoryNodeId}, repository_full_name = ${start.repositoryFullName},
        repository_private = ${start.repositoryPrivate}, status = 'queued', pause_reason = NULL,
        last_error_code = NULL, generation = generation + 1,
        started_by_user_id = ${start.startedByUserId}, started_at = now(), finished_at = NULL, updated_at = now()
      WHERE organization_id = ${organizationId} AND id = ${bindingId}`);
    return (await this.one(organizationId, bindingId))!;
  }

  async findById(organizationId: string, bindingId: string): Promise<GitHubBindingRecord | null> {
    return this.one(organizationId, bindingId);
  }

  async findActiveBoardByKey(organizationId: string, key: string): Promise<{ id: string } | null> {
    const result = await this.db.execute<{ id: string }>(sql`SELECT id FROM board
      WHERE organization_id = ${organizationId} AND key = ${key} AND archived_at IS NULL`);
    return result.rows[0] ? { id: result.rows[0].id } : null;
  }

  async listPullRequestLinksForRepository(organizationId: string, repositoryId: number, after: string | null, limit: number): Promise<GitHubBindingRecord[]> {
    const result = await this.db.execute<Row>(sql`SELECT ${BINDING_COLUMNS} FROM ${BINDING_FROM}
      WHERE b.organization_id = ${organizationId} AND b.repository_id = ${repositoryId}
        AND b.status = 'complete'
        AND (${after}::text IS NULL OR b.id::text > ${after}::text)
      ORDER BY b.id::text LIMIT ${limit}`);
    return result.rows.map(toBinding);
  }

  async lockById(organizationId: string, bindingId: string): Promise<GitHubBindingRecord | null> {
    const locked = await this.db.execute(sql`SELECT id FROM board_github_binding WHERE organization_id = ${organizationId} AND id = ${bindingId} FOR UPDATE`);
    return locked.rows.length ? this.one(organizationId, bindingId) : null;
  }

  /** One run-state update, only while the binding is at `generation` and
   *  neither unlinked nor being removed. */
  private async runUpdate(organizationId: string, bindingId: string, generation: bigint, set: ReturnType<typeof sql>): Promise<boolean> {
    const result = await this.db.execute(sql`UPDATE board_github_binding SET ${set}, updated_at = now()
      WHERE organization_id = ${organizationId} AND id = ${bindingId} AND generation = ${generation.toString()}::bigint
        AND status NOT IN ('unlinked', 'removing')
      RETURNING id`);
    return result.rows.length > 0;
  }

  pause(organizationId: string, bindingId: string, generation: bigint, reason: GitHubLinkPauseReason, errorCode: string): Promise<boolean> {
    return this.runUpdate(organizationId, bindingId, generation, sql`status = 'paused', pause_reason = ${reason}, last_error_code = ${errorCode}`);
  }

  setSyncState(organizationId: string, bindingId: string, generation: bigint, state: GitHubSyncState): Promise<boolean> {
    const sets = [];
    if (state.prReconciledThrough) sets.push(sql`pr_reconciled_through = ${state.prReconciledThrough.toISOString()}::timestamptz`);
    if (state.prListEtag !== undefined) sets.push(sql`pr_list_etag = ${state.prListEtag}`);
    if (sets.length === 0) return Promise.resolve(true);
    return this.runUpdate(organizationId, bindingId, generation, sql.join(sets, sql`, `));
  }

  finish(organizationId: string, bindingId: string, generation: bigint): Promise<boolean> {
    return this.runUpdate(organizationId, bindingId, generation, sql`status = 'complete', pause_reason = NULL, last_error_code = NULL, finished_at = now()`);
  }

  async resumeFromAccessPause(organizationId: string, bindingId: string, generation: bigint): Promise<boolean> {
    const result = await this.db.execute(sql`UPDATE board_github_binding
      SET status = 'complete', pause_reason = NULL, last_error_code = NULL, finished_at = now(), updated_at = now()
      WHERE organization_id = ${organizationId} AND id = ${bindingId} AND generation = ${generation.toString()}::bigint
        AND status = 'paused' AND pause_reason = 'access'
      RETURNING id`);
    return result.rows.length > 0;
  }

  async unlink(organizationId: string, bindingId: string, status: "unlinked" | "removing", accessLost = false): Promise<GitHubBindingRecord> {
    await this.db.execute(sql`UPDATE board_github_binding SET status = ${status}, generation = generation + 1, pause_reason = NULL,
        last_error_code = CASE WHEN ${accessLost} THEN 'BOARD_GITHUB_ACCESS_LOST' ELSE last_error_code END,
        finished_at = coalesce(finished_at, now()), updated_at = now()
      WHERE organization_id = ${organizationId} AND id = ${bindingId}`);
    return (await this.one(organizationId, bindingId))!;
  }

  async deleteBinding(organizationId: string, bindingId: string): Promise<void> {
    await this.db.execute(sql`DELETE FROM board_github_binding WHERE organization_id = ${organizationId} AND id = ${bindingId}`);
  }

  async releasePullRequestLinks(organizationId: string, accountId: string): Promise<number> {
    const result = await this.db.execute(sql`UPDATE board_github_binding SET status = 'unlinked', generation = generation + 1, pause_reason = NULL,
        finished_at = coalesce(finished_at, now()), updated_at = now()
      WHERE organization_id = ${organizationId} AND account_id = ${accountId} AND status NOT IN ('unlinked', 'removing')
      RETURNING id`);
    return result.rows.length;
  }
}
