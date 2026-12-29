import type { UnitOfWork } from "./unit-of-work";
import type { ApiTokenMintProofInput } from "./api-token-issuance-ports";
import type { ApiTokenMetadataRecord, ApiTokenScope, ApiTokenVerifierRecord } from "./api-token-ports";

export interface ApiTokenBinding {
  readonly userId: string;
  readonly organizationId: string;
  readonly memberId: string;
}

export interface ApiTokenListCursor {
  readonly organizationId: string;
  readonly createdAt: Date;
  readonly id: string;
}

export interface ApiTokenMetadataRepositoryPort {
  /** Primary read; order organizationId, createdAt, id ascending. */
  listOwned(userId: string, limit: number, after?: ApiTokenListCursor): Promise<ApiTokenMetadataRecord[]>;
  /** Telemetry only: monotonic, unrevoked, unexpired, exact owned row.
   *  Writes only when the stored use is null or at/before `staleBefore`
   *  (FIX-2 coalescing; `staleBefore` is earlier than `now`). */
  touchAuthenticatedUse(id: string, userId: string, now: Date, staleBefore: Date): Promise<void>;
}

/** Transaction-only storage operations. No generic patch or plaintext input.
 *  Lock order is owning user, exact membership, then intent/token rows. */
export interface ApiTokenTransactionPort {
  lockOwner(userId: string): Promise<boolean>;
  lockMembership(binding: ApiTokenBinding): Promise<boolean>;
  countActive(binding: ApiTokenBinding, now: Date): Promise<number>;
  insertVerifier(row: ApiTokenVerifierRecord): Promise<ApiTokenMetadataRecord>;
  renameOwned(id: string, userId: string, name: string): Promise<ApiTokenMetadataRecord | null>;
  revokeOwned(id: string, userId: string, now: Date): Promise<ApiTokenMetadataRecord | null>;
  /** Recovery primitive only. Caller owns proof, epoch and credential change
   *  in the SAME transaction; selected J5 recovery is not implemented here. */
  revokeAllOwned(userId: string, now: Date): Promise<number>;
}

export type ApiTokenLifecycleUnitOfWork = UnitOfWork<{ tokens: ApiTokenTransactionPort }>;

export interface ApiTokenMintSelection {
  readonly name: string;
  readonly scopes: readonly ApiTokenScope[];
  readonly expiresAt: Date;
}

export interface ApiTokenVerifiedMintSelection extends ApiTokenBinding, ApiTokenMintSelection {}

/** IDs from a trusted session-user resolver and same-origin intent adapter,
 *  never raw browser credentials or a user/body-supplied target identity. */
export interface ApiTokenMintRequest {
  readonly userId: string;
  readonly sessionId: string;
  readonly intentId: string;
  /** Exact review selection and persisted proof binding; required by D/4. */
  readonly proof?: ApiTokenMintProofInput;
}

/** REQUIRED D integration, deliberately no production adapter in B/2.
 *  Atomically validate/consume the exact bound verified intent plus its live
 *  final session, actor, epoch, MFA provenance, member/role, scopes and billing.
 *  Hold D/4's owner→security→org→member→sessions→intent/attempt locks
 *  and run the callback in that SAME primary
 *  READ COMMITTED transaction. Roll back everything on callback/commit error;
 *  return only after commit. Do not implement with an arbitrary grant object,
 *  a recent-session heuristic, or an after-hook. Synthetic test fixtures do
 *  not establish any of these D guarantees. */
export interface ApiTokenVerifiedMintUnitOfWork {
  runVerified<T>(
    request: ApiTokenMintRequest,
    work: (tokens: ApiTokenTransactionPort, selection: ApiTokenVerifiedMintSelection) => Promise<T>,
  ): Promise<T>;
}

export interface ApiTokenClockPort { now(): Date; }
