import type { UnitOfWork } from "./unit-of-work";
import type { ApiTokenMetadataRecord } from "./api-token-ports";
import type { ApiTokenListCursor, ApiTokenTransactionPort } from "./api-token-lifecycle-ports";
import type { PrincipalReadRepositoryPort } from "./principal-read-ports";

/** Credential-free facts of the presented, boundary-resolved PAT. No raw
 *  token, digest, session, request or scope list enters the J/3 service. */
export interface ApiTokenSelfIdentity {
  readonly userId: string;
  readonly organizationId: string;
  readonly memberId: string;
  readonly tokenId: string;
  /** The presented token's own expiry, as resolved at the boundary. */
  readonly expiresAt: Date;
}

/** Primary metadata reads. Never selects the verifier digest. */
export interface ApiTokenSelfReadPort {
  /** Exact owned row (id AND owning user), or null for unknown/foreign. */
  findOwned(id: string, userId: string): Promise<ApiTokenMetadataRecord | null>;
  /** Primary read; order organizationId, createdAt, id ascending. */
  listOwned(userId: string, limit: number, after?: ApiTokenListCursor): Promise<ApiTokenMetadataRecord[]>;
}

/** Live identity and exact issuing-membership revalidation reuse F/1's
 *  narrow principal reads, exactly as J/1 does. */
export type ApiTokenSelfActorPort = Pick<PrincipalReadRepositoryPort, "readPrincipalUser" | "readActorMembership">;

/** B/2's transaction adapter plus an owner-locked exact metadata read. Lock
 *  order stays owning user → exact membership → token rows; no session,
 *  intent or security-epoch row is touched. */
export interface ApiTokenSelfTransactionPort
  extends Pick<ApiTokenTransactionPort, "lockMembership" | "renameOwned" | "revokeOwned"> {
  /** B/2's owner row lock (`lockOwner`), additionally returning the locked
   *  user's ban facts so the decision uses the state the lock serializes. */
  lockLiveOwner(userId: string): Promise<{ id: string; banned: boolean | null; banExpires: Date | null } | null>;
  findOwned(id: string, userId: string): Promise<ApiTokenMetadataRecord | null>;
}
export type ApiTokenSelfUnitOfWork = UnitOfWork<{ tokens: ApiTokenSelfTransactionPort }>;

/** Opaque owner-bound list cursor (the same signed format as the D/5 session
 *  list). Integrity only: a cursor never authorizes anything by itself. */
export interface ApiTokenListCursorCodecPort {
  encode(userId: string, cursor: ApiTokenListCursor): Promise<string>;
  decode(userId: string, raw: string | undefined): Promise<ApiTokenListCursor | undefined>;
}
