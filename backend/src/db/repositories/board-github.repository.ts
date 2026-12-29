// Postgres adapters for the GitHub integration's G1 records
// (docs/design/board-github.md § G1 contract): connected accounts and
// connect flows. Implements service-owned ports; no business policy here.
import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type {
  GitHubAccountCursor, GitHubAccountRecord, GitHubAccountRepository, GitHubConnectFlowRecord, GitHubConnectFlowRepository,
  GitHubInstallationFacts,
} from "../../services/board-github-ports";
import type { GitHubConnectErrorCode, GitHubConnectReturn, GitHubConnectStatus } from "@filestor/shared/board-github";

type Row = Record<string, unknown>;
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(v as string));

const ACCOUNT_COLUMNS = sql.raw(`id, organization_id, installation_id::text AS installation_id, github_account_id::text AS github_account_id,
  login, account_type, repository_selection, permission_issues, permission_pull_requests, permission_checks, permission_statuses,
  permission_metadata, status, last_error_code, connected_at, verified_at, rate_limited_until`);

function toAccount(r: Row): GitHubAccountRecord {
  return {
    id: r.id as string,
    organizationId: r.organization_id as string,
    installationId: Number(r.installation_id),
    githubAccountId: Number(r.github_account_id),
    login: r.login as string,
    accountType: r.account_type as GitHubAccountRecord["accountType"],
    repositorySelection: r.repository_selection as GitHubAccountRecord["repositorySelection"],
    permissions: {
      issues: r.permission_issues as GitHubAccountRecord["permissions"]["issues"],
      pullRequests: r.permission_pull_requests as GitHubAccountRecord["permissions"]["pullRequests"],
      checks: r.permission_checks as GitHubAccountRecord["permissions"]["checks"],
      statuses: r.permission_statuses as GitHubAccountRecord["permissions"]["statuses"],
      metadata: r.permission_metadata as GitHubAccountRecord["permissions"]["metadata"],
    },
    status: r.status as GitHubAccountRecord["status"],
    lastErrorCode: (r.last_error_code as string | null) ?? null,
    connectedAt: date(r.connected_at),
    verifiedAt: date(r.verified_at),
    rateLimitedUntil: r.rate_limited_until === null || r.rate_limited_until === undefined ? null : date(r.rate_limited_until),
  };
}

/** The installation facts as SET assignments, shared by upsert and verify. */
function factColumns(facts: GitHubInstallationFacts) {
  return sql`github_account_id = ${facts.githubAccountId}, login = ${facts.login}, account_type = ${facts.accountType},
    repository_selection = ${facts.repositorySelection}, permission_issues = ${facts.permissions.issues},
    permission_pull_requests = ${facts.permissions.pullRequests}, permission_checks = ${facts.permissions.checks},
    permission_statuses = ${facts.permissions.statuses}, permission_metadata = ${facts.permissions.metadata},
    status = ${facts.status}, last_error_code = NULL, verified_at = ${facts.verifiedAt.toISOString()}::timestamptz, updated_at = now()`;
}

export class DrizzleGitHubAccountRepository implements GitHubAccountRepository {
  constructor(private readonly db: DbExecutor) {}

  async lockOrganization(organizationId: string): Promise<void> {
    await this.db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`board_github_account:${organizationId}`}))`);
  }

  async list(organizationId: string, after: GitHubAccountCursor | null, limit: number): Promise<GitHubAccountRecord[]> {
    const result = await this.db.execute<Row>(sql`SELECT ${ACCOUNT_COLUMNS} FROM board_github_account
      WHERE organization_id = ${organizationId}
        ${after ? sql`AND (lower(login), id) > (lower(${after.login}), ${after.id})` : sql``}
      ORDER BY lower(login), id LIMIT ${limit}`);
    return result.rows.map(toAccount);
  }

  async find(organizationId: string, accountId: string): Promise<GitHubAccountRecord | null> {
    const result = await this.db.execute<Row>(sql`SELECT ${ACCOUNT_COLUMNS} FROM board_github_account
      WHERE organization_id = ${organizationId} AND id = ${accountId}`);
    return result.rows[0] ? toAccount(result.rows[0]) : null;
  }

  async findByInstallation(organizationId: string, installationId: number): Promise<GitHubAccountRecord | null> {
    const result = await this.db.execute<Row>(sql`SELECT ${ACCOUNT_COLUMNS} FROM board_github_account
      WHERE organization_id = ${organizationId} AND installation_id = ${installationId}`);
    return result.rows[0] ? toAccount(result.rows[0]) : null;
  }

  async count(organizationId: string): Promise<number> {
    const result = await this.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM board_github_account WHERE organization_id = ${organizationId}`);
    return result.rows[0]?.n ?? 0;
  }

  async upsert(organizationId: string, facts: GitHubInstallationFacts, connectedByUserId: string): Promise<GitHubAccountRecord> {
    const p = facts.permissions;
    const result = await this.db.execute<Row>(sql`
      INSERT INTO board_github_account (id, organization_id, installation_id, github_account_id, login, account_type, repository_selection,
        permission_issues, permission_pull_requests, permission_checks, permission_statuses, permission_metadata, status,
        connected_by_user_id, verified_at)
      VALUES (${crypto.randomUUID()}, ${organizationId}, ${facts.installationId}, ${facts.githubAccountId}, ${facts.login}, ${facts.accountType},
        ${facts.repositorySelection}, ${p.issues}, ${p.pullRequests}, ${p.checks}, ${p.statuses}, ${p.metadata}, ${facts.status},
        ${connectedByUserId}, ${facts.verifiedAt.toISOString()}::timestamptz)
      ON CONFLICT (organization_id, installation_id) DO UPDATE SET ${factColumns(facts)}
      RETURNING ${ACCOUNT_COLUMNS}`);
    return toAccount(result.rows[0]!);
  }

  async verify(organizationId: string, accountId: string, facts: GitHubInstallationFacts): Promise<GitHubAccountRecord | null> {
    const result = await this.db.execute<Row>(sql`UPDATE board_github_account SET ${factColumns(facts)}
      WHERE organization_id = ${organizationId} AND id = ${accountId} RETURNING ${ACCOUNT_COLUMNS}`);
    return result.rows[0] ? toAccount(result.rows[0]) : null;
  }

  async lock(organizationId: string, accountId: string): Promise<GitHubAccountRecord | null> {
    const result = await this.db.execute<Row>(sql`SELECT ${ACCOUNT_COLUMNS} FROM board_github_account
      WHERE organization_id = ${organizationId} AND id = ${accountId} FOR UPDATE`);
    return result.rows[0] ? toAccount(result.rows[0]) : null;
  }

  async markUnverified(organizationId: string, accountId: string, status: "removed" | "unreachable" | "suspended", errorCode: string): Promise<GitHubAccountRecord | null> {
    const result = await this.db.execute<Row>(sql`UPDATE board_github_account SET status = ${status}, last_error_code = ${errorCode}, updated_at = now()
      WHERE organization_id = ${organizationId} AND id = ${accountId} RETURNING ${ACCOUNT_COLUMNS}`);
    return result.rows[0] ? toAccount(result.rows[0]) : null;
  }

  async spendP2Budget(organizationId: string, accountId: string, cost: number, limit: number): Promise<{ allowed: boolean; resetsAt: Date }> {
    // One statement under the row lock: a new window when the old one is an
    // hour old (or none), then spend only if the cost fits.
    const result = await this.db.execute<{ allowed: boolean; resets_at: string }>(sql`
      WITH current AS (
        SELECT id, CASE WHEN p2_window_started_at IS NULL OR p2_window_started_at <= now() - interval '1 hour' THEN now() ELSE p2_window_started_at END AS started,
          CASE WHEN p2_window_started_at IS NULL OR p2_window_started_at <= now() - interval '1 hour' THEN 0 ELSE p2_requests END AS used
        FROM board_github_account WHERE organization_id = ${organizationId} AND id = ${accountId} FOR UPDATE
      ), spent AS (
        UPDATE board_github_account a SET p2_window_started_at = c.started,
          p2_requests = CASE WHEN c.used + ${cost} <= ${limit} THEN c.used + ${cost} ELSE c.used END
        FROM current c WHERE a.organization_id = ${organizationId} AND a.id = c.id
        RETURNING c.used + ${cost} <= ${limit} AS allowed, c.started + interval '1 hour' AS resets_at
      )
      SELECT allowed, resets_at FROM spent`);
    const row = result.rows[0];
    if (!row) return { allowed: false, resetsAt: new Date(Date.now() + 60 * 60 * 1000) };
    return { allowed: row.allowed === true, resetsAt: new Date(row.resets_at) };
  }

  async setRateLimitedUntil(organizationId: string, accountId: string, until: Date): Promise<void> {
    await this.db.execute(sql`UPDATE board_github_account
      SET rate_limited_until = greatest(coalesce(rate_limited_until, ${until.toISOString()}::timestamptz), ${until.toISOString()}::timestamptz)
      WHERE organization_id = ${organizationId} AND id = ${accountId}`);
  }

  async delete(organizationId: string, accountId: string): Promise<GitHubAccountRecord | null> {
    const result = await this.db.execute<Row>(sql`DELETE FROM board_github_account
      WHERE organization_id = ${organizationId} AND id = ${accountId} RETURNING ${ACCOUNT_COLUMNS}`);
    return result.rows[0] ? toAccount(result.rows[0]) : null;
  }
}

const FLOW_COLUMNS = sql.raw("id, organization_id, user_id, return_to, status, error_code, account_id, expires_at");

function toFlow(r: Row): GitHubConnectFlowRecord {
  return {
    id: r.id as string,
    organizationId: r.organization_id as string,
    userId: r.user_id as string,
    returnTo: r.return_to as GitHubConnectReturn,
    status: r.status as GitHubConnectStatus,
    errorCode: (r.error_code as GitHubConnectErrorCode | null) ?? null,
    accountId: (r.account_id as string | null) ?? null,
    expiresAt: date(r.expires_at),
  };
}

export class DrizzleGitHubConnectFlowRepository implements GitHubConnectFlowRepository {
  constructor(private readonly db: DbExecutor) {}

  async insert(flow: { id: string; organizationId: string; userId: string; stateHash: string; returnTo: GitHubConnectReturn; expiresAt: Date }): Promise<void> {
    await this.db.execute(sql`INSERT INTO board_github_connect_flow (id, organization_id, user_id, state_hash, return_to, expires_at)
      VALUES (${flow.id}, ${flow.organizationId}, ${flow.userId}, ${flow.stateHash}, ${flow.returnTo}, ${flow.expiresAt.toISOString()}::timestamptz)`);
  }

  async findByStateHash(stateHash: string): Promise<GitHubConnectFlowRecord | null> {
    const result = await this.db.execute<Row>(sql`SELECT ${FLOW_COLUMNS} FROM board_github_connect_flow WHERE state_hash = ${stateHash}`);
    return result.rows[0] ? toFlow(result.rows[0]) : null;
  }

  async find(flowId: string): Promise<GitHubConnectFlowRecord | null> {
    const result = await this.db.execute<Row>(sql`SELECT ${FLOW_COLUMNS} FROM board_github_connect_flow WHERE id = ${flowId}`);
    return result.rows[0] ? toFlow(result.rows[0]) : null;
  }

  async claim(flowId: string): Promise<boolean> {
    const result = await this.db.execute(sql`UPDATE board_github_connect_flow SET status = 'finishing'
      WHERE id = ${flowId} AND status = 'pending' RETURNING id`);
    return result.rows.length === 1;
  }

  async finish(flowId: string, from: "pending" | "finishing", outcome: { status: Exclude<GitHubConnectStatus, "pending" | "finishing">; errorCode?: GitHubConnectErrorCode | null; accountId?: string | null }): Promise<boolean> {
    const result = await this.db.execute(sql`UPDATE board_github_connect_flow
      SET status = ${outcome.status}, error_code = ${outcome.errorCode ?? null}, account_id = ${outcome.accountId ?? null}, finished_at = now()
      WHERE id = ${flowId} AND status = ${from} RETURNING id`);
    return result.rows.length === 1;
  }

  async prune(before: Date): Promise<number> {
    const result = await this.db.execute(sql`DELETE FROM board_github_connect_flow
      WHERE coalesce(finished_at, expires_at) < ${before.toISOString()}::timestamptz RETURNING id`);
    return result.rows.length;
  }
}
