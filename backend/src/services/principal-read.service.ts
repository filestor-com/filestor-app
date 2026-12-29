import { roles } from "@filestor/shared/permissions";
import type { OrganizationRole } from "@filestor/shared/contracts";
import type {
  ActorMembershipRecord, PrincipalReadIdentity, PrincipalReadRepositoryPort,
  PrincipalReadResult, PrincipalUserRecord,
} from "./principal-read-ports";
import { isActiveBan } from "./identity-policy";

export type PrincipalReadErrorCode = "UNAUTHORIZED" | "INVALID_API_TOKEN" | "AUTH_CHECK_UNAVAILABLE";
export class PrincipalReadError extends Error {
  constructor(readonly code: PrincipalReadErrorCode) {
    super(code === "AUTH_CHECK_UNAVAILABLE" ? "Authentication check is temporarily unavailable" : "Authentication required");
    this.name = "PrincipalReadError";
  }
}

export function recognizedOrganizationRole(role: string): OrganizationRole | null {
  return Object.hasOwn(roles, role) ? role as OrganizationRole : null;
}

export function validReadIdentity(user: Pick<PrincipalUserRecord, "banned" | "banExpires">, now: Date): boolean {
  return Number.isFinite(now.getTime())
    && (user.banExpires === null || (user.banExpires instanceof Date && Number.isFinite(user.banExpires.getTime())))
    && !isActiveBan(user, now);
}

/** Checks exact repository bindings again; repository predicates alone are not authority. */
export function matchesReadActor(identity: PrincipalReadIdentity, row: ActorMembershipRecord, organizationId: string, now: Date): boolean {
  return row.userId === identity.userId && row.user.id === identity.userId
    && row.organizationId === organizationId && !!row.id
    && validReadIdentity(row.userState, now)
    && (identity.kind === "session" || (row.id === identity.memberId
      && recognizedOrganizationRole(row.role) !== null
      && identity.expiresAt instanceof Date && Number.isFinite(identity.expiresAt.getTime()) && identity.expiresAt > now));
}

/** Read-only identity metadata. Session admission/maintenance stays in middleware. */
export class PrincipalReadService {
  constructor(private readonly repo: PrincipalReadRepositoryPort, private readonly now: () => Date = () => new Date()) {}

  async read(identity: PrincipalReadIdentity): Promise<PrincipalReadResult> {
    try {
      const user = await this.repo.readPrincipalUser(identity.userId);
      const now = this.now();
      const invalid = identity.kind === "apiToken" ? "INVALID_API_TOKEN" : "UNAUTHORIZED";
      if (!user || user.id !== identity.userId || !validReadIdentity(user, now)) throw new PrincipalReadError(invalid);
      const organizationId = identity.kind === "apiToken" ? identity.organizationId : identity.selectedOrganizationId;
      let membership: ActorMembershipRecord | null = null;
      if (organizationId) membership = await this.repo.readActorMembership({
        userId: identity.userId, organizationId,
        ...(identity.kind === "apiToken" ? { memberId: identity.memberId } : {}),
      });
      const validMember = membership !== null && organizationId !== null
        && matchesReadActor(identity, membership, organizationId, this.now());
      if (identity.kind === "apiToken" && !validMember) throw new PrincipalReadError("INVALID_API_TOKEN");
      return {
        user,
        authentication: identity.kind === "session" ? { kind: "session" } : {
          kind: "apiToken", id: identity.tokenId, scopes: identity.scopes, expiresAt: identity.expiresAt,
        },
        organization: validMember && membership ? {
          id: membership.organizationId, memberId: membership.id, role: membership.role,
          recognizedRole: recognizedOrganizationRole(membership.role),
        } : null,
      };
    } catch (error) {
      if (error instanceof PrincipalReadError) throw new PrincipalReadError(error.code);
      throw new PrincipalReadError("AUTH_CHECK_UNAVAILABLE");
    }
  }
}
