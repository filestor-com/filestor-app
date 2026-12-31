import type { ApiTokenIntentRecord, ApiTokenIntentExpectation, ApiTokenAttemptExpectation } from "./api-token-intent-ports";
import type { ApiTokenIssuanceFacts } from "./api-token-issuance-ports";
import type { AuthProvenanceTransactionPort } from "./api-token-auth-provenance-ports";
import type { UnitOfWork } from "./unit-of-work";
export interface ApiTokenSessionActor { userId: string; sessionId: string; }
/** Signed transport associations, never authentication/proof authority. */
export interface ApiTokenFlowState {
  expected: ApiTokenIntentExpectation | ApiTokenAttemptExpectation;
  phase: "intent" | "oauth" | "mfa" | "verified";
  expiresAt: number;
  finalSessionId?: string;
  /** Classification only, never proof. Keeps a removed bound callback from ordinary fallback. */
  oauthStateHash?: string;
}
export interface ApiTokenManagementReadPort {
  contextFacts(userId: string, organizationId: string): Promise<{
    metadata: string | null; mode: "optional" | "required" | null;
  } | null>;
  memberId(userId: string, organizationId: string): Promise<string | null>;
  /** Includes terminal attempts: a late bound callback must never downgrade to ordinary sign-in. */
  boundOAuthAttempt(stateHash: string): Promise<string | null>;
}
export interface ApiTokenAdmissionTransactionPort extends AuthProvenanceTransactionPort {
  admissionFacts(): Promise<ApiTokenIssuanceFacts | null>;
  /** Primary read under the live initial binding. Does not consume/rearm MFA. */
  pendingMfaChallenge(identifier: string): Promise<{ userId: string; expiresAt: Date } | null>;
}
export type ApiTokenAdmissionUnitOfWork = UnitOfWork<{ intents: ApiTokenAdmissionTransactionPort }>;
export interface ApiTokenFlowResult { intent: ApiTokenIntentRecord; state: ApiTokenFlowState; }
