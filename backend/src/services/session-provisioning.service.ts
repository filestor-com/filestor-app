import type { SignupDeps } from "./signup-ports";

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function sessionInsertValues(params: {
  token: string;
  userId: string;
  organizationId: string;
  now: Date;
}) {
  return {
    id: crypto.randomUUID(),
    token: params.token,
    userId: params.userId,
    activeOrganizationId: params.organizationId,
    expiresAt: new Date(params.now.getTime() + SESSION_TTL_MS),
    createdAt: params.now,
    updatedAt: params.now,
  };
}

// Compatibility export for existing session provisioning consumers.
export { isActiveBan } from "./identity-policy";

type ProvisioningDeps = Pick<SignupDeps, "provisioning">;
type RollbackDeps = Pick<SignupDeps, "provisioning" | "orgs">;

/** `UPDATE user SET emailVerified = true WHERE email = ?` — the field
 *  Better Auth's updateUser API doesn't expose. Setup and invitation
 *  delivery both prove ownership of the address, so the flag is set
 *  directly after `signUpEmail` succeeds. */
export async function markUserEmailVerified(
  deps: ProvisioningDeps,
  email: string,
): Promise<void> {
  await deps.provisioning.markEmailVerifiedByEmail(email);
}

/** Delete a user and all related records to roll back a partial multi-step
 *  flow. Foreign key cascades handle session/account/member, but we delete
 *  explicitly for clarity and to avoid relying on cascade ordering:
 *  session → member → account → user. `member` rows belong to the org
 *  aggregate, so that step goes through the org repository.
 *  (Was `utils/rollback.ts`'s `deleteUser` — moved behind the
 *  provisioning port so utility code stays persistence-free.) */
export async function rollbackProvisionedUser(
  deps: RollbackDeps,
  userId: string,
): Promise<void> {
  await deps.provisioning.deleteUserSessions(userId);
  await deps.orgs.deleteMembershipsForUser(userId);
  await deps.provisioning.deleteUserIdentity(userId);
}

/** Adapter-owned delivery capability. Use cases may carry it, never inspect transport data. */
export interface PreparedSession { readonly kind: "prepared-session" }
export interface SessionDeliveryPort {
  prepare(token: string): Promise<PreparedSession>;
}
