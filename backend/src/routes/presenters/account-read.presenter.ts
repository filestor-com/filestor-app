import type { AccountProfileResponse, LinkedAccountListResponse } from "@filestor/shared/account-reads";
import type { AccountProfileRecord, LinkedAccountRecord } from "../../services/account-read-ports";

/** Field-by-field projection; ban state stays internal to the service. */
export function presentAccountProfile(profile: AccountProfileRecord): AccountProfileResponse {
  return {
    id: profile.id, name: profile.name, email: profile.email, emailVerified: profile.emailVerified,
    image: profile.image, username: profile.username, displayUsername: profile.displayUsername,
    twoFactorEnabled: profile.twoFactorEnabled,
    createdAt: profile.createdAt.toISOString(), updatedAt: profile.updatedAt.toISOString(),
  };
}

/** Mirrors Better Auth list-accounts' scope split (`scope?.split(",") || []`)
 *  while omitting the redundant owner ID and every credential field. */
export function presentLinkedAccounts(accounts: readonly LinkedAccountRecord[]): LinkedAccountListResponse {
  return {
    accounts: accounts.map(account => ({
      id: account.id, providerId: account.providerId, accountId: account.accountId,
      scopes: account.scope === null ? [] : account.scope.split(","),
      createdAt: account.createdAt.toISOString(), updatedAt: account.updatedAt.toISOString(),
    })),
  };
}
