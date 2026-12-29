import { and, count, eq, gt, isNull, sql } from "drizzle-orm";
import { invitation, member, organization } from "../auth-schema";
import type { DbExecutor } from "../executor";
import type {
  AcceptedInvitationRecord, AcceptedMemberRecord, InvitationMembershipTransactionPort,
} from "../../services/invitation-membership.service";
import { INVITATION_FIELDS } from "./organization-invitation.repository";

const MEMBER_FIELDS = {
  id: member.id, organizationId: member.organizationId, userId: member.userId, role: member.role, createdAt: member.createdAt,
};

/** FIX-9: the invitation acceptance statements, bound to one transaction by
 *  `InvitationMembershipUnitOfWork` (composition root: db/auth-deps.ts). */
export class DrizzleInvitationMembershipRepository implements InvitationMembershipTransactionPort {
  constructor(private readonly tx: DbExecutor) {}

  async findInvitation(invitationId: string): Promise<AcceptedInvitationRecord | null> {
    const [row] = await this.tx.select(INVITATION_FIELDS).from(invitation).where(eq(invitation.id, invitationId)).limit(1);
    return row ?? null;
  }

  /** FOR UPDATE, as `lockBillingRow`: a plan change and this acceptance
   *  serialize on the organization row. */
  async lockOrganization(organizationId: string): Promise<{ metadata: string | null } | null> {
    const [row] = await this.tx.select({ metadata: organization.metadata }).from(organization)
      .where(eq(organization.id, organizationId)).for("update");
    return row ?? null;
  }

  async countMembers(organizationId: string): Promise<number> {
    const [row] = await this.tx.select({ c: count() }).from(member).where(eq(member.organizationId, organizationId));
    return Number(row?.c ?? 0);
  }

  async findMember(organizationId: string, userId: string): Promise<AcceptedMemberRecord | null> {
    const [row] = await this.tx.select(MEMBER_FIELDS).from(member)
      .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId))).limit(1);
    return row ?? null;
  }

  async insertMember(row: AcceptedMemberRecord): Promise<AcceptedMemberRecord> {
    const [inserted] = await this.tx.insert(member).values(row).returning(MEMBER_FIELDS);
    return inserted;
  }

  async claimInvitation(claim: { invitationId: string; email: string; organizationId: string; role: string | null }):
    Promise<AcceptedInvitationRecord | null> {
    const [row] = await this.tx.update(invitation).set({ status: "accepted" }).where(and(
      eq(invitation.id, claim.invitationId),
      eq(invitation.status, "pending"),
      // clock_timestamp(): this runs after a possible lock wait.
      gt(invitation.expiresAt, sql`clock_timestamp()`),
      eq(invitation.email, claim.email),
      eq(invitation.organizationId, claim.organizationId),
      claim.role === null ? isNull(invitation.role) : eq(invitation.role, claim.role),
    )).returning(INVITATION_FIELDS);
    return row ?? null;
  }
}
