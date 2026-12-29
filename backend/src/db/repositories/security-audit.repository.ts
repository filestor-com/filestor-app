import { lt } from "drizzle-orm";
import { securityAuditEvent } from "../app-schema";
import type { DbExecutor } from "../executor";
import type { SecurityAuditRecord, SecurityAuditRepositoryPort } from "../../services/security-audit-ports";

/** Separate table: no query can add these rows to audit_log's org feed.
 *  Bind to a standalone primary executor; best-effort events are emitted
 *  only after business commit. No audience-wide read API is introduced. */
export class DrizzleSecurityAuditRepository implements SecurityAuditRepositoryPort {
  constructor(private readonly db: DbExecutor) {}

  async insert(row: SecurityAuditRecord): Promise<void> {
    await this.db.insert(securityAuditEvent).values({
      id: row.id, audience: row.audience, accountUserId: row.accountUserId,
      platformAuthority: row.platformAuthority, actorUserId: row.actorUserId,
      authMethod: row.authMethod, apiTokenId: row.apiTokenId, action: row.action, outcome: row.outcome,
      targetTokenId: row.targetTokenId, scopeNames: row.scopeNames ? [...row.scopeNames] : null,
      expiresAt: row.expiresAt, affectedCount: row.affectedCount, permission: row.permission,
      reason: row.reason, createdAt: row.createdAt,
      operationId: row.operationId ?? null, actionRequestId: row.actionRequestId ?? null,
      previousValue: row.previousValue ?? null, newValue: row.newValue ?? null,
      actionProof: row.actionProof ?? null, subjectId: row.subjectId ?? null, subjectVersion: row.subjectVersion ?? null,
      artifactSha256: row.artifactSha256 ?? null, retentionFrom: row.retentionFrom ?? null, retentionTo: row.retentionTo ?? null,
    }).onConflictDoNothing({ target: securityAuditEvent.id });
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const rows = await this.db.delete(securityAuditEvent).where(lt(securityAuditEvent.createdAt, cutoff))
      .returning({ id: securityAuditEvent.id });
    return rows.length;
  }
}
