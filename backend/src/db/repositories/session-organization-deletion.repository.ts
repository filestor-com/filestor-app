import { and, count, eq, inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '../schema';
import { member, organization, session, user } from '../auth-schema';
import { root, agent, group, shareToken } from '../app-schema';
import type { SessionOrganizationDeletionIdentity, SessionOrganizationDeletionPort, SessionOrganizationDeletionUnitOfWork } from '../../services/session-organization-deletion.service';
import type { OrganizationBillingEvidenceReader } from './organization-billing-evidence.repository';
import { deleteOrganizationOrdered, runOrderedMembershipDeletion } from './membership-deletion.repository';

export class DrizzleSessionOrganizationDeletionUnitOfWork implements SessionOrganizationDeletionUnitOfWork {
  constructor(private readonly db: NodePgDatabase<typeof schema>, private readonly evidence: OrganizationBillingEvidenceReader) {}
  async delete(identity: SessionOrganizationDeletionIdentity, decide: (port: SessionOrganizationDeletionPort) => Promise<void>): Promise<void> {
    await runOrderedMembershipDeletion(this.db, async tx => {
      const deleted = await deleteOrganizationOrdered(tx, identity.organizationId, async ids => {
        const members = ids.length ? await tx.select({ id: member.id, userId: member.userId, organizationId: member.organizationId, role: member.role })
          .from(member).where(inArray(member.id, [...ids])) : [];
        const actorLocked = members.some(row => row.userId === identity.userId);
        const [owner] = actorLocked ? await tx.select({ id: user.id, banned: user.banned, banExpires: user.banExpires }).from(user).where(eq(user.id, identity.userId)) : [];
        // The actor owner is already held, serializing every same-user ordered
        // writer. Lock the live calling session before reading or changing it.
        const [currentSession] = actorLocked ? await tx.select({ id: session.id, userId: session.userId, expiresAt: session.expiresAt,
          impersonatedBy: session.impersonatedBy }).from(session).where(and(eq(session.id, identity.sessionId), eq(session.userId, identity.userId))).for('update') : [];
        const [org] = await tx.select({ id: organization.id, name: organization.name, slug: organization.slug, logo: organization.logo,
          metadata: organization.metadata, createdAt: organization.createdAt }).from(organization).where(eq(organization.id, identity.organizationId));
        await decide({ members, organization: org ?? null, owner: owner ?? null, session: currentSession ?? null,
          billingEvidence: () => this.evidence(tx, identity.organizationId),
          countBlockingDependents: async () => {
            let total = 0;
            for (const table of [root, agent, group, shareToken]) {
              const [row] = await tx.select({ n: count() }).from(table).where(eq(table.organizationId, identity.organizationId));
              total += Number(row?.n ?? 0);
            }
            return total;
          },
        });
        await tx.update(session).set({ activeOrganizationId: null, updatedAt: new Date() }).where(and(eq(session.id, identity.sessionId), eq(session.userId, identity.userId), eq(session.activeOrganizationId, identity.organizationId)));
      });
      if (deleted !== 1) throw new Error('Organization deletion unavailable');
    });
  }
}
