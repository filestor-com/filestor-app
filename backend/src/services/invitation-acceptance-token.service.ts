import { createHash, randomBytes } from "node:crypto";
import { INVITATION_ACCEPTANCE_TOKEN_PATTERN } from "@filestor/shared/invitation-acceptance";

/**
 * SEC-02 (docs/design/security-invitation-acceptance-secret.md): the
 * recipient acceptance secret of an invitation.
 *
 * The invitation ID is an administrative row identifier: organization
 * managers read it from Better Auth's invitation lists (MED-601). It is never
 * proof that the caller owns the invited inbox. The only path that treats
 * possession as that proof — `POST /api/accept-invitation`, which creates the
 * invited email's account, marks the address verified and signs it in —
 * therefore requires this separate secret. It is minted when the invitation
 * email is sent, travels only inside the emailed link, is stored as a SHA-256
 * hash, and is retired by the acceptance that uses it.
 */
export interface InvitationAcceptanceTokenPort {
  /** Insert or replace the invitation's token hash (a resend replaces it) and
   *  return the hash it replaced, if any. */
  storeInvitationAcceptanceToken(invitationId: string, tokenHash: string, now: Date): Promise<string | null>;
  /** Whether `tokenHash` is the invitation's current token hash. */
  invitationAcceptanceTokenMatches(invitationId: string, tokenHash: string): Promise<boolean>;
  /** Delete the row only while it still holds `tokenHash`. */
  deleteInvitationAcceptanceToken(invitationId: string, tokenHash: string): Promise<void>;
  /** Swap `expectedHash` back to `replacementHash` only while the row still
   *  holds `expectedHash` (a later resend wins). */
  replaceInvitationAcceptanceToken(invitationId: string, expectedHash: string, replacementHash: string, now: Date): Promise<void>;
}

/** 32 random bytes, base64url — 256 bits (43 characters, the shared
 *  `INVITATION_ACCEPTANCE_TOKEN_PATTERN`). */
const TOKEN_BYTES = 32;

export function hashInvitationAcceptanceToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A secret that matched the invitation's current hash. */
export type VerifiedInvitationAcceptanceToken = { readonly invitationId: string; readonly tokenHash: string };

/** A freshly minted secret for the emailed link, plus the undo for a send
 *  that failed. */
export type IssuedInvitationAcceptanceToken = {
  readonly token: string;
  /** Put the previous link back (or drop the new hash when there was none),
   *  unless a later resend already replaced this one. */
  readonly revert: () => Promise<void>;
};

export class InvitationAcceptanceTokenService {
  constructor(
    private readonly tokens: InvitationAcceptanceTokenPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Mint a fresh secret for `invitationId`, replacing any earlier one. The
   *  caller must not persist or log the secret, and calls `revert` if the
   *  email carrying it could not be sent, so a failed resend does not void a
   *  link the invitee already has. */
  async issue(invitationId: string): Promise<IssuedInvitationAcceptanceToken> {
    const token = randomBytes(TOKEN_BYTES).toString("base64url");
    const tokenHash = hashInvitationAcceptanceToken(token);
    const previous = await this.tokens.storeInvitationAcceptanceToken(invitationId, tokenHash, this.now());
    return {
      token,
      revert: () => previous
        ? this.tokens.replaceInvitationAcceptanceToken(invitationId, tokenHash, previous, this.now())
        : this.tokens.deleteInvitationAcceptanceToken(invitationId, tokenHash),
    };
  }

  /** Check the secret without spending it. Null when it is missing,
   *  malformed (any type or length), wrong, already retired or replaced by
   *  a resend. */
  async verify(invitationId: string, token: unknown): Promise<VerifiedInvitationAcceptanceToken | null> {
    if (typeof token !== "string" || !INVITATION_ACCEPTANCE_TOKEN_PATTERN.test(token)) return null;
    const tokenHash = hashInvitationAcceptanceToken(token);
    return await this.tokens.invitationAcceptanceTokenMatches(invitationId, tokenHash)
      ? { invitationId, tokenHash }
      : null;
  }

  /** Spend the secret after the acceptance it guarded committed. */
  async retire(verified: VerifiedInvitationAcceptanceToken): Promise<void> {
    await this.tokens.deleteInvitationAcceptanceToken(verified.invitationId, verified.tokenHash);
  }
}
