import { teamContext } from "../agent-context-schema";
import { groupAcl, groupMember, root } from "../app-schema";
import { findRootById } from "./root.repository";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AgentContextPort, ContextBinding } from "../../services/agent-context.service";
import type { ContextCatalog, PersonalList } from "../../services/context-storage";
import { agentContext as legacy, contextRecord, contextStorage } from "../agent-context-schema";
import { member, organization, user } from "../auth-schema";
import type { DbExecutor } from "../executor";

function owned(table: typeof legacy | typeof contextRecord, owner: ContextBinding) {
  return and(eq(table.memberId, owner.memberId), eq(table.organizationId, owner.organizationId), eq(table.userId, owner.userId));
}

export class DrizzleAgentContextRepository implements AgentContextPort {
  constructor(private readonly db: DbExecutor) {}

  run<T>(owner: ContextBinding, write: boolean, work: (catalog: ContextCatalog | null) => Promise<T>): Promise<T> {
    const { organizationId } = owner;
    return this.db.transaction(async tx => {
      // Cover the gap before any storage row exists, including across servers.
      const lock = write ? sql`pg_advisory_xact_lock` : sql`pg_advisory_xact_lock_shared`;
      await tx.execute(sql`select ${lock}(hashtextextended(${"context:" + organizationId}, 0))`);
      // Exclude policy changes while token issuance holds its organization reservation.
      const [org] = await tx.select({ metadata: organization.metadata }).from(organization)
        .where(eq(organization.id, organizationId)).for(write ? "no key update" : "share");
      const [actor] = await tx.select({ role: member.role }).from(member).where(and(
        eq(member.id, owner.memberId), eq(member.organizationId, organizationId), eq(member.userId, owner.userId),
      )).for("share");
      if (!actor || !org) return work(null);
      const workspace = eq(contextStorage.organizationId, organizationId);
      const [storage] = await tx.select().from(contextStorage).where(workspace);
      const teamWhere = eq(teamContext.organizationId, organizationId);
      // Navigation and personal reads never load the wrapped team key.
      const [team] = await tx.select({ rootId: teamContext.rootId, databaseId: teamContext.databaseId,
        mode: teamContext.mode, policyRevision: teamContext.policyRevision }).from(teamContext).where(teamWhere);
      return work({
        metadata: org.metadata, team: team ?? null,
        async loadRoot(id) {
          await tx.select({ id: root.id }).from(root).where(and(eq(root.id, id), eq(root.organizationId, organizationId))).for("share");
          return findRootById(tx, id, organizationId);
        },
        async hasGrant(id) {
          const rows = await tx.select({ id: groupAcl.rootId }).from(groupAcl)
            .innerJoin(groupMember, eq(groupMember.groupId, groupAcl.groupId))
            .where(and(eq(groupMember.userId, owner.userId), eq(groupAcl.rootId, id))).limit(1).for("share");
          return rows.length > 0;
        },
        async teamKey() {
          const [row] = await tx.select({ recordId: teamContext.recordId, recordKey: teamContext.recordKey })
            .from(teamContext).where(teamWhere);
          if (!row || (row.recordId && !row.recordKey)) throw new Error("Missing team binding");
          return row.recordId && row.recordKey ? { recordId: row.recordId, recordKey: row.recordKey } : null;
        },
        async attachTeam(rootId) {
          const [row] = await tx.insert(teamContext).values({ organizationId, rootId }).returning({ id: teamContext.databaseId });
          return row!.id;
        },
        async detachTeam() { await tx.delete(teamContext).where(teamWhere); },
        async saveTeam(key) {
          await tx.update(teamContext).set(key ?? { recordId: null, recordKey: null }).where(teamWhere);
        },
        async changePolicy(mode) {
          const policyRevision = crypto.randomUUID();
          await tx.update(teamContext).set({ mode, policyRevision }).where(teamWhere);
          return policyRevision;
        },
        async editors(ids) {
          if (!ids.length) return new Map();
          const rows = await tx.select({ id: member.id, name: user.name }).from(member)
            .innerJoin(user, eq(user.id, member.userId))
            .where(and(eq(member.organizationId, organizationId), inArray(member.id, ids)));
          return new Map(rows.map(r => [r.id, r.name]));
        },
        role: actor.role, storage: storage ?? null,
        async attach(rootId) {
          const [row] = await tx.insert(contextStorage).values({ organizationId, rootId }).returning();
          return row!.databaseId;
        },
        async detach() {
          await tx.delete(contextStorage).where(workspace);
        },
        async legacy() {
          const lists = new Map<string, PersonalList>();
          const rows = await tx.select().from(legacy).where(write ? eq(legacy.organizationId, organizationId) : owned(legacy, owner))
            .orderBy(legacy.createdAt, legacy.id).for("share");
          for (const { memberId, userId, createdAt: _, organizationId, ...item } of rows) {
            const list = lists.get(memberId) ?? { owner: { memberId, userId, organizationId }, items: [] };
            list.items.push(item);
            lists.set(memberId, list);
          }
          return [...lists.values()];
        },
        async retireLegacy() {
          await tx.delete(legacy).where(eq(legacy.organizationId, organizationId));
        },
        async current() {
          const [key] = await tx.select({ recordId: contextRecord.recordId, recordKey: contextRecord.recordKey })
            .from(contextRecord).where(owned(contextRecord, owner));
          return key ?? null;
        },
        async recordIds() {
          const records = await tx.select({ id: contextRecord.recordId }).from(contextRecord)
            .where(eq(contextRecord.organizationId, organizationId));
          return records.map(r => r.id);
        },
        async save(binding, key) {
          if (!key) {
            await tx.delete(contextRecord).where(owned(contextRecord, binding));
            return;
          }
          await tx.insert(contextRecord).values({ ...binding, ...key })
            .onConflictDoUpdate({ target: contextRecord.memberId, set: key });
        },
      });
    });
  }
}
