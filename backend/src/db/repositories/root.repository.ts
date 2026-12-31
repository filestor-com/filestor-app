import { and, eq, inArray, sql } from "drizzle-orm";
import { root as rootTable } from "../app-schema";
import type { DbExecutor } from "../executor";
import type { Root, RootProvider, RootReadMode } from "../../types";
import type { RootInsert, RootOccupancy, RootRepository } from "../../services/root-ports";

export async function findRootById(db: DbExecutor, id: string, organizationId?: string): Promise<Root | null> {
  const row = await db
    .select()
    .from(rootTable)
    .where(
      organizationId
        ? and(eq(rootTable.id, id), eq(rootTable.organizationId, organizationId))
        : eq(rootTable.id, id),
    )
    .limit(1)
    .then((rows) => rows[0]);
  return row ? toDomain(row) : null;
}

/** Drizzle implementation of the RootRepository port. The executor is
 *  injected at construction (pooled db or a UnitOfWork transaction) —
 *  repositories never reach for getDb() themselves once composed. */
export class DrizzleRootRepository implements RootRepository {
  constructor(private db: DbExecutor) {}

  findById(id: string, organizationId?: string) {
    return findRootById(this.db, id, organizationId);
  }

  async listByOrganization(organizationId: string): Promise<Root[]> {
    const rows = await this.db
      .select()
      .from(rootTable)
      .where(eq(rootTable.organizationId, organizationId));
    return rows.map(toDomain);
  }

  async listObjectStorage(): Promise<Root[]> {
    const rows = await this.db
      .select()
      .from(rootTable)
      .where(inArray(rootTable.provider, ["r2", "s3"]));
    return rows.map(toDomain);
  }

  async insert(root: RootInsert): Promise<void> {
    await this.db.insert(rootTable).values(root);
  }

  async deleteById(id: string, organizationId: string): Promise<void> {
    await this.db
      .delete(rootTable)
      .where(and(eq(rootTable.id, id), eq(rootTable.organizationId, organizationId)));
  }

  async deleteIfUnused(id: string, organizationId: string): Promise<"deleted" | RootOccupancy> {
    const held = await this.occupancy(id, organizationId);
    if (held) return held;
    try {
      await this.deleteById(id, organizationId);
      return "deleted";
    } catch (error) {
      // ON DELETE RESTRICT catches a concurrent admission after preflight.
      const conflict = rootConflict(error);
      if (conflict) return conflict;
      throw error;
    }
  }

  async occupancy(id: string, organizationId: string): Promise<RootOccupancy | null> {
    const [row] = await this.db.select({
      boards: sql<boolean>`exists(select 1 from board where organization_id = ${organizationId} and root_id = ${id})`,
      context: sql<boolean>`exists(select 1 from agent_context_storage where organization_id = ${organizationId} and root_id = ${id}) or exists(select 1 from team_context where organization_id = ${organizationId} and root_id = ${id})`,
      issues: sql<boolean>`exists(select 1 from issue_database where organization_id = ${organizationId} and root_id = ${id})`,
    }).from(rootTable).where(and(eq(rootTable.id, id), eq(rootTable.organizationId, organizationId)));
    if (row?.boards) return "in_use_by_boards";
    if (row?.context) return "in_use_by_agent_context";
    return row?.issues ? "in_use_by_issue_databases" : null;
  }

  async deleteByAgent(agentId: string, organizationId: string): Promise<void> {
    await this.db
      .delete(rootTable)
      .where(and(eq(rootTable.agentId, agentId), eq(rootTable.organizationId, organizationId)));
  }

  async setReadMode(id: string, organizationId: string, mode: RootReadMode): Promise<void | "team_context"> {
    return this.db.transaction(async tx => {
      const target = and(eq(rootTable.id, id), eq(rootTable.organizationId, organizationId));
      await tx.select({ id: rootTable.id }).from(rootTable).where(target).for("update");
      if (mode === "restricted") {
        const held = await tx.execute(sql`select 1 from team_context where organization_id = ${organizationId} and root_id = ${id}`);
        if (held.rows.length) return "team_context" as const;
      }
      await tx.update(rootTable).set({ readMode: mode }).where(target);
    });
  }
}

type RootRow = typeof rootTable.$inferSelect;

function toDomain(row: RootRow): Root {
  return {
    ...row,
    provider: assertSupportedProvider(row.provider),
    readMode: assertReadMode(row.readMode),
    createdAt: row.createdAt.getTime(),
  };
}

/** Coerce a DB string into the supported RootProvider union. Migration
 *  0015 deletes any pre-existing rows with `provider = 'local'`, so the
 *  only way an unknown value gets here is a future column-extension
 *  drift — we throw rather than silently misinterpret. */
function assertSupportedProvider(value: string): RootProvider {
  if (value === "r2" || value === "s3" || value === "agent") return value;
  throw new Error(`Unknown root provider in DB: ${value}`);
}

/** Narrow the DB's text column to the RootReadMode union. The CHECK
 *  constraint added in migration 0017 keeps this honest, but we throw
 *  on unknown values rather than silently mistype. */
function assertReadMode(value: string): RootReadMode {
  if (value === "open" || value === "restricted") return value;
  throw new Error(`Unknown root read_mode in DB: ${value}`);
}

function rootConflict(error: unknown): RootOccupancy | null {
  let current = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: string; constraint?: string; cause?: unknown };
    if (candidate.code === "23503") {
      if (candidate.constraint === "agent_context_root_fkey" || candidate.constraint === "team_context_root_fkey") return "in_use_by_agent_context";
      if (candidate.constraint === "board_root_id_fkey") return "in_use_by_boards";
      if (candidate.constraint === "issue_database_root_fkey") return "in_use_by_issue_databases";
    }
    current = candidate.cause;
  }
  return null;
}
