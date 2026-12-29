import type { ApiTokenScope } from "@filestor/shared/api-tokens";
import type { OrganizationRole } from "@filestor/shared/contracts";

/** Only credential-free admission facts may enter F/1 domain reads. */
export type PrincipalReadIdentity =
  | { readonly kind: "session"; readonly userId: string; readonly selectedOrganizationId: string | null }
  | {
      readonly kind: "apiToken";
      readonly userId: string;
      readonly organizationId: string;
      readonly memberId: string;
      readonly tokenId: string;
      readonly scopes: readonly ApiTokenScope[];
      readonly expiresAt: Date;
    };

export interface PrincipalUserRecord {
  id: string;
  name: string;
  banned: boolean | null;
  banExpires: Date | null;
}

export interface ActorMembershipRecord {
  id: string;
  organizationId: string;
  userId: string;
  role: string;
  createdAt: Date;
  user: { id: string; name: string; email: string; image: string | null };
  /** Internal live identity facts; never returned by a presenter. */
  userState: { banned: boolean | null; banExpires: Date | null };
}

export interface ActorMembershipLookup {
  userId: string;
  organizationId: string;
  /** PAT's original exact member ID. A reinvitation cannot replace it. */
  memberId?: string;
}

export interface PrincipalReadRepositoryPort {
  readPrincipalUser(userId: string): Promise<PrincipalUserRecord | null>;
  /** Fresh primary join to current member, user and organization. */
  readActorMembership(input: ActorMembershipLookup): Promise<ActorMembershipRecord | null>;
}

/** Domain result, with native dates until the pure presenter maps the wire DTO. */
export interface PrincipalReadResult {
  user: PrincipalUserRecord;
  authentication:
    | { kind: "session" }
    | { kind: "apiToken"; id: string; scopes: readonly ApiTokenScope[]; expiresAt: Date };
  organization: {
    id: string;
    memberId: string;
    role: string;
    recognizedRole: OrganizationRole | null;
  } | null;
}
