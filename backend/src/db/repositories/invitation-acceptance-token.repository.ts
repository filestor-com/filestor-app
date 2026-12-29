import { and, eq } from "drizzle-orm";
import { invitationAcceptanceToken } from "../app-schema";
import type { DbExecutor } from "../executor";
import type { InvitationAcceptanceTokenPort } from "../../services/invitation-acceptance-token.service";

/** Drizzle adapter for the SEC-02 invitation acceptance secret (migration
 *  0057). Stores only hashes; the service owns generation and hashing. */
export class DrizzleInvitationAcceptanceTokenRepository implements InvitationAcceptanceTokenPort {
  constructor(private readonly db: DbExecutor) {}

  async storeInvitationAcceptanceToken(invitationId: string, tokenHash: string, now: Date): Promise<string | null> {
    return this.db.transaction(async (tx) => {
      const [previous] = await tx
        .select({ tokenHash: invitationAcceptanceToken.tokenHash })
        .from(invitationAcceptanceToken)
        .where(eq(invitationAcceptanceToken.invitationId, invitationId))
        .for("update");
      await tx
        .insert(invitationAcceptanceToken)
        .values({ invitationId, tokenHash, createdAt: now })
        .onConflictDoUpdate({
          target: invitationAcceptanceToken.invitationId,
          set: { tokenHash, createdAt: now },
        });
      return previous?.tokenHash ?? null;
    });
  }

  async invitationAcceptanceTokenMatches(invitationId: string, tokenHash: string): Promise<boolean> {
    const rows = await this.db
      .select({ invitationId: invitationAcceptanceToken.invitationId })
      .from(invitationAcceptanceToken)
      .where(and(
        eq(invitationAcceptanceToken.invitationId, invitationId),
        eq(invitationAcceptanceToken.tokenHash, tokenHash),
      ))
      .limit(1);
    return rows.length === 1;
  }

  async deleteInvitationAcceptanceToken(invitationId: string, tokenHash: string): Promise<void> {
    await this.db
      .delete(invitationAcceptanceToken)
      .where(and(
        eq(invitationAcceptanceToken.invitationId, invitationId),
        eq(invitationAcceptanceToken.tokenHash, tokenHash),
      ));
  }

  async replaceInvitationAcceptanceToken(invitationId: string, expectedHash: string, replacementHash: string, now: Date): Promise<void> {
    await this.db
      .update(invitationAcceptanceToken)
      .set({ tokenHash: replacementHash, createdAt: now })
      .where(and(
        eq(invitationAcceptanceToken.invitationId, invitationId),
        eq(invitationAcceptanceToken.tokenHash, expectedHash),
      ));
  }
}
