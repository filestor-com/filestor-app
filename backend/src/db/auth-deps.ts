import type { BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { withSecurityEpochAdapter } from "../auth/security-epoch-adapter";
import { AuthSecurityMutationService } from "../services/auth-security-mutation.service";
import { InvitationAcceptanceTokenService } from "../services/invitation-acceptance-token.service";
import { InvitationMembershipService } from "../services/invitation-membership.service";
import { PasswordResetRecoveryService } from "../services/password-reset-recovery.service";
import type { PasswordResetRecoveryAuditPort } from "../services/password-reset-recovery-ports";
import { DrizzleAuthSecurityMutationRepository } from "./repositories/auth-security-mutation.repository";
import { DrizzleInvitationAcceptanceTokenRepository } from "./repositories/invitation-acceptance-token.repository";
import { DrizzleInvitationMembershipRepository } from "./repositories/invitation-membership.repository";
import { DrizzlePasswordResetRecoveryUnitOfWork, DrizzlePasswordResetVerificationRepository } from "./repositories/password-reset-recovery.repository";
import type { getDb } from "./database";
import * as schema from "./schema";
import { DrizzleUnitOfWork } from "./unit-of-work";

/** Called only by application/test composition roots, before createAuth. */
export function makeAuthServiceDeps(db: ReturnType<typeof getDb>, audit?: PasswordResetRecoveryAuditPort) {
  return {
    invitationAcceptanceTokens: new InvitationAcceptanceTokenService(new DrizzleInvitationAcceptanceTokenRepository(db)),
    invitationMembership: new InvitationMembershipService(
      new DrizzleUnitOfWork(db, tx => ({ acceptance: new DrizzleInvitationMembershipRepository(tx) }))),
    passwordResetRecovery: new PasswordResetRecoveryService(
      new DrizzlePasswordResetVerificationRepository(db), new DrizzlePasswordResetRecoveryUnitOfWork(db), audit),
    securityDatabase: (options: BetterAuthOptions) => withSecurityEpochAdapter(
      drizzleAdapter(db, { provider: "pg", schema })(options),
      new AuthSecurityMutationService(new DrizzleAuthSecurityMutationRepository(db,
        tx => drizzleAdapter(tx, { provider: "pg", schema })(options))),
    ),
  };
}
