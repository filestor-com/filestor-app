import type { AuditEvent } from "@filestor/shared/contracts";
import type { AuditRow } from "../../services/audit.service";

/** Preserve the JSON timestamp contract without leaking Date into wire types. */
export function toAuditLog(result: { rows: AuditRow[]; total: number }): { rows: AuditEvent[]; total: number } {
  return { rows: result.rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })), total: result.total };
}
