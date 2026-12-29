import { checkOrganizationRolePermissions } from "./organization-read.service";
import type { OrganizationRepositoryPort } from "./share-ports";

/** MED-601: only members who may act on invitations see invitation IDs: the
 *  same `invitation:cancel` rule as G/1's token list. Since SEC-02 the ID is
 *  not an accept capability on its own (the public accept page also needs
 *  the emailed acceptance secret), so this is defense in depth. See
 *  `docs/design/session-invitation-id-visibility.md` and
 *  `docs/design/security-invitation-acceptance-secret.md`. */
export const INVITATION_ID_PERMISSION = { invitation: ["cancel"] } as const;

/** The member-role read this policy needs (the organization repository). */
export type InvitationIdVisibilityPort = Pick<OrganizationRepositoryPort, "memberRole">;

export class InvitationIdVisibilityService {
  constructor(private readonly members: InvitationIdVisibilityPort) {}

  /** Whether `userId`'s live role in `organizationId` may see invitation IDs.
   *  A missing membership, an unrecognized role or a failed read is `false`
   *  (fail closed: the list is still served, without IDs). */
  async idsVisible(userId: string, organizationId: string): Promise<boolean> {
    try {
      const role = await this.members.memberRole(organizationId, userId);
      return typeof role === "string" && checkOrganizationRolePermissions(role, INVITATION_ID_PERMISSION);
    } catch (error) {
      console.error("invitation-id-visibility: role lookup failed", { error });
      return false;
    }
  }
}
