import type { AcceptedInvitationRecord, AcceptedMemberRecord } from "../../services/invitation-membership.service";

/** Better Auth's `accept-invitation` response shape: `{ invitation, member }`. */
export function presentAcceptedInvitation(result: { invitation: AcceptedInvitationRecord; member: AcceptedMemberRecord }) {
  const { invitation, member } = result;
  return {
    invitation: {
      id: invitation.id, organizationId: invitation.organizationId, email: invitation.email, role: invitation.role,
      status: invitation.status, expiresAt: invitation.expiresAt, createdAt: invitation.createdAt, inviterId: invitation.inviterId,
    },
    member: { id: member.id, organizationId: member.organizationId, userId: member.userId, role: member.role, createdAt: member.createdAt },
  };
}
