import type {
  PasswordResetHasherPort, PasswordResetRecoveryAuditPort, PasswordResetRecoveryInput, PasswordResetRecoveryResult,
  PasswordResetRecoveryUnitOfWork, PasswordResetVerificationReadPort,
} from "./password-reset-recovery-ports";

import type { PasswordResetRecoveryErrorCode } from "@filestor/shared/password-reset-recovery";

export type { PasswordResetRecoveryErrorCode };

/** Messages for the three upstream codes are Better Auth 1.6.22's own
 *  (`BASE_ERROR_CODES`), so a client sees the same body from either endpoint. */
const MESSAGES: Record<PasswordResetRecoveryErrorCode, string> = {
  PASSWORD_RESET_INVALID_INPUT: "Invalid password reset request",
  INVALID_TOKEN: "Invalid token",
  PASSWORD_TOO_SHORT: "Password too short",
  PASSWORD_TOO_LONG: "Password too long",
  PASSWORD_RESET_UNAVAILABLE: "Password reset could not be completed",
};

export class PasswordResetRecoveryError extends Error {
  constructor(readonly code: PasswordResetRecoveryErrorCode) {
    super(MESSAGES[code]);
    this.name = "PasswordResetRecoveryError";
  }
}

/** Better Auth stores reset verifications as `reset-password:<token>`
 *  (`api/routes/password.mjs`). Its tokens are 24 characters; anything over
 *  this bound cannot name a row and is refused without a lookup. */
const RESET_IDENTIFIER_PREFIX = "reset-password:";
const MAX_TOKEN_LENGTH = 256;

type Outcome = { kind: "invalid" } | { kind: "expired" } | { kind: "reset"; revoked: number | null };

/** J/5 explicit password-reset recovery
 *  (docs/design/api-token-password-reset-recovery.md). Consumes the one-use
 *  reset capability, sets the credential password (the D/2 trigger advances
 *  the security epoch) and, only when selected, revokes every token the user
 *  owns, all in ONE owner-first transaction. Nothing is reported, and no
 *  event is emitted, before that transaction commits. It never creates a
 *  session, token, receipt or proof, and the user is only ever the one the
 *  consumed verification names. */
export class PasswordResetRecoveryService {
  constructor(
    private readonly reads: PasswordResetVerificationReadPort,
    private readonly transactions: PasswordResetRecoveryUnitOfWork,
    private readonly audit?: PasswordResetRecoveryAuditPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async reset(input: PasswordResetRecoveryInput, hasher: PasswordResetHasherPort): Promise<PasswordResetRecoveryResult> {
    if (!input || typeof input.token !== "string" || typeof input.newPassword !== "string" || typeof input.revokeAllApiTokens !== "boolean") {
      throw new PasswordResetRecoveryError("PASSWORD_RESET_INVALID_INPUT");
    }
    const { token, newPassword, revokeAllApiTokens } = input;
    // Upstream order: a missing token first, then the length bounds, all
    // before the verification is read or consumed.
    if (token.length === 0) throw new PasswordResetRecoveryError("INVALID_TOKEN");
    if (newPassword.length < hasher.minLength) throw new PasswordResetRecoveryError("PASSWORD_TOO_SHORT");
    if (newPassword.length > hasher.maxLength) throw new PasswordResetRecoveryError("PASSWORD_TOO_LONG");
    // An overlong token cannot name a row; refused like an unknown one, after
    // the bounds (as upstream would), without a lookup.
    if (token.length > MAX_TOKEN_LENGTH) throw new PasswordResetRecoveryError("INVALID_TOKEN");
    const identifier = RESET_IDENTIFIER_PREFIX + token;

    let outcome: Outcome; let userId: string;
    try {
      const owner = await this.reads.findResetOwner(identifier);
      if (!owner) throw new PasswordResetRecoveryError("INVALID_TOKEN");
      userId = owner;
      // Hashing (scrypt) happens before the transaction: no lock is held
      // during it, and an unknown token never costs a hash.
      const passwordHash = await hasher.hash(newPassword);
      outcome = await this.transactions.run(async ({ recovery }): Promise<Outcome> => {
        if (!await recovery.lockOwner(owner)) return { kind: "invalid" };
        // Read after the owner lock, so a wait on it never makes expiry or
        // revocation time stale.
        const now = this.clock();
        const before = BigInt(await recovery.securityEpoch(owner));
        const consumed = await recovery.consumeVerification(owner, identifier);
        if (!consumed) return { kind: "invalid" };
        // The pre-lock read is provisional. A row naming anyone else aborts
        // the whole transaction, consumption included.
        if (consumed.userId !== owner) throw new PasswordResetRecoveryError("INVALID_TOKEN");
        // Upstream parity: an expired row is consumed and refused. Only that
        // deletion commits; nothing else is touched.
        if (!(consumed.expiresAt.getTime() >= now.getTime())) return { kind: "expired" };
        await recovery.setCredentialPassword(owner, passwordHash, now, () => hasher.newAccountId());
        const revoked = revokeAllApiTokens ? await recovery.revokeAllOwnedTokens(owner, now) : null;
        // The commit must carry the epoch transition, not assume it: abort
        // unless the credential write advanced it inside this transaction.
        if (!(BigInt(await recovery.securityEpoch(owner)) > before)) throw new Error("Security epoch did not advance");
        return { kind: "reset", revoked };
      });
    } catch (error) {
      if (error instanceof PasswordResetRecoveryError) throw error;
      // A fresh error with no driver text or cause. Nothing committed, unless
      // the failure was a lost COMMIT acknowledgement (outcome unknown).
      throw new PasswordResetRecoveryError("PASSWORD_RESET_UNAVAILABLE");
    }
    if (outcome.kind !== "reset") throw new PasswordResetRecoveryError("INVALID_TOKEN");
    // Only after the transaction promise resolved, i.e. after COMMIT.
    if (outcome.revoked !== null) this.emit(userId, outcome.revoked);
    return { apiTokensRevoked: outcome.revoked !== null };
  }

  private emit(userId: string, affectedCount: number): void {
    if (!this.audit) return;
    try {
      void this.audit.bindPasswordResetRecovery(userId)({ action: "api_token.revoke_all", outcome: "success", affectedCount }).catch(() => {});
    } catch { /* best effort: an audit failure never reverses a committed recovery */ }
  }

  private clock(): Date {
    const value = this.now();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error("Invalid clock");
    return value;
  }
}
