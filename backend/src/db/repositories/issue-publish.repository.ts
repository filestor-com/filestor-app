import { and, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { BoardObjectWrite } from "../../services/board-store-ports";
import type { IssueLocation, IssuePublishGuard } from "../../services/issue-store-ports";
import { issueDatabase as catalog } from "../issue-schema";
import type * as schema from "../schema";

/** Hold a shared lock only while publishing the conditional PUT. All
 *  callbacks that acquire other pool connections have already returned. */
export class DrizzleIssuePublishGuard implements IssuePublishGuard {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

  whilePresent({ root, databaseId }: IssueLocation, upload: () => Promise<BoardObjectWrite>) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ id: catalog.id }).from(catalog).where(and(
        eq(catalog.organizationId, root.organizationId), eq(catalog.id, databaseId),
        eq(catalog.rootId, root.id), isNull(catalog.deletingAt),
      )).for("share");
      return row ? upload() : null;
    });
  }
}
