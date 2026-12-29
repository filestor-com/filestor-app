import type { PasswordResetRecoveryRequest } from "@filestor/shared/password-reset-recovery";
import type { UnitOfWork } from "./unit-of-work";

/** J/5 (docs/design/api-token-password-reset-recovery.md). The password hasher
 *  and length bounds Better Auth itself uses for `/reset-password`, supplied
 *  per request by the Better Auth adapter from `ctx.context.password`. */
export interface PasswordResetHasherPort {
  readonly minLength: number;
  readonly maxLength: number;
  hash(password: string): Promise<string>;
  /** Better Auth's own id for a new `account` row (its configured
   *  `generateId`), used only when the user has no credential account. */
  newAccountId(): string;
}

/** Read-only owner resolution before any lock: the user named by the newest
 *  verification row for the identifier, or null. Provisional only; the
 *  transaction re-reads it under the owner lock while consuming. */
export interface PasswordResetVerificationReadPort {
  findResetOwner(identifier: string): Promise<string | null>;
}

export interface ConsumedResetVerification {
  readonly userId: string;
  readonly expiresAt: Date;
}

/** One primary READ COMMITTED transaction whose first lock is the owner:
 *  owner FOR UPDATE → security state FOR UPDATE → verification DELETE →
 *  credential account write → owned token revocation. Every method after
 *  `lockOwner` requires that lock. */
export interface PasswordResetRecoveryTransactionPort {
  /** Owner row, then its security-state row (D/2 order). False when the user
   *  no longer exists. A missing security row throws (fail closed). */
  lockOwner(userId: string): Promise<boolean>;
  /** The locked owner's authoritative security epoch (decimal string). */
  securityEpoch(userId: string): Promise<string>;
  /** Delete every verification row with this identifier and return the newest
   *  one, or null when none remained (already redeemed). */
  consumeVerification(userId: string, identifier: string): Promise<ConsumedResetVerification | null>;
  /** Update the credential account's password, or create the credential
   *  account when none exists (Better Auth `/reset-password` parity). */
  setCredentialPassword(userId: string, passwordHash: string, now: Date, newAccountId: () => string): Promise<void>;
  /** B/2 `revokeAllOwned`: every unrevoked token of the user, any membership,
   *  any expiry. Returns the number of rows revoked by this call. */
  revokeAllOwnedTokens(userId: string, now: Date): Promise<number>;
}
export type PasswordResetRecoveryUnitOfWork = UnitOfWork<{ recovery: PasswordResetRecoveryTransactionPort }>;

/** The only event a reset proof may produce (B/4 account audience, recovery
 *  actor). Emitted after commit, best effort. */
export type PasswordResetRecoveryAuditEvent = { action: "api_token.revoke_all"; outcome: "success"; affectedCount: number };
export interface PasswordResetRecoveryAuditPort {
  bindPasswordResetRecovery(userId: string): (event: PasswordResetRecoveryAuditEvent) => Promise<void>;
}

/** The shared wire body is the use-case input. */
export type PasswordResetRecoveryInput = PasswordResetRecoveryRequest;
export interface PasswordResetRecoveryResult {
  readonly apiTokensRevoked: boolean;
}
