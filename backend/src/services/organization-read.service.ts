import { roles } from "@filestor/shared/permissions";
import type { ActorMembershipRecord, PrincipalReadIdentity } from "./principal-read-ports";
import type {
  OrganizationMemberResult, OrganizationPermissionResult, OrganizationReadRepositoryPort,
  OrganizationRoleResult, OrganizationSummaryRecord, OrganizationMemberQuery, OrganizationMembersResult,
  OrganizationInvitationQuery, OrganizationInvitationReadPort, OrganizationInvitationsResult,
} from "./organization-read-ports";
import { matchesReadActor, recognizedOrganizationRole } from "./principal-read.service";

export type OrganizationReadErrorCode = "NO_ACTIVE_ORGANIZATION" | "INVALID_API_TOKEN" | "MEMBER_NOT_FOUND" | "ORGANIZATION_READ_UNAVAILABLE";
export class OrganizationReadError extends Error {
  constructor(readonly code: OrganizationReadErrorCode) {
    super({ NO_ACTIVE_ORGANIZATION: "No active organization", INVALID_API_TOKEN: "Invalid API token",
      MEMBER_NOT_FOUND: "Member not found", ORGANIZATION_READ_UNAVAILABLE: "Organization read is temporarily unavailable" }[code]);
    this.name = "OrganizationReadError";
  }
}

/** One whole constituent role must satisfy every requested action.
 * Filestor keeps exact role names even though Better Auth now trims them. */
export function checkOrganizationRolePermissions(role: string, permissions: Readonly<Record<string, readonly string[]>>): boolean {
  if (Object.keys(permissions).length === 0
    || Object.entries(permissions).some(([key, actions]) => ["__proto__", "prototype", "constructor"].includes(key)
      || !Array.isArray(actions) || actions.length === 0 || actions.some((action) => typeof action !== "string"))) return false;
  return role.split(",").some((part) => {
    const recognized = recognizedOrganizationRole(part);
    return recognized !== null && roles[recognized].authorize(permissions).success;
  });
}

/** All methods resolve live bound membership; no billing, audit or mutation port. */
export class OrganizationReadService {
  constructor(private readonly repo: OrganizationReadRepositoryPort, private readonly now: () => Date = () => new Date(),
    /** G/1 invitation page (organization-invitation.repository.ts); absent, the list is unavailable. */
    private readonly invitations: OrganizationInvitationReadPort | null = null) {}

  private async actor(identity: PrincipalReadIdentity): Promise<ActorMembershipRecord> {
    const organizationId = identity.kind === "apiToken" ? identity.organizationId : identity.selectedOrganizationId;
    const invalid = identity.kind === "apiToken" ? "INVALID_API_TOKEN" : "NO_ACTIVE_ORGANIZATION";
    if (!organizationId) throw new OrganizationReadError(invalid);
    const actor = await this.repo.readActorMembership({ userId: identity.userId, organizationId,
      ...(identity.kind === "apiToken" ? { memberId: identity.memberId } : {}),
    });
    if (!actor || !matchesReadActor(identity, actor, organizationId, this.now())) throw new OrganizationReadError(invalid);
    return actor;
  }

  private async read<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
      if (error instanceof OrganizationReadError) throw new OrganizationReadError(error.code);
      throw new OrganizationReadError("ORGANIZATION_READ_UNAVAILABLE");
    }
  }

  summary(identity: PrincipalReadIdentity): Promise<OrganizationSummaryRecord> {
    return this.read(async () => {
      const actor = await this.actor(identity);
      const organization = await this.repo.readOrganizationSummary(actor.organizationId);
      if (!organization || organization.id !== actor.organizationId) {
        throw new OrganizationReadError(identity.kind === "apiToken" ? "INVALID_API_TOKEN" : "NO_ACTIVE_ORGANIZATION");
      }
      return organization;
    });
  }

  member(identity: PrincipalReadIdentity): Promise<OrganizationMemberResult> {
    return this.read(async () => {
      const actor = await this.actor(identity);
      return { ...actor, recognizedRole: recognizedOrganizationRole(actor.role) };
    });
  }

  role(identity: PrincipalReadIdentity): Promise<OrganizationRoleResult> {
    return this.read(async () => {
      const actor = await this.actor(identity);
      return { organizationId: actor.organizationId, userId: actor.userId, role: actor.role,
        recognizedRole: recognizedOrganizationRole(actor.role) };
    });
  }

  listMembers(identity: PrincipalReadIdentity, query: OrganizationMemberQuery): Promise<OrganizationMembersResult> {
    return this.read(async () => {
      const actor = await this.actor(identity);
      const page = await this.repo.listMembersPage({ organizationId: actor.organizationId, query });
      if (!Number.isSafeInteger(page.total) || page.total < 0
        || page.members.some(member => member.organizationId !== actor.organizationId || member.user.id !== member.userId)) {
        throw new OrganizationReadError('ORGANIZATION_READ_UNAVAILABLE');
      }
      return { organizationId: actor.organizationId,
        members: page.members.map(member => ({ ...member, recognizedRole: recognizedOrganizationRole(member.role) })),
        total: page.total, limit: query.limit, offset: query.offset };
    });
  }

  /** G/1 §3: every invitation of the actor's organization (membership gate,
   *  source parity). The IDs are the public accept capability, so they are
   *  returned only when the live role may cancel invitations and, for a
   *  token, when it also holds `invitations:manage`. */
  listInvitations(identity: PrincipalReadIdentity, query: OrganizationInvitationQuery): Promise<OrganizationInvitationsResult> {
    return this.read(async () => {
      const actor = await this.actor(identity);
      if (!this.invitations) throw new OrganizationReadError('ORGANIZATION_READ_UNAVAILABLE');
      const page = await this.invitations.listInvitationsPage({ organizationId: actor.organizationId, query });
      if (!Number.isSafeInteger(page.total) || page.total < 0
        || page.invitations.some(row => row.organizationId !== actor.organizationId)) throw new OrganizationReadError('ORGANIZATION_READ_UNAVAILABLE');
      // A token also needs its own invitations:manage grant: a read-only token
      // never returns the accept capabilities (G/1 review finding 2).
      const showIds = checkOrganizationRolePermissions(actor.role, { invitation: ['cancel'] })
        && (identity.kind !== 'apiToken' || identity.scopes.includes('invitations:manage'));
      const now = this.now();
      return { organizationId: actor.organizationId, idsWithheld: !showIds, total: page.total, limit: query.limit, offset: query.offset,
        invitations: page.invitations.map(row => ({ ...row, visibleId: showIds ? row.id : null,
          expired: row.status === 'pending' && row.expiresAt.getTime() <= now.getTime() })) };
    });
  }

  memberRoleByUser(identity: PrincipalReadIdentity, userId: string): Promise<OrganizationRoleResult> {
    return this.read(async () => {
      const actor = await this.actor(identity);
      const target = await this.repo.readMemberByUser({ organizationId: actor.organizationId, userId });
      if (!target || target.organizationId !== actor.organizationId || target.userId !== userId || target.user.id !== userId) {
        throw new OrganizationReadError('MEMBER_NOT_FOUND');
      }
      return { organizationId: target.organizationId, userId: target.userId, role: target.role,
        recognizedRole: recognizedOrganizationRole(target.role) };
    });
  }

  checkPermissions(identity: PrincipalReadIdentity, permissions: Readonly<Record<string, readonly string[]>>): Promise<OrganizationPermissionResult> {
    return this.read(async () => {
      const actor = await this.actor(identity);
      return { organizationId: actor.organizationId, userId: actor.userId,
        success: checkOrganizationRolePermissions(actor.role, permissions) };
    });
  }
}
