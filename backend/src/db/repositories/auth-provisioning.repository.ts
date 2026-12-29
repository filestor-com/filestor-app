import { and, eq, gt, isNull, sql } from "drizzle-orm";
import {
  account as accountTable,
  invitation as invitationTable,
  session as sessionTable,
  user as userTable,
} from "../auth-schema";
import { invitationAcceptanceToken } from "../app-schema";
import { deleteUserSessionsOrdered, lockAuthSecurityOwners } from "./auth-security-mutation.repository";
import { lockUserDeletionDependents } from "./membership-deletion.repository";
import type { DbExecutor } from "../executor";
import type { AuthProvisioningRepository } from "../../services/signup-ports";

/** Drizzle implementation of AuthProvisioningRepository — Better Auth
 *  user/account/session/invitation writes for setup/invitation/
 *  signup-intent flows (`organization`/`member` rows go through
 *  DrizzleOrganizationRepository). Every
 *  statement moved verbatim from the routes/services it replaces; the
 *  service layer keeps orchestration, hashing, and app-role policy.
 *  Constructed with either the pooled executor or a UnitOfWork-bound
 *  transaction — the code path is identical. */
export class DrizzleAuthProvisioningRepository implements AuthProvisioningRepository {
  constructor(private readonly db: DbExecutor) {}

  async insertUser(row: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    image: string | null;
    appRole: string;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<void> {
    await this.db.insert(userTable).values(row);
  }

  async updateUser(
    id: string,
    patch: {
      emailVerified?: boolean;
      image?: string | null;
      appRole?: string;
      updatedAt: Date;
    },
  ): Promise<void> {
    await this.withOwner(id, tx => tx.update(userTable).set(patch).where(eq(userTable.id, id)).then(() => undefined));
  }

  async markEmailVerifiedByEmail(email: string): Promise<void> {
    const [owner] = await this.db.select({ id: userTable.id }).from(userTable).where(eq(userTable.email, email));
    if (!owner) return;
    await this.withOwner(owner.id, tx => tx.update(userTable).set({ emailVerified: true })
      .where(and(eq(userTable.id, owner.id), eq(userTable.email, email))).then(() => undefined));
  }

  async insertAccount(row: {
    id: string;
    accountId: string;
    providerId: string;
    userId: string;
    password?: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<void> {
    await this.withOwner(row.userId, tx => tx.insert(accountTable).values(row).then(() => undefined));
  }

  async insertSession(row: {
    id: string;
    token: string;
    userId: string;
    activeOrganizationId: string;
    expiresAt: Date;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<void> {
    await this.db.insert(sessionTable).values(row);
  }

  async claimPendingInvitation(claim: {
    invitationId: string;
    email: string;
    organizationId: string;
    role: string | null;
  }): Promise<boolean> {
    // READ COMMITTED: a concurrent cancel or acceptance that commits first is
    // re-evaluated against this WHERE after its row lock is released, so it
    // leaves zero rows here.
    const rows = await this.db
      .update(invitationTable)
      .set({ status: "accepted" })
      .where(and(
        eq(invitationTable.id, claim.invitationId),
        eq(invitationTable.status, "pending"),
        // clock_timestamp(), not now(): now() is fixed at transaction start,
        // and this claim runs late in the transaction and may wait on a lock.
        gt(invitationTable.expiresAt, sql`clock_timestamp()`),
        eq(invitationTable.email, claim.email),
        eq(invitationTable.organizationId, claim.organizationId),
        claim.role === null ? isNull(invitationTable.role) : eq(invitationTable.role, claim.role),
      ))
      .returning({ id: invitationTable.id });
    if (rows.length !== 1) return false;
    await this.db
      .delete(invitationAcceptanceToken)
      .where(eq(invitationAcceptanceToken.invitationId, claim.invitationId));
    return true;
  }

  /** MED-484: the same owner → sorted sessions → DELETE order as every
   *  other same-user bulk session revocation, in its own transaction. The
   *  owner must be that transaction's first lock: never call this from a
   *  UnitOfWork transaction that already holds locks (it would nest). */
  async deleteUserSessions(userId: string): Promise<void> {
    await this.db.transaction(tx => deleteUserSessionsOrdered(tx, userId), { isolationLevel: "read committed" });
  }

  /** MED-597: owner → security (withOwner) → members → sessions, then the
   *  user DELETE and its cascade. */
  async deleteUserIdentity(userId: string): Promise<void> {
    await this.withOwner(userId, async tx => {
      await lockUserDeletionDependents(tx, userId);
      await tx.delete(accountTable).where(eq(accountTable.userId, userId));
      await tx.delete(userTable).where(eq(userTable.id, userId));
    });
  }
  private async withOwner<T>(userId: string, work: (tx: DbExecutor) => Promise<T>): Promise<T | undefined> {
    return this.db.transaction(async tx => {
      if (!await lockAuthSecurityOwners(tx, [userId])) return undefined;
      return work(tx);
    });
  }
}
