import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { agent, group, root, shareToken, userApiToken } from "../app-schema";
import { invitation, member, organization, user } from "../auth-schema";
import type { DbExecutor } from "../executor";
import { deleteOrganizationOrdered, runOrderedMembershipDeletion } from "./membership-deletion.repository";
import type { OrganizationBillingEvidenceReader } from "./organization-billing-evidence.repository";
import type { AccountOrganizationCallerToken, AccountOrganizationRecord, LockedAccountMembership } from "../../services/account-organization-ports";
import type {
  OrganizationDeletionPrecheckPort, OrganizationDeletionTransactionPort, OrganizationDeletionUnitOfWork,
  OrganizationSettingsChange, OrganizationSettingsTransactionPort, OrganizationSettingsUnitOfWork,
} from "../../services/organization-mutation-ports";
import { DrizzleApiTokenRateBudgetTransactionRepository } from "./api-token-rate-budget.repository";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

/** The explicit organization projection: never the Stripe columns. */
const ORGANIZATION_FIELDS = {
  id: organization.id, name: organization.name, slug: organization.slug,
  logo: organization.logo, createdAt: organization.createdAt, metadata: organization.metadata,
};

/** The organization slug's unique index refused the write, possibly wrapped
 *  by the ORM. Any other failure propagates and rolls everything back. */
function isSlugConflict(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const { code, constraint } = current as { code?: unknown; constraint?: unknown };
    if (code === "23505") return constraint === "organization_slug_unique";
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

enum Phase { Start, Owner, Organization, Member }

/** The F/2 update transaction's statements, refusing any call out of the
 *  documented canonical order (docs/design/api-token-organization-mutations.md §3). */
class DrizzleOrganizationSettingsTransactionRepository implements OrganizationSettingsTransactionPort {
  #phase = Phase.Start;
  #owner: string | null = null;
  #organization: string | null = null;
  constructor(private readonly tx: Transaction) {}

  async lockLiveOwner(userId: string) {
    this.advance(Phase.Start, Phase.Owner);
    const [row] = await this.tx.select({ id: user.id, banned: user.banned, banExpires: user.banExpires })
      .from(user).where(eq(user.id, userId)).for("update");
    if (row) this.#owner = userId;
    return row ?? null;
  }

  async lockOrganization(organizationId: string): Promise<AccountOrganizationRecord | null> {
    this.advance(Phase.Owner, Phase.Organization);
    const [row] = await this.tx.select(ORGANIZATION_FIELDS).from(organization).where(eq(organization.id, organizationId)).for("update");
    if (row) this.#organization = organizationId;
    return row ?? null;
  }

  async lockBoundMember(binding: { memberId: string; userId: string; organizationId: string }): Promise<LockedAccountMembership | null> {
    this.advance(Phase.Organization, Phase.Member);
    this.requireOwner(binding.userId);
    if (this.#organization !== binding.organizationId) throw new Error("Organization mutation lock order violation");
    const [row] = await this.tx.select({ id: member.id, organizationId: member.organizationId, userId: member.userId, role: member.role })
      .from(member).where(and(eq(member.id, binding.memberId), eq(member.userId, binding.userId), eq(member.organizationId, binding.organizationId)))
      .for("share");
    return row ?? null;
  }

  async readCallerToken(tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null> {
    this.requireOwner(userId);
    const [row] = await this.tx.select({
      id: userApiToken.id, userId: userApiToken.userId, organizationId: userApiToken.organizationId, memberId: userApiToken.memberId,
      revokedAt: userApiToken.revokedAt, expiresAt: userApiToken.expiresAt,
    }).from(userApiToken).where(and(eq(userApiToken.id, tokenId), eq(userApiToken.userId, userId))).limit(1);
    return row ?? null;
  }

  async updateOrganization(organizationId: string, change: OrganizationSettingsChange): Promise<AccountOrganizationRecord | "slug-taken"> {
    if (this.#phase !== Phase.Member || this.#organization !== organizationId) throw new Error("Organization mutation lock order violation");
    const values = { ...(change.name !== undefined ? { name: change.name } : {}), ...(change.slug !== undefined ? { slug: change.slug } : {}) };
    try {
      // A savepoint, so a slug conflict leaves the outer transaction (and its
      // budget charge) intact.
      return await this.tx.transaction(async savepoint => {
        const [row] = await savepoint.update(organization).set(values).where(eq(organization.id, organizationId)).returning(ORGANIZATION_FIELDS);
        if (!row) throw new Error("Organization was not updated");
        return row;
      });
    } catch (error) {
      if (isSlugConflict(error)) return "slug-taken";
      throw error;
    }
  }

  private advance(from: Phase, to: Phase) {
    if (this.#phase !== from) throw new Error("Organization mutation lock order violation");
    this.#phase = to;
  }

  private requireOwner(userId: string) {
    if (this.#owner === null || this.#owner !== userId) throw new Error("Organization mutation lock order violation");
  }
}

/** One primary READ COMMITTED transaction per update on the root executor; the
 *  budget charge runs on the same transaction (J/4 decision 22). */
export class DrizzleOrganizationSettingsUnitOfWork implements OrganizationSettingsUnitOfWork {
  constructor(private readonly db: AppDb) {}

  run<T>(work: (repos: Parameters<Parameters<OrganizationSettingsUnitOfWork["run"]>[0]>[0]) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work({
      organizations: new DrizzleOrganizationSettingsTransactionRepository(tx),
      budget: new DrizzleApiTokenRateBudgetTransactionRepository(tx),
    }), { isolationLevel: "read committed", accessMode: "read write" });
  }
}

/** Rows that reference the organization with NO ACTION: a root, agent, group
 *  or share link left behind would fail the organization DELETE. Inserts of
 *  each need KEY SHARE on the organization, so under the deletion's
 *  organization FOR UPDATE the answer is stable until commit. */
async function countBlockingDependents(db: DbExecutor, organizationId: string): Promise<number> {
  let total = 0;
  for (const table of [root, agent, group, shareToken]) {
    const [row] = await db.select({ n: count() }).from(table).where(eq(table.organizationId, organizationId));
    total += Number(row?.n ?? 0);
  }
  return total;
}

/** F/2b pre-gate snapshot (§7.2): plain reads, no lock, no write. */
export class DrizzleOrganizationDeletionPrecheckRepository implements OrganizationDeletionPrecheckPort {
  constructor(private readonly db: DbExecutor, private readonly evidence: OrganizationBillingEvidenceReader) {}
  countBlockingDependents(organizationId: string): Promise<number> { return countBlockingDependents(this.db, organizationId); }
  billingEvidence(organizationId: string) { return this.evidence(this.db, organizationId); }
}

/** F/2b deletion (§7.3) on MED-597's ordered path: owners (sorted) →
 *  organization FOR UPDATE → members (sorted) → session parents, then the
 *  service's verification on the locked rows, then the organization DELETE.
 *  One short READ COMMITTED transaction per attempt on the ROOT executor. */
export class DrizzleOrganizationDeletionUnitOfWork implements OrganizationDeletionUnitOfWork {
  constructor(private readonly db: AppDb, private readonly evidence: OrganizationBillingEvidenceReader) {}

  async deleteOrganization(organizationId: string, decide: (port: OrganizationDeletionTransactionPort) => Promise<void>): Promise<boolean> {
    const deleted = await runOrderedMembershipDeletion(this.db, tx => deleteOrganizationOrdered(tx, organizationId, async memberIds => {
      const members = memberIds.length ? await tx.select({ id: member.id, organizationId: member.organizationId, userId: member.userId, role: member.role })
        .from(member).where(and(eq(member.organizationId, organizationId), inArray(member.id, [...memberIds]))).orderBy(asc(member.id)) : [];
      const owners = new Set(members.map(row => row.userId));
      await decide(Object.freeze({
        lockedMembers: () => members.map(row => ({ ...row })),
        readOwner: async (userId: string) => {
          // Only a member's user row, which this transaction already holds.
          if (!owners.has(userId)) return null;
          const [row] = await tx.select({ id: user.id, banned: user.banned, banExpires: user.banExpires }).from(user).where(eq(user.id, userId));
          return row ?? null;
        },
        readCallerToken: async (tokenId: string, userId: string) => {
          if (!owners.has(userId)) return null;
          const [row] = await tx.select({ id: userApiToken.id, userId: userApiToken.userId, organizationId: userApiToken.organizationId,
            memberId: userApiToken.memberId, revokedAt: userApiToken.revokedAt, expiresAt: userApiToken.expiresAt })
            .from(userApiToken).where(and(eq(userApiToken.id, tokenId), eq(userApiToken.userId, userId))).limit(1);
          return row ?? null;
        },
        invitationIds: async () => (await tx.select({ id: invitation.id }).from(invitation)
          .where(eq(invitation.organizationId, organizationId)).orderBy(asc(invitation.id))).map(row => row.id),
        countBlockingDependents: () => countBlockingDependents(tx, organizationId),
        billingEvidence: () => this.evidence(tx, organizationId),
      }));
    }));
    return deleted === 1;
  }
}
