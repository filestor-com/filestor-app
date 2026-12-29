import type { ApiTokenPrincipal } from "./request-context";

/** Minimal fresh primary facts, never a Better Auth session or an account,
 *  provider/MFA credential, cookie, request header or audit payload. */
export interface ApiTokenAuthorityRecord {
  readonly token: {
    readonly id: string;
    readonly formatVersion: number;
    readonly secretHash: string;
    readonly userId: string;
    readonly organizationId: string;
    readonly memberId: string;
    readonly scopes: readonly string[];
    readonly expiresAt: Date;
    readonly revokedAt: Date | null;
  };
  readonly user: {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    readonly emailVerified: boolean;
    /** Better Auth administrator role; not an org or Filestor app role. */
    readonly role: string | null;
    readonly appRole: string;
    readonly banned: boolean | null;
    readonly banExpires: Date | null;
  };
  readonly member: {
    readonly id: string;
    readonly userId: string;
    readonly organizationId: string;
    readonly role: string;
  };
  readonly organization: { readonly id: string };
}

export interface ApiTokenAuthorityRepositoryPort {
  /** One independent primary statement per resolution. Join token to its
   *  exact member ID + user ID + org ID and the live user/org. Missing any
   *  row returns null. Never cache, read a replica or retain a transaction
   *  snapshot across requests. No role/scope/billing policy in the query. */
  findAuthorityById(id: string): Promise<ApiTokenAuthorityRecord | null>;
}

export type ApiTokenMemberRole = "viewer" | "editor" | "admin" | "owner";

/** Fresh identity only. C/1 must enforce explicit scopes, route permission
 *  and operation billing policy before constructing an audited context.
 *  No session or credential exists here, and false is not a billing bypass. */
export interface ApiTokenIdentityContext {
  readonly principal: ApiTokenPrincipal;
  readonly organizationId: string;
  readonly user: Readonly<Omit<ApiTokenAuthorityRecord["user"], "banned" | "banExpires">>;
  readonly member: Readonly<Omit<ApiTokenAuthorityRecord["member"], "role"> & { role: ApiTokenMemberRole }>;
  readonly billingAuthorized: false;
}
