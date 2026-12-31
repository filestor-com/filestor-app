import type { ApiTokenActionIntentRecord, ApiTokenAttemptExpectation, ApiTokenAttemptRecord, ApiTokenIntentRecord } from "./api-token-intent-ports";
import type { ApiTokenActionRequestRecord } from "./api-token-action-proof-ports";
import type { AuthProvenanceRecord, AuthProvenanceTransactionPort } from "./api-token-auth-provenance-ports";
import type { ApiTokenMintSelection, ApiTokenTransactionPort } from "./api-token-lifecycle-ports";
import type { UnitOfWork } from "./unit-of-work";

/** Final create input, still untrusted until all exact persisted bindings match.
 * D/5 must additionally establish Origin, live cookie actor and shared budget. */
export interface ApiTokenMintProofInput {
  readonly expected: ApiTokenAttemptExpectation;
  readonly correlation: string;
  readonly selection: ApiTokenMintSelection;
}
/** Only the completion HTTP adapter supplies the signed final cookie token.
 * No raw cookie/token is persisted in intent/provenance or returned in proof. */
export interface ApiTokenCompletionInput {
  readonly expected: ApiTokenAttemptExpectation;
  readonly correlation: string;
  readonly sessionId: string;
  readonly sessionToken: string;
}
export interface ApiTokenIssuanceFacts {
  readonly user: { id: string; banned: boolean | null; banExpires: Date | null; mfaRequired: boolean; role: string | null; appRole: string; emailVerified: boolean };
  readonly member: { id: string; userId: string; organizationId: string; role: string };
  readonly context?: { databaseId: string; mode: string; policyRevision: string } | null;
  readonly organization: { metadata?: string | null; id: string; stripeCustomerId: string | null; subscriptionStatus: string | null };
  readonly session: { id: string; userId: string; token: string; createdAt: Date; expiresAt: Date; impersonatedBy: string | null; activeOrganizationId: string | null };
}
export interface ApiTokenIssuanceTransactionPort extends AuthProvenanceTransactionPort {
  /** Fresh primary facts under the already reserved owner/member/session locks.
   * No external billing/provider call and no credential or MFA-secret read. */
  issuanceFacts(): Promise<ApiTokenIssuanceFacts | null>;
}
export type ApiTokenIssuanceUnitOfWork = UnitOfWork<{ intents: ApiTokenIssuanceTransactionPort; tokens: ApiTokenTransactionPort }>;
export interface ApiTokenValidatedCompletion {
  readonly expected: ApiTokenAttemptExpectation;
  readonly sessionId: string;
  readonly organizationId: string;
  /** Exact primary completed-auth deadline; present only after verify. */
  readonly proofExpiresAt?: Date;
}
export interface ApiTokenIssuancePolicyPort {
  /** Composition-bound policy over primary facts. No caller supplied grants.
   *  `at` is the locked transaction's clock sample (K/1 platform lifetime). */
  require(selection: ApiTokenMintSelection, facts: ApiTokenIssuanceFacts, at: Date): void;
}
export interface ApiTokenLockedProof {
  intent: ApiTokenIntentRecord;
  attempt: ApiTokenAttemptRecord;
  provenance: AuthProvenanceRecord;
  facts: ApiTokenIssuanceFacts;
}
/** J/4.3 `purpose = 'action'` proof: the same verified-attempt facts plus the
 *  bound request as read (unlocked) under the D/4 reservation. */
export interface ApiTokenLockedActionProof {
  intent: ApiTokenActionIntentRecord;
  attempt: ApiTokenAttemptRecord;
  provenance: AuthProvenanceRecord;
  facts: ApiTokenIssuanceFacts;
  request: ApiTokenActionRequestRecord;
}
/** The deliberate browser approval (§4.4): the verified flow's exact attempt
 *  binding plus the request named by the route. */
export interface ApiTokenActionApprovalInput {
  readonly expected: ApiTokenAttemptExpectation;
  readonly correlation: string;
  readonly sessionId: string;
  readonly requestId: string;
}
