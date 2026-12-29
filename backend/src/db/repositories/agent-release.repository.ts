import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { agentRelease as agentReleaseTable } from "../app-schema";
import { user } from "../auth-schema";
import type { DbExecutor } from "../executor";
import { DrizzleUnitOfWork } from "../unit-of-work";
import type {
  AgentReleaseRecord,
  AgentReleaseRepositoryPort,
  AgentReleaseTargetPreState,
  AgentReleaseTransactionPort,
  AgentReleaseTuplePreState,
  AgentReleaseUnitOfWork,
  PlatformOwnerFacts,
} from "../../services/agent-ports";

/** Drizzle implementation of the AgentReleaseRepositoryPort — sole
 *  accessor for the `agent_release` table. */
export class DrizzleAgentReleaseRepository implements AgentReleaseRepositoryPort {
  constructor(private db: DbExecutor) {}

  async insert(row: AgentReleaseRecord): Promise<void> {
    await this.db.insert(agentReleaseTable).values(row);
  }

  async listByChannelOsArch(channel: string, os: string, arch: string): Promise<AgentReleaseRecord[]> {
    return this.db
      .select()
      .from(agentReleaseTable)
      .where(
        and(
          eq(agentReleaseTable.channel, channel),
          eq(agentReleaseTable.os, os),
          eq(agentReleaseTable.arch, arch),
        ),
      );
  }

  async listAll(): Promise<AgentReleaseRecord[]> {
    return this.db.select().from(agentReleaseTable).orderBy(desc(agentReleaseTable.publishedAt));
  }

  async deleteById(id: string): Promise<void> {
    await this.db.delete(agentReleaseTable).where(eq(agentReleaseTable.id, id));
  }
}

// --- K/1b reviewed pre-state reads (docs/design/api-token-platform-authority.md §6.2–§6.3)
// Raw rows only, in a stable order. The J/4 impact read port (find-or-create
// and redemption) and the handler's write transaction both call these two
// functions, and utils/agent-release-prestate.ts maps the rows to keys, so the
// three sides cannot drift.

/** The effective tuple's releases and every row whose stored hash, lowercased,
 *  equals the (already lowercased) input hash. */
export async function readReleaseTuplePreState(db: DbExecutor,
  query: { channel: string; os: string; arch: string; sha256: string }): Promise<AgentReleaseTuplePreState> {
  const tuple = await db.select({ id: agentReleaseTable.id, version: agentReleaseTable.version }).from(agentReleaseTable)
    .where(and(eq(agentReleaseTable.channel, query.channel), eq(agentReleaseTable.os, query.os), eq(agentReleaseTable.arch, query.arch)))
    .orderBy(asc(agentReleaseTable.id));
  const sameHash = await db.select({ id: agentReleaseTable.id, version: agentReleaseTable.version, channel: agentReleaseTable.channel,
    os: agentReleaseTable.os, arch: agentReleaseTable.arch }).from(agentReleaseTable)
    .where(sql`lower(${agentReleaseTable.sha256}) = ${query.sha256}`).orderBy(asc(agentReleaseTable.id));
  return { tuple, sameHash };
}

/** The row with exactly this ID (or none) and every row of its tuple. */
export async function readReleaseTargetPreState(db: DbExecutor, id: string): Promise<AgentReleaseTargetPreState> {
  const [target] = await db.select({ id: agentReleaseTable.id, version: agentReleaseTable.version, channel: agentReleaseTable.channel,
    os: agentReleaseTable.os, arch: agentReleaseTable.arch, url: agentReleaseTable.url, sha256: agentReleaseTable.sha256,
    mandatory: agentReleaseTable.mandatory }).from(agentReleaseTable).where(eq(agentReleaseTable.id, id));
  if (!target) return { target: null, tuple: [] };
  const tuple = await db.select({ id: agentReleaseTable.id, version: agentReleaseTable.version }).from(agentReleaseTable)
    .where(and(eq(agentReleaseTable.channel, target.channel), eq(agentReleaseTable.os, target.os), eq(agentReleaseTable.arch, target.arch)))
    .orderBy(asc(agentReleaseTable.id));
  return { target, tuple };
}

/** The stored platform role and ban of a user, `FOR SHARE` (K/1 decision 11):
 *  a concurrent demotion or ban waits until this transaction commits. */
export async function lockPlatformOwnerForShare(db: DbExecutor, userId: string): Promise<PlatformOwnerFacts | null> {
  const [row] = await db.select({ id: user.id, appRole: user.appRole, banned: user.banned, banExpires: user.banExpires })
    .from(user).where(eq(user.id, userId)).for("share");
  return row ?? null;
}

/** K/1b handler-time write transaction of a bound token publish or delete.
 *  Mechanical locks and statements; every decision stays in the service. */
export class DrizzleAgentReleaseTransactionRepository implements AgentReleaseTransactionPort {
  constructor(private readonly db: DbExecutor) {}
  lockOwnerForShare(userId: string): Promise<PlatformOwnerFacts | null> { return lockPlatformOwnerForShare(this.db, userId); }
  async lockCatalog(): Promise<void> {
    await this.db.execute(sql`LOCK TABLE ${agentReleaseTable} IN SHARE ROW EXCLUSIVE MODE`);
  }
  readTuplePreState(query: { channel: string; os: string; arch: string; sha256: string }): Promise<AgentReleaseTuplePreState> {
    return readReleaseTuplePreState(this.db, query);
  }
  readTargetPreState(id: string): Promise<AgentReleaseTargetPreState> { return readReleaseTargetPreState(this.db, id); }
  async insert(row: AgentReleaseRecord): Promise<void> { await this.db.insert(agentReleaseTable).values(row); }
  deleteReturning(id: string): Promise<AgentReleaseRecord[]> {
    return this.db.delete(agentReleaseTable).where(eq(agentReleaseTable.id, id)).returning();
  }
}

export function createAgentReleaseUnitOfWork(db: NodePgDatabase<typeof schema>): AgentReleaseUnitOfWork {
  return new DrizzleUnitOfWork(db, (tx) => ({ releases: new DrizzleAgentReleaseTransactionRepository(tx) }));
}
