import { hasPendingSeatDowngrade, parsePlanMetadata } from "./organization-plan.service";
import type { UnitOfWork } from "./unit-of-work";

// FIX-9: the membership step of Better Auth's `accept-invitation`, owned by
// Filestor so the plan check and the member INSERT share one transaction and
// one organization row lock (docs/design/fix-9-individual-refuses-invites.md).
// `auth/plugins/invitation-acceptance.ts` maps this use case onto the Better
// Auth endpoint; the session path, the password path and any direct caller of
// `/api/auth/organization/accept-invitation` all reach it.

export interface AcceptedInvitationRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly email: string;
  readonly role: string | null;
  readonly status: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly inviterId: string;
}

export interface AcceptedMemberRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly role: string;
  readonly createdAt: Date;
}

/** One READ COMMITTED transaction, in canonical order: the organization row
 *  (FOR UPDATE) → the member row → the invitation row. */
export interface InvitationMembershipTransactionPort {
  findInvitation(invitationId: string): Promise<AcceptedInvitationRecord | null>;
  /** The organization row FOR UPDATE, the lock a plan change takes first
   *  (`lockBillingRow`). Its `metadata` carries the plan. */
  lockOrganization(organizationId: string): Promise<{ metadata: string | null } | null>;
  countMembers(organizationId: string): Promise<number>;
  findMember(organizationId: string, userId: string): Promise<AcceptedMemberRecord | null>;
  insertMember(row: AcceptedMemberRecord): Promise<AcceptedMemberRecord>;
  /** `pending → accepted` only while still pending, unexpired on the database
   *  clock and addressed to the same email, organization and role. Returns
   *  the updated row, or null when a cancel, expiry or other acceptance won. */
  claimInvitation(claim: { invitationId: string; email: string; organizationId: string; role: string | null }):
    Promise<AcceptedInvitationRecord | null>;
}
export type InvitationMembershipUnitOfWork = UnitOfWork<{ acceptance: InvitationMembershipTransactionPort }>;

/** Better Auth's error codes for the refusals it already had, plus FIX-9's. */
export type InvitationMembershipErrorCode =
  | "INVITATION_NOT_FOUND"
  | "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION"
  | "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION"
  | "ORGANIZATION_NOT_FOUND"
  | "ORGANIZATION_MEMBERSHIP_LIMIT_REACHED"
  | "WORKSPACE_DOWNGRADE_PENDING"
  | typeof INVITATION_REFUSED_INDIVIDUAL_CODE;

export const DOWNGRADE_PENDING_MESSAGE =
  "This workspace is switching to Individual. Ask the owner to cancel the scheduled downgrade before you join.";

export const INVITATION_REFUSED_INDIVIDUAL_CODE = "WORKSPACE_ON_INDIVIDUAL_PLAN";
export const INVITATION_REFUSED_INDIVIDUAL =
  "This workspace is on the Individual plan, which has room for one member. " +
  "Ask its owner to switch to Team, then accept the invitation again.";

const MESSAGES: Record<InvitationMembershipErrorCode, string> = {
  WORKSPACE_DOWNGRADE_PENDING: DOWNGRADE_PENDING_MESSAGE,
  INVITATION_NOT_FOUND: "Invitation not found",
  YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: "You are not the recipient of the invitation",
  EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION:
    "Email verification required before accepting or rejecting invitation",
  ORGANIZATION_NOT_FOUND: "Organization not found",
  ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: "Organization membership limit reached",
  [INVITATION_REFUSED_INDIVIDUAL_CODE]: INVITATION_REFUSED_INDIVIDUAL,
};

export class InvitationMembershipError extends Error {
  constructor(readonly code: InvitationMembershipErrorCode) {
    super(MESSAGES[code]);
    this.name = "InvitationMembershipError";
  }
}

/** Better Auth's default `membershipLimit`, kept for parity. */
export const INVITATION_MEMBERSHIP_LIMIT = 100;

export class InvitationMembershipService {
  constructor(
    private readonly uow: InvitationMembershipUnitOfWork,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  /** Accept `invitationId` for the signed-in user. Every refusal writes
   *  nothing, so a refused invitation stays pending. */
  async accept(input: { invitationId: string; userId: string; email: string; emailVerified: boolean }):
    Promise<{ invitation: AcceptedInvitationRecord; member: AcceptedMemberRecord }> {
    return this.uow.run(async ({ acceptance }) => {
      const invitation = await acceptance.findInvitation(input.invitationId);
      if (!invitation || invitation.status !== "pending" || invitation.expiresAt < this.now()) {
        throw new InvitationMembershipError("INVITATION_NOT_FOUND");
      }
      if (invitation.email.toLowerCase() !== input.email.toLowerCase()) {
        throw new InvitationMembershipError("YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION");
      }
      if (!input.emailVerified) {
        throw new InvitationMembershipError("EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION");
      }
      // FIX-9: a plan change locks this row first, so the plan read here
      // stays current until commit, and a plan change that starts now waits
      // for this member and then counts it.
      const organization = await acceptance.lockOrganization(invitation.organizationId);
      if (!organization) throw new InvitationMembershipError("ORGANIZATION_NOT_FOUND");
      if ((parsePlanMetadata(organization.metadata) ?? "team") === "individual") {
        throw new InvitationMembershipError(INVITATION_REFUSED_INDIVIDUAL_CODE);
      }
      if (hasPendingSeatDowngrade(organization.metadata)) {
        throw new InvitationMembershipError("WORKSPACE_DOWNGRADE_PENDING");
      }
      if (await acceptance.countMembers(invitation.organizationId) >= INVITATION_MEMBERSHIP_LIMIT) {
        throw new InvitationMembershipError("ORGANIZATION_MEMBERSHIP_LIMIT_REACHED");
      }
      // An existing membership is kept, never duplicated (the Google
      // invitation path does the same).
      const member = await acceptance.findMember(invitation.organizationId, input.userId)
        ?? await acceptance.insertMember({
          id: this.newId(), organizationId: invitation.organizationId, userId: input.userId,
          role: invitation.role ?? "member", createdAt: this.now(),
        });
      // Members before invitations (the canonical lock order). Losing the
      // claim rolls the member back.
      const claimed = await acceptance.claimInvitation({
        invitationId: invitation.id, email: invitation.email, organizationId: invitation.organizationId, role: invitation.role,
      });
      if (!claimed) throw new InvitationMembershipError("INVITATION_NOT_FOUND");
      return { invitation: claimed, member };
    });
  }
}
