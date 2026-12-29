import {
  isOrganizationInvitationRole, type OrganizationInvitationCanceledResponse, type OrganizationInvitationCreatedResponse, type OrganizationInvitationDto,
  type OrganizationInvitationListResponse,
} from "../../../shared/src/organization-invitations";
import type { OrganizationInvitationRecord } from "../../services/organization-invitation-ports";
import type { OrganizationInvitationsResult } from "../../services/organization-read-ports";
import type { OrganizationInvitationCreated } from "../../services/organization-invitation.service";

/** Field by field: never a team or other stored column. `expired` is decided
 *  against `now` (the read or write clock). */
function presentInvitation(row: OrganizationInvitationRecord, id: string | null, expired: boolean): OrganizationInvitationDto {
  return { id, organizationId: row.organizationId, email: row.email, role: row.role,
    // Filestor's four roles, exactly F/1's `recognizedRole`; anything else
    // (Better Auth's `member`, a comma list) is shown raw with null.
    recognizedRole: isOrganizationInvitationRole(row.role) ? row.role : null, status: row.status,
    expiresAt: row.expiresAt.toISOString(), createdAt: row.createdAt.toISOString(), inviterId: row.inviterId, expired };
}

/** G/1 §3. `visibleId` is null unless the actor's live role may cancel. */
export function presentOrganizationInvitations(result: OrganizationInvitationsResult): OrganizationInvitationListResponse {
  return { organizationId: result.organizationId, idsWithheld: result.idsWithheld, total: result.total, limit: result.limit, offset: result.offset,
    invitations: result.invitations.map(row => presentInvitation(row, row.visibleId, row.expired)) };
}

/** G/1 §4.4: the new invitation, ID included (the token caller created it). */
export function presentOrganizationInvitationCreated(result: OrganizationInvitationCreated): OrganizationInvitationCreatedResponse {
  return { invitation: { ...presentInvitation(result.invitation, result.invitation.id, false), id: result.invitation.id },
    emailDelivery: result.emailDelivery };
}

/** G/1 §5: the canceled invitation (the caller supplied its ID). */
export function presentOrganizationInvitationCanceled(row: OrganizationInvitationRecord): OrganizationInvitationCanceledResponse {
  return { invitation: { ...presentInvitation(row, row.id, false), id: row.id } };
}
