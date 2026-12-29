import { and, asc, eq, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { userApiToken } from "../app-schema";
import { member, organization, user } from "../auth-schema";
import type {
  AccountMembershipLeaveTransactionPort, AccountMembershipLeaveUnitOfWork, AccountOrganizationCallerToken, LockedAccountMembership,
} from "../../services/account-organization-ports";
import { DrizzleApiTokenRateBudgetTransactionRepository } from "./api-token-rate-budget.repository";
import { lockChildSessionParents } from "./membership-deletion.repository";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

const MEMBER_FIELDS = { id: member.id, organizationId: member.organizationId, userId: member.userId, role: member.role };
/** Better Auth's creator-role test (`role.split(",").includes("owner")`) as one
 *  anchored pattern over the comma-separated role list. */
const HAS_OWNER_ROLE = sql`${member.role} ~ '(^|,)owner(,|$)'`;

enum Phase { Start, Owner, Organization, Members, Sessions, Deleted }

/** F/2a leave statements (docs/design/api-token-organization-mutations.md §5),
 *  refusing any call out of the canonical owner → organization → member →
 *  session order that MED-597 established for every membership deletion. */
class DrizzleAccountMembershipLeaveTransactionRepository implements AccountMembershipLeaveTransactionPort {
  #phase = Phase.Start;
  #owner: string | null = null;
  #organization: string | null = null;
  #actorMember: string | null = null;
  constructor(private readonly tx: Transaction) {}

  async lockLiveOwner(userId: string) {
    this.advance(Phase.Start, Phase.Owner);
    const [row] = await this.tx.select({ id: user.id, banned: user.banned, banExpires: user.banExpires })
      .from(user).where(eq(user.id, userId)).for("update");
    if (row) this.#owner = userId;
    return row ?? null;
  }

  async readBoundMembership(binding: { memberId: string; userId: string; organizationId: string }): Promise<LockedAccountMembership | null> {
    this.requireOwner(binding.userId);
    const [row] = await this.tx.select(MEMBER_FIELDS).from(member)
      .where(and(eq(member.id, binding.memberId), eq(member.userId, binding.userId), eq(member.organizationId, binding.organizationId))).limit(1);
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

  async readOwnMemberships(organizationId: string, userId: string): Promise<LockedAccountMembership[]> {
    this.requireOwner(userId);
    if (this.#phase !== Phase.Owner) throw new Error("Membership leave lock order violation");
    return this.tx.select(MEMBER_FIELDS).from(member).where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));
  }

  /** FOR SHARE, never FOR UPDATE: a late joiner's owner-holding writer may
   *  hold its member row and next need KEY SHARE here (MED-597 step 2). */
  async lockOrganization(organizationId: string): Promise<boolean> {
    this.advance(Phase.Owner, Phase.Organization);
    const [row] = await this.tx.select({ id: organization.id }).from(organization).where(eq(organization.id, organizationId)).for("share");
    if (row) this.#organization = organizationId;
    return !!row;
  }

  async lockLeaveCandidates(organizationId: string, userId: string): Promise<LockedAccountMembership[]> {
    this.advance(Phase.Organization, Phase.Members);
    this.requireOwner(userId);
    if (this.#organization !== organizationId) throw new Error("Membership leave lock order violation");
    const rows = await this.tx.select(MEMBER_FIELDS).from(member)
      .where(and(eq(member.organizationId, organizationId), or(eq(member.userId, userId), HAS_OWNER_ROLE)))
      .orderBy(asc(member.id)).for("update");
    const actor = rows.filter(row => row.userId === userId);
    this.#actorMember = actor.length === 1 ? actor[0]!.id : null;
    return rows;
  }

  async lockChildSessionParents(memberId: string): Promise<void> {
    this.advance(Phase.Members, Phase.Sessions);
    this.requireActorMember(memberId);
    await lockChildSessionParents(this.tx, [memberId]);
  }

  async deleteMember(memberId: string): Promise<number> {
    this.advance(Phase.Sessions, Phase.Deleted);
    this.requireActorMember(memberId);
    return (await this.tx.delete(member).where(and(eq(member.id, memberId), eq(member.userId, this.#owner!),
      eq(member.organizationId, this.#organization!))).returning({ id: member.id })).length;
  }

  private advance(from: Phase, to: Phase) {
    if (this.#phase !== from) throw new Error("Membership leave lock order violation");
    this.#phase = to;
  }

  private requireOwner(userId: string) {
    if (this.#owner === null || this.#owner !== userId) throw new Error("Membership leave lock order violation");
  }

  /** Only the actor's own locked row can lose its session parents' lock or be deleted. */
  private requireActorMember(memberId: string) {
    if (this.#actorMember === null || this.#actorMember !== memberId) throw new Error("Membership leave lock order violation");
  }
}

/** One primary READ COMMITTED transaction per leave on the ROOT executor, so
 *  the owner row is its first lock (MED-597 "First lock in the transaction").
 *  The budget charge runs on the same transaction. */
export class DrizzleAccountMembershipLeaveUnitOfWork implements AccountMembershipLeaveUnitOfWork {
  constructor(private readonly db: AppDb) {}

  run<T>(work: (repos: Parameters<Parameters<AccountMembershipLeaveUnitOfWork["run"]>[0]>[0]) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work({
      memberships: new DrizzleAccountMembershipLeaveTransactionRepository(tx),
      budget: new DrizzleApiTokenRateBudgetTransactionRepository(tx),
    }), { isolationLevel: "read committed", accessMode: "read write" });
  }
}
