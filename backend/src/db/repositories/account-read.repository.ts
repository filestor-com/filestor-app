import { asc, eq } from "drizzle-orm";
import { account as accountTable, user as userTable } from "../auth-schema";
import type { DbExecutor } from "../executor";
import type { AccountProfileRecord, AccountReadRepositoryPort, LinkedAccountRecord } from "../../services/account-read-ports";

/** J/1 own-account reads. Explicit column projections only: no `role`,
 *  `appRole`, `banReason`, password hash, or provider access/refresh/ID token
 *  (or their expiry) is ever selected, so nothing can be spread into a DTO. */
export class DrizzleAccountReadRepository implements AccountReadRepositoryPort {
  constructor(private readonly db: DbExecutor) {}

  async readAccountProfile(userId: string): Promise<AccountProfileRecord | null> {
    const [row] = await this.db.select({
      id: userTable.id, name: userTable.name, email: userTable.email, emailVerified: userTable.emailVerified,
      image: userTable.image, username: userTable.username, displayUsername: userTable.displayUsername,
      twoFactorEnabled: userTable.twoFactorEnabled, createdAt: userTable.createdAt, updatedAt: userTable.updatedAt,
      banned: userTable.banned, banExpires: userTable.banExpires,
    }).from(userTable).where(eq(userTable.id, userId)).limit(1);
    return row ?? null;
  }

  async listLinkedAccounts(userId: string): Promise<LinkedAccountRecord[]> {
    return this.db.select({
      id: accountTable.id, userId: accountTable.userId, providerId: accountTable.providerId,
      accountId: accountTable.accountId, scope: accountTable.scope,
      createdAt: accountTable.createdAt, updatedAt: accountTable.updatedAt,
    }).from(accountTable).where(eq(accountTable.userId, userId))
      .orderBy(asc(accountTable.createdAt), asc(accountTable.id));
  }
}
