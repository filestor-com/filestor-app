import type { AccountOrganizationActorPort, AccountOrganizationCallerToken, AccountOrganizationIdentity } from "./account-organization-ports";
import { matchesReadActor, validReadIdentity } from "./principal-read.service";

/** Shared live-actor predicates of the token-native organization adapters
 *  (F/3 and F/2): the same rules J/1 and J/3 apply. They return booleans; each
 *  service maps a failure onto its own `INVALID_API_TOKEN`. */

export const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());

/** Pre-transaction revalidation: a live, non-banned user, then the token's
 *  exact original membership with a recognized role. */
export async function isLiveTokenActor(actors: AccountOrganizationActorPort, identity: AccountOrganizationIdentity, now: Date): Promise<boolean> {
  const user = await actors.readPrincipalUser(identity.userId);
  if (!user || user.id !== identity.userId || !validReadIdentity(user, now)) return false;
  const membership = await actors.readActorMembership({
    userId: identity.userId, organizationId: identity.organizationId, memberId: identity.memberId,
  });
  return !!membership && matchesReadActor({ kind: "apiToken", userId: identity.userId, organizationId: identity.organizationId,
    memberId: identity.memberId, tokenId: identity.tokenId, scopes: [], expiresAt: identity.expiresAt }, membership, identity.organizationId, now);
}

/** The presented token row, read under the owner lock that every management
 *  revocation takes: the exact binding, unrevoked and unexpired at `now`
 *  (a clock read after the lock the decision depends on). */
export function isLiveCallerToken(caller: AccountOrganizationCallerToken | null, identity: AccountOrganizationIdentity, now: Date): boolean {
  return !!caller && caller.id === identity.tokenId && caller.userId === identity.userId && caller.organizationId === identity.organizationId
    && caller.memberId === identity.memberId && caller.revokedAt === null && validDate(caller.expiresAt) && caller.expiresAt > now;
}
