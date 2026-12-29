import { and, asc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import type { DbExecutor } from "../executor";
import { userApiToken } from "../app-schema";
import { member, organization, user } from "../auth-schema";
import type {
  AccountOrganizationCallerToken, AccountOrganizationMembershipRecord, AccountOrganizationReadPort, AccountOrganizationRecord,
  AccountOrganizationTransactionPort, AccountOrganizationUnitOfWork, LockedAccountMembership,
} from "../../services/account-organization-ports";
import { DrizzleApiTokenRateBudgetTransactionRepository } from "./api-token-rate-budget.repository";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

/** The explicit organization projection: never the Stripe columns. */
const ORGANIZATION_FIELDS = {
  id: organization.id, name: organization.name, slug: organization.slug,
  logo: organization.logo, createdAt: organization.createdAt, metadata: organization.metadata,
};

/** F/3 primary reads (docs/design/api-token-account-organizations.md). */
export class DrizzleAccountOrganizationRepository implements AccountOrganizationReadPort {
  constructor(private readonly db: DbExecutor) {}

  async listForUser(userId: string): Promise<AccountOrganizationRecord[]> {
    return this.db.selectDistinct(ORGANIZATION_FIELDS).from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(eq(member.userId, userId))
      .orderBy(asc(organization.createdAt), asc(organization.id));
  }

  async isSlugOccupied(slug: string): Promise<boolean> {
    const [row] = await this.db.select({ id: organization.id }).from(organization).where(eq(organization.slug, slug)).limit(1);
    return !!row;
  }
}

/** The create transaction's statements, in the documented lock order. */
class DrizzleAccountOrganizationTransactionRepository implements AccountOrganizationTransactionPort {
  #owner: string | null = null;
  constructor(private readonly tx: Transaction) {}

  async lockLiveOwner(userId: string) {
    if (this.#owner !== null) throw new Error("Account organization lock order violation");
    const [row] = await this.tx.select({ id: user.id, banned: user.banned, banExpires: user.banExpires })
      .from(user).where(eq(user.id, userId)).for("update");
    if (row) this.#owner = userId;
    return row ?? null;
  }

  async lockMemberships(userId: string): Promise<LockedAccountMembership[]> {
    this.requireOwner(userId);
    return this.tx.select({ id: member.id, organizationId: member.organizationId, userId: member.userId, role: member.role })
      .from(member).where(eq(member.userId, userId)).orderBy(asc(member.id)).for("share");
  }

  async readCallerToken(tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null> {
    this.requireOwner(userId);
    const [row] = await this.tx.select({
      id: userApiToken.id, userId: userApiToken.userId, organizationId: userApiToken.organizationId, memberId: userApiToken.memberId,
      revokedAt: userApiToken.revokedAt, expiresAt: userApiToken.expiresAt,
    }).from(userApiToken).where(and(eq(userApiToken.id, tokenId), eq(userApiToken.userId, userId))).limit(1);
    return row ?? null;
  }

  async insertOrganizationIfSlugFree(row: { id: string; name: string; slug: string; createdAt: Date }): Promise<AccountOrganizationRecord | null> {
    if (this.#owner === null) throw new Error("Account organization lock order violation");
    const [created] = await this.tx.insert(organization)
      .values({ id: row.id, name: row.name, slug: row.slug, createdAt: row.createdAt, logo: null, metadata: null })
      .onConflictDoNothing({ target: organization.slug })
      .returning(ORGANIZATION_FIELDS);
    return created ?? null;
  }

  async insertOwnerMember(row: { id: string; organizationId: string; userId: string; createdAt: Date }): Promise<AccountOrganizationMembershipRecord> {
    this.requireOwner(row.userId);
    const [created] = await this.tx.insert(member)
      .values({ id: row.id, organizationId: row.organizationId, userId: row.userId, role: "owner", createdAt: row.createdAt })
      .returning({ id: member.id, role: member.role, createdAt: member.createdAt });
    if (!created || created.role !== "owner") throw new Error("Owner membership was not created");
    return { id: created.id, role: "owner", createdAt: created.createdAt };
  }

  private requireOwner(userId: string) {
    if (this.#owner !== userId) throw new Error("Account organization lock order violation");
  }
}

/** One primary READ COMMITTED transaction per create; the budget charge runs
 *  in a savepoint of the same transaction (J/4 decision 22). */
export class DrizzleAccountOrganizationUnitOfWork implements AccountOrganizationUnitOfWork {
  constructor(private readonly db: AppDb) {}

  run<T>(work: (repos: Parameters<Parameters<AccountOrganizationUnitOfWork["run"]>[0]>[0]) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work({
      organizations: new DrizzleAccountOrganizationTransactionRepository(tx),
      budget: new DrizzleApiTokenRateBudgetTransactionRepository(tx),
    }), { isolationLevel: "read committed", accessMode: "read write" });
  }
}
