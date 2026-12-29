// Postgres adapter for the GitHub delivery inbox (docs/design/board-github.md
// § G3 contract, Records). Identity only; one row per account and delivery.
import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type { GitHubDeliveryFacts, GitHubDeliveryRepository, StoredGitHubDelivery } from "../../services/board-github-ports";

type Row = Record<string, unknown>;
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(v as string));
const ids = (values: readonly number[]) => (values.length === 0
  ? sql`'{}'::bigint[]`
  : sql`ARRAY[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::bigint[]`);

const DELIVERY_COLUMNS = sql.raw(`id, organization_id, account_id, delivery_id, event, action, repository_id::text AS repository_id,
  repository_ids::text[] AS repository_ids, subject_kind, subject_id::text AS subject_id, subject_number, subject_sha, source_updated_at, received_at`);

function toDelivery(r: Row): StoredGitHubDelivery {
  return {
    id: r.id as string, organizationId: r.organization_id as string, accountId: r.account_id as string, deliveryId: r.delivery_id as string,
    event: r.event as StoredGitHubDelivery["event"], action: (r.action as string | null) ?? null,
    repositoryId: r.repository_id === null ? null : Number(r.repository_id), repositoryIds: (r.repository_ids as string[]).map(Number),
    subjectKind: r.subject_kind as StoredGitHubDelivery["subjectKind"], subjectId: r.subject_id === null ? null : Number(r.subject_id),
    subjectNumber: r.subject_number === null ? null : Number(r.subject_number),
    subjectSha: (r.subject_sha as string | null) ?? null,
    sourceUpdatedAt: r.source_updated_at === null ? null : date(r.source_updated_at), receivedAt: date(r.received_at),
  };
}

export class DrizzleGitHubDeliveryRepository implements GitHubDeliveryRepository {
  constructor(private readonly db: DbExecutor) {}

  async accountsForInstallation(installationId: number): Promise<Array<{ organizationId: string; accountId: string }>> {
    const result = await this.db.execute<{ organization_id: string; id: string }>(sql`SELECT organization_id, id FROM board_github_account
      WHERE installation_id = ${installationId} ORDER BY organization_id, id`);
    return result.rows.map((r) => ({ organizationId: r.organization_id, accountId: r.id }));
  }

  async insert(organizationId: string, accountId: string, facts: GitHubDeliveryFacts): Promise<boolean> {
    const result = await this.db.execute(sql`INSERT INTO board_github_delivery (organization_id, id, account_id, delivery_id, event, action,
        repository_id, repository_ids, subject_kind, subject_id, subject_number, subject_sha, source_updated_at)
      VALUES (${organizationId}, ${crypto.randomUUID()}, ${accountId}, ${facts.deliveryId}, ${facts.event}, ${facts.action}, ${facts.repositoryId},
        ${ids(facts.repositoryIds)}, ${facts.subjectKind}, ${facts.subjectId}, ${facts.subjectNumber}, ${facts.subjectSha},
        ${facts.sourceUpdatedAt ? facts.sourceUpdatedAt.toISOString() : null}::timestamptz)
      ON CONFLICT (account_id, delivery_id) DO NOTHING RETURNING id`);
    return result.rows.length > 0;
  }

  async pendingLifecycle(organizationId: string, accountId: string, limit: number): Promise<StoredGitHubDelivery[]> {
    const result = await this.db.execute<Row>(sql`SELECT ${DELIVERY_COLUMNS} FROM board_github_delivery
      WHERE organization_id = ${organizationId} AND account_id = ${accountId} AND processed_at IS NULL
        AND event IN ('installation', 'installation_repositories')
      ORDER BY received_at, id LIMIT ${limit}`);
    return result.rows.map(toDelivery);
  }

  async repositoryDeletions(organizationId: string, repositoryId: number, window: { after: Date | null; before: Date },
    position: { receivedAt: Date; id: string } | null, limit: number): Promise<StoredGitHubDelivery[]> {
    const result = await this.db.execute<Row>(sql`SELECT ${DELIVERY_COLUMNS} FROM board_github_delivery
      WHERE organization_id = ${organizationId} AND repository_id = ${repositoryId}
        AND received_at < ${window.before.toISOString()}::timestamptz
        ${window.after ? sql`AND received_at > ${window.after.toISOString()}::timestamptz` : sql``}
        ${position ? sql`AND (received_at, id) > (${position.receivedAt.toISOString()}::timestamptz, ${position.id})` : sql``}
        AND ((event = 'issues' AND action IN ('deleted', 'transferred')) OR (event = 'issue_comment' AND action = 'deleted'))
      ORDER BY received_at, id LIMIT ${limit}`);
    return result.rows.map(toDelivery);
  }

  async markProcessed(organizationId: string, deliveryIds: readonly string[]): Promise<void> {
    if (deliveryIds.length === 0) return;
    await this.db.execute(sql`UPDATE board_github_delivery SET processed_at = now()
      WHERE organization_id = ${organizationId} AND id = ANY(ARRAY[${sql.join(deliveryIds.map((v) => sql`${v}`), sql`, `)}]::text[])`);
  }

  async sweepProcessed(organizationId: string, before: Date): Promise<number> {
    // Lifecycle deliveries once processed; repository deliveries, which each
    // binding consumes through its own watermark, by receipt.
    const result = await this.db.execute(sql`DELETE FROM board_github_delivery
      WHERE organization_id = ${organizationId} AND (processed_at < ${before.toISOString()}::timestamptz
        OR (event NOT IN ('installation', 'installation_repositories') AND received_at < ${before.toISOString()}::timestamptz))
      RETURNING id`)
    return result.rows.length;
  }
}
