import type { AccountActorPort, AccountProfileRecord, AccountReadRepositoryPort, LinkedAccountRecord } from "./account-read-ports";
import type { PrincipalReadIdentity } from "./principal-read-ports";
import { matchesReadActor, validReadIdentity } from "./principal-read.service";

export type AccountReadErrorCode = "UNAUTHORIZED" | "INVALID_API_TOKEN" | "ACCOUNT_READ_UNAVAILABLE";
export class AccountReadError extends Error {
  constructor(readonly code: AccountReadErrorCode) {
    super({ UNAUTHORIZED: "Authentication required", INVALID_API_TOKEN: "Invalid API token",
      ACCOUNT_READ_UNAVAILABLE: "Account read is temporarily unavailable" }[code]);
    this.name = "AccountReadError";
  }
}

/** J/1 own-account metadata. The only target is the authenticated user; there
 * is no user selector. A PAT additionally needs its exact issuing membership
 * at this decision point, because every grant (including account grants) ends
 * with that membership. Read-only: no audit, session, provider or account write. */
export class AccountReadService {
  constructor(
    private readonly repo: AccountReadRepositoryPort,
    private readonly actors: AccountActorPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  profile(identity: PrincipalReadIdentity): Promise<AccountProfileRecord> {
    return this.read(async () => {
      // Revalidate before the read: an invalidated token never reaches the profile query.
      await this.requireActor(identity, await this.actors.readPrincipalUser(identity.userId));
      const profile = await this.repo.readAccountProfile(identity.userId);
      // The row can change between the check and the read; recheck the read row itself.
      if (!profile || profile.id !== identity.userId || !validReadIdentity(profile, this.now())) {
        throw new AccountReadError(identity.kind === "apiToken" ? "INVALID_API_TOKEN" : "UNAUTHORIZED");
      }
      return profile;
    });
  }

  linkedAccounts(identity: PrincipalReadIdentity): Promise<LinkedAccountRecord[]> {
    return this.read(async () => {
      await this.requireActor(identity, await this.actors.readPrincipalUser(identity.userId));
      // Repository predicates are not authority on their own: recheck ownership.
      return (await this.repo.listLinkedAccounts(identity.userId)).filter(account => account.userId === identity.userId);
    });
  }

  private async requireActor(identity: PrincipalReadIdentity, user: { id: string; banned: boolean | null; banExpires: Date | null } | null) {
    const invalid = identity.kind === "apiToken" ? "INVALID_API_TOKEN" : "UNAUTHORIZED";
    if (!user || user.id !== identity.userId || !validReadIdentity(user, this.now())) throw new AccountReadError(invalid);
    if (identity.kind !== "apiToken") return;
    const membership = await this.actors.readActorMembership({
      userId: identity.userId, organizationId: identity.organizationId, memberId: identity.memberId,
    });
    if (!membership || !matchesReadActor(identity, membership, identity.organizationId, this.now())) {
      throw new AccountReadError("INVALID_API_TOKEN");
    }
  }

  private async read<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
      // Fresh error objects: no driver message, cause or parameters escape.
      if (error instanceof AccountReadError) throw new AccountReadError(error.code);
      throw new AccountReadError("ACCOUNT_READ_UNAVAILABLE");
    }
  }
}
