import type { ApiTokenAttemptExpectation, ApiTokenIntentTransactionPort } from "./api-token-intent-ports";
import type { UnitOfWork } from "./unit-of-work";

export type AuthProvenancePhase = "first_claimed" | "oauth_ready" | "oauth_claimed" | "mfa_ready" | "mfa_claimed" | "complete";
/** Internal, ephemeral associations, not final authentication or mint authority. */
export interface AuthProvenanceRecord {
  attemptId: string; phase: AuthProvenancePhase; version: number;
  googleIdentityHash: string | null;
  oauthStateHash: string | null; oauthNonceHash: string | null; oauthPkceHash: string | null;
  mfaInvocationId: string | null;
  candidateSessionId: string | null; challengeConsumedAt: Date | null;
  factorMethod: "totp" | "backup" | null;
}
/** Internal admission selector; D5 must present explicit choice for multiple links. */
export interface AuthProvenanceSelection { googleAccountRowId?: string; }
export interface AuthProvenanceIdentity { mfaRequired: boolean; hasCredential: boolean; googleAccountId: string | null; }
export interface AuthProvenanceTransactionPort extends ApiTokenIntentTransactionPort {
  /** Read only after lockBinding; does not expose password/factor/provider tokens. */
  authIdentity(userId: string, googleAccountRowId?: string): Promise<AuthProvenanceIdentity | null>;
  insertProvenance(row: AuthProvenanceRecord): Promise<void>;
  findProvenance(attemptId: string): Promise<AuthProvenanceRecord | null>;
  saveProvenance(previous: AuthProvenanceRecord, next: AuthProvenanceRecord): Promise<boolean>;
}
export type AuthProvenanceUnitOfWork = UnitOfWork<{ intents: AuthProvenanceTransactionPort }>;
export interface AuthProvenanceTicket {
  expected: ApiTokenAttemptExpectation;
  invocationId: string;
  /** Exact persisted attempt deadline; phase changes must not restart it. */
  pendingExpiresAt: Date;
  mfaRequired: boolean;
  firstFactor: "email" | "username" | "google";
  provenance: AuthProvenanceRecord;
}
export interface AuthProvenanceDigestPort { hash(kind: "state" | "nonce" | "pkce" | "identity" | "challenge", value: string): string; }
