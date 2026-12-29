import { and, count, desc, eq, gte, lt, or } from "drizzle-orm";
import { auditLog } from "../app-schema";
import type { DbExecutor } from "../executor";
import type { AuditEvent, AuditRow } from "../../services/audit.service";
import type {
  AuditCountParams,
  AuditListParams,
  AuditRepository,
} from "../../services/audit-ports";

/** Drizzle implementation of AuditRepository — sole writer/reader of
 *  `audit_log`. Cursor pagination is `(created_at DESC, id DESC)` so
 *  events sharing a millisecond get a deterministic tiebreaker. */
export class DrizzleAuditRepository implements AuditRepository {
  constructor(private readonly db: DbExecutor) {}

  async insert(
    row: AuditEvent & { id: string; createdAt: Date; metadata: Record<string, unknown> | null },
  ): Promise<void> {
    await this.db.insert(auditLog).values(row);
  }

  async listForOrganization(params: AuditListParams): Promise<AuditRow[]> {
    const limit = Math.min(Math.max(params.limit ?? 50, 1), 500);
    const conditions = [eq(auditLog.organizationId, params.organizationId)];
    if (params.actorUserId) conditions.push(eq(auditLog.actorUserId, params.actorUserId));
    if (params.action) conditions.push(eq(auditLog.action, params.action));
    if (params.since) conditions.push(gte(auditLog.createdAt, params.since));
    if (params.before) {
      // Compound cursor: rows strictly older than (before, beforeId).
      // Two pieces:
      //   - createdAt < before                       (older row)
      //   - createdAt = before AND id < beforeId     (same-timestamp tie, older id)
      // Without the second clause, two events sharing a millisecond can
      // both end up at a page boundary — one in page N's last row, one
      // in page N+1's first row, or worse, missed entirely.
      if (params.beforeId) {
        conditions.push(
          or(
            lt(auditLog.createdAt, params.before),
            and(eq(auditLog.createdAt, params.before), lt(auditLog.id, params.beforeId))!,
          )!,
        );
      } else {
        conditions.push(lt(auditLog.createdAt, params.before));
      }
    }
    const rows = await this.db
      .select()
      .from(auditLog)
      .where(and(...conditions))
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(limit);
    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      actorUserId: r.actorUserId,
      actorRole: r.actorRole,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      metadata: (r.metadata ?? null) as Record<string, unknown> | null,
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
      createdAt: r.createdAt,
    }));
  }

  async countForOrganization(params: AuditCountParams): Promise<number> {
    const conditions = [eq(auditLog.organizationId, params.organizationId)];
    if (params.actorUserId) conditions.push(eq(auditLog.actorUserId, params.actorUserId));
    if (params.action) conditions.push(eq(auditLog.action, params.action));
    if (params.since) conditions.push(gte(auditLog.createdAt, params.since));
    const rows = await this.db.select({ c: count() }).from(auditLog).where(and(...conditions));
    return Number(rows[0]?.c ?? 0);
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db
      .delete(auditLog)
      .where(lt(auditLog.createdAt, cutoff))
      .returning({ id: auditLog.id });
    return result.length;
  }
}
