// Service-owned contracts for the API-token slice. No HTTP, database, or
// Better Auth types belong here. B/1 supplies only storage/crypto foundations;
// no consumer is wired and these contracts do not authorize token issuance.

import type { ApiTokenScope } from "../../shared/src/api-tokens";
export { API_TOKEN_SCOPES, API_TOKEN_LIMITS, API_TOKEN_PLATFORM_SCOPES } from "../../shared/src/api-tokens";
export type { ApiTokenScope } from "../../shared/src/api-tokens";

export interface ApiTokenIdentifier {
  /** The canonical 22-character public identifier is also the database ID. */
  readonly id: string;
  readonly formatVersion: 1;
}

/** Ephemeral material. reveal() is the only explicit plaintext escape hatch;
 *  ordinary JSON, inspection, interpolation, and object spreads must be safe.
 *  Never persist this object or pass it to audit/logging/DTO builders. */
export interface GeneratedApiToken extends ApiTokenIdentifier {
  reveal(): string;
}

export interface ApiTokenCryptoPort {
  generate(): GeneratedApiToken;
  /** Raw credential only. HTTP Bearer/header selection belongs to C/1. */
  parse(raw: unknown): ApiTokenIdentifier | null;
  /** SHA-256 of the entire canonical token; malformed input returns null. */
  digest(raw: unknown): string | null;
  /** Always compares two 32-byte digests, using a dummy for a missing or
   *  corrupt stored digest. This alone does not establish authorization. */
  verify(raw: unknown, storedDigest: unknown): boolean;
}

/** Domain metadata, not a wire DTO. Explicit presenter projection is still
 *  required, particularly for account-owned versus org-audience operations. */
export interface ApiTokenMetadataRecord extends ApiTokenIdentifier {
  readonly name: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly memberId: string;
  /** Sorted, unique, closed identifiers. Empty grants authorize no resource access; the explicit principal diagnostic is separate. */
  readonly scopes: readonly ApiTokenScope[];
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly revokedByUserId: string | null;
  readonly lastUsedAt: Date | null;
}

/** Sensitive verifier data stays separate from the metadata projection. */
export interface ApiTokenVerifierRecord {
  readonly metadata: ApiTokenMetadataRecord;
  readonly secretHash: string;
}

/** Future service's narrow verifier-read port. Every lookup must use fresh
 *  committed primary state, with no positive cache/replica fallback. It is a
 *  storage lookup only: B/3 additionally checks live exact user/org/member,
 *  role, ban and billing. There is intentionally no generic update/insert
 *  port; B/2 will own the transactional lifecycle/ownership contract. */
export interface ApiTokenVerifierRepositoryPort {
  findVerifierById(id: string): Promise<ApiTokenVerifierRecord | null>;
}
