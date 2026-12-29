import { and, eq, isNull } from "drizzle-orm";
import { agent as agentTable } from "../app-schema";
import type { DbExecutor } from "../executor";
import type { AgentLookup } from "../../services/root-ports";
import type {
  AgentHello,
  AgentRecord,
  AgentRepositoryPort,
} from "../../services/agent-ports";

/** Drizzle implementation of AgentLookup (roots slice) +
 *  AgentRepositoryPort (agents slice). Sole accessor for `agent`
 *  columns — lifecycle, enrollment, update policy, and tunnel
 *  credentials (M3) all route through here. */
export class DrizzleAgentRepository implements AgentLookup, AgentRepositoryPort {
  constructor(private db: DbExecutor) {}

  async findEnrollableAgent(
    agentId: string,
    organizationId: string,
  ): Promise<{ revokedAt: Date | null; agentSecretHash: string | null } | null> {
    const row = await this.db
      .select({ revokedAt: agentTable.revokedAt, agentSecretHash: agentTable.agentSecretHash })
      .from(agentTable)
      .where(and(eq(agentTable.id, agentId), eq(agentTable.organizationId, organizationId)))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async insert(row: {
    id: string;
    organizationId: string;
    name: string;
    enrollSecretHash: string | null;
    agentSecretHash: string | null;
    lastSeenAt: Date | null;
    createdAt: Date;
    revokedAt: Date | null;
  }): Promise<void> {
    await this.db.insert(agentTable).values(row);
  }

  async findById(id: string, organizationId?: string): Promise<AgentRecord | null> {
    const row = await this.db
      .select()
      .from(agentTable)
      .where(organizationId
        ? and(eq(agentTable.id, id), eq(agentTable.organizationId, organizationId))
        : eq(agentTable.id, id))
      .limit(1)
      .then((r) => r[0]);
    return row ?? null;
  }

  async findActiveById(id: string, organizationId?: string): Promise<AgentRecord | null> {
    const row = await this.db
      .select()
      .from(agentTable)
      .where(and(
        eq(agentTable.id, id),
        isNull(agentTable.revokedAt),
        ...(organizationId ? [eq(agentTable.organizationId, organizationId)] : []),
      ))
      .limit(1)
      .then((r) => r[0]);
    return row ?? null;
  }

  async listByOrganization(organizationId: string): Promise<AgentRecord[]> {
    return this.db.select().from(agentTable).where(eq(agentTable.organizationId, organizationId));
  }

  async recordHello(agentId: string, info: AgentHello): Promise<void> {
    await this.db
      .update(agentTable)
      .set({
        currentVersion: info.version,
        currentOs: info.os,
        currentArch: info.arch,
        reportedUpdateChannel: info.updateChannel,
        reportedAutoUpdate: info.autoUpdate,
        lastSeenAt: new Date(),
      })
      .where(eq(agentTable.id, agentId));
  }

  async markUpdateCheck(agentId: string): Promise<void> {
    await this.db.update(agentTable).set({ lastUpdateCheckAt: new Date() }).where(eq(agentTable.id, agentId));
  }

  async markUpdateApplied(agentId: string): Promise<void> {
    await this.db
      .update(agentTable)
      .set({ lastUpdateAppliedAt: new Date() })
      .where(eq(agentTable.id, agentId));
  }

  async deleteById(id: string, organizationId: string): Promise<void> {
    await this.db
      .delete(agentTable)
      .where(and(eq(agentTable.id, id), eq(agentTable.organizationId, organizationId)));
  }

  async consumeEnrollment(
    agentId: string,
    expectedEnrollHash: string,
    agentSecretHash: string,
  ): Promise<boolean> {
    const updated = await this.db
      .update(agentTable)
      .set({ enrollSecretHash: null, agentSecretHash })
      .where(
        and(
          eq(agentTable.id, agentId),
          // Compare-and-swap on the enrollment hash so only one of N
          // racing enrollments mutates the row. The hashes are the
          // canonical "is this token still consumable" state.
          eq(agentTable.enrollSecretHash, expectedEnrollHash),
          isNull(agentTable.agentSecretHash),
        ),
      )
      .returning({ id: agentTable.id });
    return updated.length === 1;
  }

  async touchLastSeen(agentId: string): Promise<void> {
    await this.db.update(agentTable).set({ lastSeenAt: new Date() }).where(eq(agentTable.id, agentId));
  }

  async setTunnelCredentials(
    agentId: string,
    organizationId: string,
    tunnelHostname: string,
    tunnelKey: string,
  ): Promise<boolean> {
    const result = await this.db
      .update(agentTable)
      .set({ tunnelHostname, tunnelKey })
      .where(and(eq(agentTable.id, agentId), eq(agentTable.organizationId, organizationId)))
      .returning({ id: agentTable.id });
    return result.length > 0;
  }

  async clearTunnelCredentials(agentId: string, organizationId: string): Promise<boolean> {
    const result = await this.db
      .update(agentTable)
      .set({ tunnelHostname: null, tunnelKey: null })
      .where(and(eq(agentTable.id, agentId), eq(agentTable.organizationId, organizationId)))
      .returning({ id: agentTable.id });
    return result.length > 0;
  }
}
