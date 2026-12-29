import { and, asc, count, desc, eq, gt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { userApiToken } from "../app-schema";
import { invitation, member, organization, user } from "../auth-schema";
import type { DbExecutor } from "../executor";
import type { AccountOrganizationCallerToken, LockedAccountMembership } from "../../services/account-organization-ports";
import type {
  InvitationOrganizationFacts, InvitationOwnerRow, OrganizationInvitationCancelTransactionPort, OrganizationInvitationCancelUnitOfWork,
  OrganizationInvitationCreateTransactionPort, OrganizationInvitationCreateUnitOfWork, OrganizationInvitationPrecheckPort,
  OrganizationInvitationRecord,
} from "../../services/organization-invitation-ports";
import type { OrganizationInvitationQuery, OrganizationInvitationReadPort, OrganizationInvitationsPage } from "../../services/organization-read-ports";
import { DrizzleApiTokenRateBudgetTransactionRepository } from "./api-token-rate-budget.repository";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

/** The explicit invitation projection (no team or other column). */
export const INVITATION_FIELDS = {
  id: invitation.id, organizationId: invitation.organizationId, email: invitation.email, role: invitation.role,
  status: invitation.status, expiresAt: invitation.expiresAt, createdAt: invitation.createdAt, inviterId: invitation.inviterId,
};
const ORGANIZATION_FACTS = { id: organization.id, name: organization.name, metadata: organization.metadata };
const MEMBER_FIELDS = { id: member.id, organizationId: member.organizationId, userId: member.userId, role: member.role };
const OWNER_FIELDS = { id: user.id, name: user.name, email: user.email, banned: user.banned, banExpires: user.banExpires };

/** `countSeats` exactly (organization.repository.ts): members plus every
 *  `pending` invitation unexpired at `now` (FIX-14). */
async function countSeats(db: DbExecutor, organizationId: string, now: Date): Promise<number> {
  const [members] = await db.select({ c: count() }).from(member).where(eq(member.organizationId, organizationId));
  const [pending] = await db.select({ c: count() }).from(invitation)
    .where(and(eq(invitation.organizationId, organizationId), eq(invitation.status, "pending"), gt(invitation.expiresAt, now)));
  return Number(members?.c ?? 0) + Number(pending?.c ?? 0);
}

/** Better Auth's `findMemberByEmail`: the user whose stored email equals the
 *  lowercased address, with a member row in this organization. */
async function isMemberByEmail(db: DbExecutor, organizationId: string, email: string): Promise<boolean> {
  const rows = await db.select({ id: member.id }).from(member).innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, organizationId), eq(user.email, email))).limit(1);
  return rows.length > 0;
}

/** Better Auth's `findPendingInvitation`: `pending`, unexpired at `now`, this
 *  organization, the lowercased address (Better Auth stores it lowercased;
 *  `lower()` also covers any legacy mixed-case row). */
async function hasOpenInvitation(db: DbExecutor, organizationId: string, email: string, now: Date): Promise<boolean> {
  const rows = await db.select({ id: invitation.id }).from(invitation)
    .where(and(eq(invitation.organizationId, organizationId), eq(invitation.status, "pending"),
      eq(sql`lower(${invitation.email})`, email), gt(invitation.expiresAt, now))).limit(1);
  return rows.length > 0;
}

async function readCallerToken(db: DbExecutor, tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null> {
  const [row] = await db.select({
    id: userApiToken.id, userId: userApiToken.userId, organizationId: userApiToken.organizationId, memberId: userApiToken.memberId,
    revokedAt: userApiToken.revokedAt, expiresAt: userApiToken.expiresAt,
  }).from(userApiToken).where(and(eq(userApiToken.id, tokenId), eq(userApiToken.userId, userId))).limit(1);
  return row ?? null;
}

/** §4.2 pre-gate snapshot: plain reads on the root executor, no lock, no write. */
export class DrizzleOrganizationInvitationPrecheckRepository implements OrganizationInvitationPrecheckPort {
  constructor(private readonly db: DbExecutor) {}
  async readOrganization(organizationId: string): Promise<InvitationOrganizationFacts | null> {
    const [row] = await this.db.select(ORGANIZATION_FACTS).from(organization).where(eq(organization.id, organizationId)).limit(1);
    return row ?? null;
  }
  countSeats(organizationId: string, now: Date) { return countSeats(this.db, organizationId, now); }
  isMemberByEmail(organizationId: string, email: string) { return isMemberByEmail(this.db, organizationId, email); }
  hasOpenInvitation(organizationId: string, email: string, now: Date) { return hasOpenInvitation(this.db, organizationId, email, now); }
}

/** G/1 §3: the bound organization's invitation page for the F/1 read service. */
export class DrizzleOrganizationInvitationReadRepository implements OrganizationInvitationReadPort {
  constructor(private readonly db: DbExecutor) {}

  /** One statement (a count CTE left-joined to the page), so the total and
   *  the rows come from one snapshot even past the last page. */
  async listInvitationsPage({ organizationId, query }: { organizationId: string; query: OrganizationInvitationQuery }): Promise<OrganizationInvitationsPage> {
    const total = this.db.$with("invitation_count").as(this.db.select({ total: count().as("total") }).from(invitation)
      .where(eq(invitation.organizationId, organizationId)));
    const page = this.db.$with("invitation_page").as(this.db.select(INVITATION_FIELDS).from(invitation).where(eq(invitation.organizationId, organizationId))
      .orderBy(desc(invitation.createdAt), asc(invitation.id)).limit(query.limit).offset(query.offset));
    const rows = await this.db.with(total, page).select({ total: total.total, invitation: {
      id: page.id, organizationId: page.organizationId, email: page.email, role: page.role, status: page.status,
      expiresAt: page.expiresAt, createdAt: page.createdAt, inviterId: page.inviterId,
    } }).from(total).leftJoin(page, sql`true`)
      // SQL does not guarantee a CTE's order in an outer join result.
      .orderBy(desc(page.createdAt), asc(page.id));
    return { total: Number(rows[0]?.total ?? 0), invitations: rows.flatMap(({ invitation: row }) => row === null ? [] : [{ ...row }]) };
  }
}

enum Phase { Start, Owner, Organization, Member, Invitation }

/** Shared phase guard (the owner lock is FOR NO KEY UPDATE, see
 *  lockLiveOwner): every statement must follow the canonical
 *  owner → organization → member → (token read) → invitation order. */
abstract class OrderedInvitationTransaction {
  protected phase = Phase.Start;
  protected owner: string | null = null;
  protected organization: string | null = null;
  constructor(protected readonly tx: Transaction) {}

  async lockLiveOwner(userId: string): Promise<InvitationOwnerRow | null> {
    this.advance(Phase.Start, Phase.Owner);
    // FOR NO KEY UPDATE, not FOR UPDATE: it still conflicts with every
    // owner-holding writer (FOR UPDATE) and with a ban or other user-row
    // UPDATE, but not with the KEY SHARE an invitation or share-link INSERT
    // takes on its user foreign key after taking KEY SHARE on the
    // organization. With FOR UPDATE, such an INSERT by the same user could
    // hold the organization's KEY SHARE while waiting on this row, while this
    // transaction waits on the organization: 40P01 (G/1 review finding 4).
    const [row] = await this.tx.select(OWNER_FIELDS).from(user).where(eq(user.id, userId)).for("no key update");
    if (row) this.owner = userId;
    return row ?? null;
  }

  async lockBoundMember(binding: { memberId: string; userId: string; organizationId: string }): Promise<LockedAccountMembership | null> {
    this.advance(Phase.Organization, Phase.Member);
    this.requireOwner(binding.userId);
    if (this.organization !== binding.organizationId) throw new Error("Invitation lock order violation");
    const [row] = await this.tx.select(MEMBER_FIELDS).from(member)
      .where(and(eq(member.id, binding.memberId), eq(member.userId, binding.userId), eq(member.organizationId, binding.organizationId)))
      .for("share");
    return row ?? null;
  }

  /** Frozen against revocation by the owner lock every revocation takes. */
  async readCallerToken(tokenId: string, userId: string) {
    if (this.phase !== Phase.Member) throw new Error("Invitation lock order violation");
    this.requireOwner(userId);
    return readCallerToken(this.tx, tokenId, userId);
  }

  protected advance(from: Phase, to: Phase) {
    if (this.phase !== from) throw new Error("Invitation lock order violation");
    this.phase = to;
  }

  protected requireOwner(userId: string) {
    if (this.owner === null || this.owner !== userId) throw new Error("Invitation lock order violation");
  }

  protected requireLockedOrganization(organizationId: string) {
    if (this.phase !== Phase.Member || this.organization !== organizationId) throw new Error("Invitation lock order violation");
  }
}

/** §4.3 create statements. */
class DrizzleOrganizationInvitationCreateTransactionRepository extends OrderedInvitationTransaction implements OrganizationInvitationCreateTransactionPort {
  /** FOR UPDATE: conflicts with the KEY SHARE every member and invitation
   *  INSERT takes on its organization, so the seat facts below are stable. */
  async lockOrganization(organizationId: string): Promise<InvitationOrganizationFacts | null> {
    this.advance(Phase.Owner, Phase.Organization);
    const [row] = await this.tx.select(ORGANIZATION_FACTS).from(organization).where(eq(organization.id, organizationId)).for("update");
    if (row) this.organization = organizationId;
    return row ?? null;
  }

  countSeats(organizationId: string, now: Date) { this.requireLockedOrganization(organizationId); return countSeats(this.tx, organizationId, now); }
  isMemberByEmail(organizationId: string, email: string) { this.requireLockedOrganization(organizationId); return isMemberByEmail(this.tx, organizationId, email); }
  hasOpenInvitation(organizationId: string, email: string, now: Date) {
    this.requireLockedOrganization(organizationId); return hasOpenInvitation(this.tx, organizationId, email, now);
  }

  async insertInvitation(row: OrganizationInvitationRecord): Promise<OrganizationInvitationRecord> {
    this.requireLockedOrganization(row.organizationId);
    if (row.inviterId !== this.owner) throw new Error("Invitation lock order violation");
    const [inserted] = await this.tx.insert(invitation).values({ ...row }).returning(INVITATION_FIELDS);
    if (!inserted) throw new Error("Invitation was not inserted");
    return inserted;
  }
}

/** §5 cancel statements. */
class DrizzleOrganizationInvitationCancelTransactionRepository extends OrderedInvitationTransaction implements OrganizationInvitationCancelTransactionPort {
  #invitation: string | null = null;

  /** FOR SHARE: blocks a concurrent organization deletion only. */
  async lockOrganization(organizationId: string): Promise<boolean> {
    this.advance(Phase.Owner, Phase.Organization);
    const [row] = await this.tx.select({ id: organization.id }).from(organization).where(eq(organization.id, organizationId)).for("share");
    if (row) this.organization = organizationId;
    return !!row;
  }

  /** Invitation rows follow member rows in the canonical order. */
  async lockInvitation(organizationId: string, invitationId: string): Promise<OrganizationInvitationRecord | null> {
    this.requireLockedOrganization(organizationId);
    this.phase = Phase.Invitation;
    const [row] = await this.tx.select(INVITATION_FIELDS).from(invitation)
      .where(and(eq(invitation.id, invitationId), eq(invitation.organizationId, organizationId))).for("update");
    if (row) this.#invitation = row.id;
    return row ?? null;
  }

  async cancelInvitation(invitationId: string): Promise<OrganizationInvitationRecord | null> {
    if (this.phase !== Phase.Invitation || this.#invitation !== invitationId) throw new Error("Invitation lock order violation");
    const [row] = await this.tx.update(invitation).set({ status: "canceled" })
      .where(and(eq(invitation.id, invitationId), eq(invitation.organizationId, this.organization!), eq(invitation.status, "pending")))
      .returning(INVITATION_FIELDS);
    return row ?? null;
  }
}

/** One primary READ COMMITTED transaction per create on the ROOT executor, so
 *  the owner row is its first lock. */
export class DrizzleOrganizationInvitationCreateUnitOfWork implements OrganizationInvitationCreateUnitOfWork {
  constructor(private readonly db: AppDb) {}
  run<T>(work: (repos: { invitations: OrganizationInvitationCreateTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => work({ invitations: new DrizzleOrganizationInvitationCreateTransactionRepository(tx) }),
      { isolationLevel: "read committed", accessMode: "read write" });
  }
}

/** One primary READ COMMITTED transaction per cancel on the ROOT executor; the
 *  budget charge runs on the same transaction (leaf). */
export class DrizzleOrganizationInvitationCancelUnitOfWork implements OrganizationInvitationCancelUnitOfWork {
  constructor(private readonly db: AppDb) {}
  run<T>(work: (repos: Parameters<Parameters<OrganizationInvitationCancelUnitOfWork["run"]>[0]>[0]) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => work({
      invitations: new DrizzleOrganizationInvitationCancelTransactionRepository(tx),
      budget: new DrizzleApiTokenRateBudgetTransactionRepository(tx),
    }), { isolationLevel: "read committed", accessMode: "read write" });
  }
}
