import type { ApiTokenScope } from "./api-tokens";
import type { OrganizationRole } from "./contracts";

export interface PrincipalOrganization {
  id: string;
  memberId: string;
  /** Raw membership role; never the user's global application/admin role. */
  role: string;
  recognizedRole: OrganizationRole | null;
}

export type PrincipalAuthentication =
  | { kind: "session" }
  | { kind: "apiToken"; id: string; scopes: ApiTokenScope[]; expiresAt: string };

/** Minimal own-identity diagnostic, including for empty-grant API tokens. */
export interface PrincipalResponse {
  user: { id: string; name: string };
  authentication: PrincipalAuthentication;
  organization: PrincipalOrganization | null;
}
