import { and, eq, isNull } from "drizzle-orm";
import type { IssuePrefixRepository } from "../../services/issue-prefix-ports";
import { organization } from "../auth-schema";
import { board } from "../board-schema";
import type { DbExecutor, DbTransaction } from "../executor";
import { issueDatabasePrefix as prefix } from "../issue-schema";

/** Both writers serialize on this row. Use a separate statement for the
 *  key lookup so it sees a competing writer's commit after the lock wait. */
export async function lockPrefixWorkspace(db: DbExecutor, organizationId: string): Promise<boolean> {
  const rows = await db.select({ id: organization.id }).from(organization)
    .where(eq(organization.id, organizationId)).for("no key update");
  return rows.length === 1;
}

async function boardHasKey(db: DbExecutor, organizationId: string, key: string): Promise<boolean> {
  // Include archived and deleting boards until the delete job removes the row.
  const rows = await db.select({ key: board.key }).from(board)
    .where(and(eq(board.organizationId, organizationId), eq(board.key, key))).limit(1);
  return rows.length > 0;
}

/** Called by Board creation under the workspace lock. */
export async function boardKeyTaken(db: DbExecutor, organizationId: string, key: string): Promise<boolean> {
  if (await boardHasKey(db, organizationId, key)) return true;
  const rows = await db.select({ key: prefix.key }).from(prefix)
    .where(and(eq(prefix.organizationId, organizationId), eq(prefix.key, key))).limit(1);
  return rows.length > 0;
}

export class DrizzleIssuePrefixRepository implements IssuePrefixRepository {
  constructor(private readonly tx: DbTransaction) {}

  async claim(organizationId: string, key: string, databaseId: string): Promise<boolean> {
    if (!await lockPrefixWorkspace(this.tx, organizationId)) return false;
    if (await boardHasKey(this.tx, organizationId, key)) return false;
    const rows = await this.tx.insert(prefix).values({ organizationId, key, databaseId })
      .onConflictDoUpdate({
        target: [prefix.organizationId, prefix.key],
        set: { databaseId },
        setWhere: isNull(prefix.databaseId),
      }).returning({ key: prefix.key });
    return rows.length > 0;
  }

  async retire(organizationId: string, databaseId: string): Promise<boolean> {
    // Match the original owner so a repeated cleanup cannot retire its successor.
    const rows = await this.tx.update(prefix).set({ databaseId: null })
      .where(and(eq(prefix.organizationId, organizationId), eq(prefix.databaseId, databaseId)))
      .returning({ key: prefix.key });
    return rows.length > 0;
  }
}
