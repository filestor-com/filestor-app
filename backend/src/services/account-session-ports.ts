import type { UnitOfWork } from "./unit-of-work";
import type { ApiTokenMetadataRecord } from "./api-token-ports";
import type { ApiTokenBinding } from "./api-token-lifecycle-ports";
import type { PrincipalReadRepositoryPort } from "./principal-read-ports";

/** Credential-free facts of the presented, boundary-resolved PAT. No raw
 *  token, digest, session, request or scope list enters the J/2 service. */
export interface AccountSessionIdentity {
  readonly userId: string;
  readonly organizationId: string;
  readonly memberId: string;
  readonly tokenId: string;
  readonly expiresAt: Date;
}

/** Explicit projection of one browser session. Never the session token, IP
 *  address, active organization or impersonation details. */
export interface AccountSessionRecord {
  readonly id: string;
  readonly userId: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly expiresAt: Date;
  readonly userAgent: string | null;
}

/** Primary reads. `listVisible` returns this user's sessions that are not
 *  impersonation sessions and expire after `now`, newest first. */
export interface AccountSessionReadPort {
  listVisible(userId: string, now: Date): Promise<AccountSessionRecord[]>;
}

/** Live identity and exact issuing-membership revalidation reuse F/1's
 *  narrow principal reads (as J/1 and J/3 do); the presented token row is
 *  J/3's exact owned metadata read. */
export type AccountSessionActorPort = Pick<PrincipalReadRepositoryPort, "readPrincipalUser" | "readActorMembership">;
export interface AccountSessionCallerPort {
  findOwned(id: string, userId: string): Promise<ApiTokenMetadataRecord | null>;
}

/** One primary READ COMMITTED transaction in MED-484's canonical order:
 *  owner row FOR UPDATE → exact membership FOR UPDATE → (caller token read,
 *  no lock) → target sessions FOR UPDATE in id order → DELETE. Every session
 *  method requires the owner lock this transaction already took. */
export interface AccountSessionTransactionPort {
  lockLiveOwner(userId: string): Promise<{ id: string; banned: boolean | null; banExpires: Date | null } | null>;
  lockMembership(binding: ApiTokenBinding): Promise<boolean>;
  findOwnedToken(id: string, userId: string): Promise<ApiTokenMetadataRecord | null>;
  /** Whether the one visible session `sessionId` of `userId` was deleted. */
  revokeSession(userId: string, sessionId: string, now: Date): Promise<boolean>;
  /** Every session row of the user (MED-484 `deleteUserSessionsOrdered`). */
  revokeAllSessions(userId: string): Promise<number>;
  /** Every other session row, or null (nothing deleted) when `keepId` is not
   *  a visible session of this user. */
  revokeOtherSessions(userId: string, keepId: string, now: Date): Promise<number | null>;
}
export type AccountSessionUnitOfWork = UnitOfWork<{ sessions: AccountSessionTransactionPort }>;
