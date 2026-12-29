import { and, count, eq, sql } from "drizzle-orm";
import {
  account as accountTable,
  invitation as invitationTable,
  user as userTable,
  verification as verificationTable,
} from "../auth-schema";
import type { DbExecutor } from "../executor";
import type { AuthReadRepository, AuthUserRow, InvitationRow } from "../../services/auth-read-ports";

/** Drizzle implementation of AuthReadRepository — read-only lookups on
 *  Better Auth's `verification`/`user` tables used to attribute auth
 *  events (reset-password token → userId, 2FA identifier → userId,
 *  email/username → userId on failed sign-in). */
export class DrizzleAuthReadRepository implements AuthReadRepository {
  constructor(private readonly db: DbExecutor) {}

  async verificationValue(identifier: string): Promise<string | null> {
    const row = await this.db
      .select({ value: verificationTable.value })
      .from(verificationTable)
      .where(eq(verificationTable.identifier, identifier))
      .limit(1)
      .then((rows) => rows[0]);
    return row?.value ?? null;
  }

  async findUserIdByEmail(email: string): Promise<string | null> {
    const row = await this.db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.email, email))
      .limit(1)
      .then((rows) => rows[0]);
    return row?.id ?? null;
  }

  async findUserIdByUsername(username: string): Promise<string | null> {
    const row = await this.db
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.username, username))
      .limit(1)
      .then((rows) => rows[0]);
    return row?.id ?? null;
  }

  async findUserEmailById(userId: string): Promise<string | null> {
    const row = await this.db
      .select({ email: userTable.email })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1)
      .then((rows) => rows[0]);
    return row?.email ?? null;
  }

  async findUserByEmail(email: string): Promise<{ id: string; email: string } | null> {
    const row = await this.db
      .select({ id: userTable.id, email: userTable.email })
      .from(userTable)
      .where(eq(userTable.email, email))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async findUserByNormalizedEmail(email: string): Promise<AuthUserRow | null> {
    const row = await this.db
      .select()
      .from(userTable)
      .where(sql`lower(${userTable.email}) = ${email}`)
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async findUserById(userId: string): Promise<AuthUserRow | null> {
    const row = await this.db
      .select()
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async accountExistsByProvider(providerId: string, accountId: string): Promise<boolean> {
    const row = await this.db
      .select({ id: accountTable.id })
      .from(accountTable)
      .where(and(eq(accountTable.providerId, providerId), eq(accountTable.accountId, accountId)))
      .limit(1)
      .then((rows) => rows[0]);
    return row !== undefined;
  }

  async findAccountIdByUserId(userId: string): Promise<string | null> {
    const row = await this.db
      .select({ id: accountTable.id })
      .from(accountTable)
      .where(eq(accountTable.userId, userId))
      .limit(1)
      .then((rows) => rows[0]);
    return row?.id ?? null;
  }

  async findGoogleAccountJoin(googleSub: string): Promise<{
    userId: string;
    email: string;
    banned: boolean | null;
    banExpires: Date | null;
    twoFactorEnabled: boolean | null;
  } | null> {
    const row = await this.db
      .select({
        userId: accountTable.userId,
        email: userTable.email,
        banned: userTable.banned,
        banExpires: userTable.banExpires,
        twoFactorEnabled: userTable.twoFactorEnabled,
      })
      .from(accountTable)
      .innerJoin(userTable, eq(userTable.id, accountTable.userId))
      .where(and(eq(accountTable.providerId, "google"), eq(accountTable.accountId, googleSub)))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async findPendingInvitation(invitationId: string): Promise<InvitationRow | null> {
    const row = await this.db
      .select()
      .from(invitationTable)
      .where(and(eq(invitationTable.id, invitationId), eq(invitationTable.status, "pending")))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async findInvitation(invitationId: string): Promise<InvitationRow | null> {
    const row = await this.db
      .select()
      .from(invitationTable)
      .where(eq(invitationTable.id, invitationId))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async countUsers(): Promise<number> {
    const [row] = await this.db.select({ value: count() }).from(userTable);
    return row?.value ?? 0;
  }
}
