import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { IssueDeletionRepository } from "../../services/issue-delete.consumer";
import type { IssueLocation } from "../../services/issue-store-ports";
import { issueDatabase as catalog, issueDatabaseTombstone } from "../issue-schema";
import type * as schema from "../schema";
import { DrizzleIssuePrefixRepository } from "./issue-prefix.repository";
import type { RootRepository } from "../../services/root-ports";

export class DrizzleIssueDeletionRepository implements IssueDeletionRepository {
  constructor(
    private readonly db: NodePgDatabase<typeof schema>,
    private readonly roots: Pick<RootRepository, "findById">,
  ) {}

  async locate(organizationId: string, id: string): Promise<IssueLocation | "active" | null> {
    const [row] = await this.db.select({ rootId: catalog.rootId, deletingAt: catalog.deletingAt }).from(catalog)
      .where(and(eq(catalog.organizationId, organizationId), eq(catalog.id, id)));
    if (!row) return null;
    if (!row.deletingAt) return "active";
    const root = await this.roots.findById(row.rootId, organizationId);
    if (!root) throw new Error("Issue database root is missing");
    return { root, databaseId: id };
  }

  async tombstones(organizationId: string, ids: readonly string[]) {
    if (!ids.length) return new Set<string>();
    const rows = await this.db.select({ id: issueDatabaseTombstone.databaseId }).from(issueDatabaseTombstone)
      .where(and(eq(issueDatabaseTombstone.organizationId, organizationId), inArray(issueDatabaseTombstone.databaseId, [...ids])));
    return new Set(rows.map((row) => row.id));
  }

  async finish(organizationId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const deleted = await tx.delete(catalog)
        .where(and(eq(catalog.organizationId, organizationId), eq(catalog.id, id), isNotNull(catalog.deletingAt)))
        .returning({ id: catalog.id });
      if (deleted.length === 0) return;
      if (!await new DrizzleIssuePrefixRepository(tx).retire(organizationId, id)) throw new Error("Missing prefix reservation");
      await tx.insert(issueDatabaseTombstone).values({ organizationId, databaseId: id });
    });
  }
}
