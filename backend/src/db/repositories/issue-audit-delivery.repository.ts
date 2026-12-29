import { and, eq, inArray, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { IssueAuditDelivery, IssueAuditRecord } from "../../services/issue-audit-ports";
import { auditLog } from "../app-schema";
import { issueAuditDelivery as delivered, issueDatabase as catalog } from "../issue-schema";
import type * as schema from "../schema";
import type { RootRepository } from "../../services/root-ports";

export class DrizzleIssueAuditDelivery implements IssueAuditDelivery {
  constructor(
    private readonly db: NodePgDatabase<typeof schema>,
    private readonly roots: Pick<RootRepository, "findById">,
  ) {}

  async databaseIds(organizationId: string) {
    const rows = await this.db.select({ id: catalog.id }).from(catalog)
      .where(and(eq(catalog.organizationId, organizationId), isNull(catalog.deletingAt)));
    return rows.map(({ id }) => id).sort();
  }

  async locate(organizationId: string, databaseId: string) {
    const [entry] = await this.db.select({ rootId: catalog.rootId }).from(catalog)
      .where(and(eq(catalog.organizationId, organizationId), eq(catalog.id, databaseId), isNull(catalog.deletingAt)));
    if (!entry) return null;
    const root = await this.roots.findById(entry.rootId, organizationId);
    if (!root) throw new Error("Missing database root");
    return { root, databaseId };
  }

  async deliver(organizationId: string, databaseId: string, records: readonly IssueAuditRecord[]) {
    if (!records.length) return;
    await this.db.transaction(async (tx) => {
      const ids = await tx.insert(delivered).values(records.map(({ id }) => ({ organizationId, databaseId, eventId: id })))
        .onConflictDoNothing().returning({ id: delivered.eventId });
      const pending = new Set(ids.map(({ id }) => id));
      if (!pending.size) return;
      const events = records.filter((row) => pending.has(row.id));
      if (events.length !== pending.size || events.some((row) => row.organizationId !== organizationId)) {
        throw new Error("Invalid audit batch");
      }
      await tx.insert(auditLog).values(events);
    });
  }

  async acknowledged(organizationId: string, databaseId: string, ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.db.select({ id: delivered.eventId }).from(delivered)
      .where(and(eq(delivered.organizationId, organizationId), eq(delivered.databaseId, databaseId), inArray(delivered.eventId, ids)));
    return rows.map(({ id }) => id);
  }
}
