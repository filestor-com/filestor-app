import type { InvitationContext } from "../../services/invitation.service";

export function presentInvitationContext(context: InvitationContext) {
  const { invitation, organizationName, status } = context;
  return {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role,
    organizationName,
    status,
    expiresAt: invitation.expiresAt ? new Date(invitation.expiresAt).toISOString() : null,
  };
}
