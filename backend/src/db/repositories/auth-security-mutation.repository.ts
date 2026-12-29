import { and, asc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import type { DBAdapter } from "better-auth/adapters";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import type { DbExecutor } from "../executor";
import { account, organization, session, twoFactor, user } from "../auth-schema";
import { apiTokenSecurityState } from "../app-schema";
import type { AuthSecurityInput, AuthSecurityMutationPlan, AuthSecurityMutationPort } from "../../services/auth-security-mutation-ports";
import { deleteMembersOrdered, deleteOrganizationOrdered, lockUserDeletionDependents, runOrderedMembershipDeletion } from "./membership-deletion.repository";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

/** Shared mechanical ordering for all supported auth/security writers. The
 * caller must supply its transaction, before locking any dependent row. */
export async function lockAuthSecurityOwners(db: DbExecutor, ownerIds: readonly string[]): Promise<boolean> {
  const owners = [...new Set(ownerIds)].sort();
  // Acquire ALL owners before ANY security row (also covers reassignment).
  for (const ownerId of owners) {
    if (!(await db.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update"))[0]) return false;
  }
  for (const ownerId of owners) {
    if (!(await db.select({ id: apiTokenSecurityState.userId }).from(apiTokenSecurityState)
      .where(eq(apiTokenSecurityState.userId, ownerId)).for("update"))[0]) throw new Error("Authentication security state unavailable");
  }
  return true;
}

/** MED-484 mechanical order for every same-user bulk session DELETE; the
 * caller supplies its transaction. Owner FOR UPDATE is the first lock D/3/D/4
 * `lockBinding` and J/4.1 cleanup take, so a reservation and a revocation
 * serialize there before either touches a session row; the sorted session
 * FOR UPDATE then matches the reservations' session order. Holding owner FOR
 * UPDATE blocks a concurrent session INSERT for this user (its FK check needs
 * KEY SHARE), so the DELETE removes exactly the rows locked here. The
 * security row is neither locked nor advanced: sessions have no epoch. */
export async function deleteUserSessionsOrdered(db: DbExecutor, userId: string): Promise<number> {
  const [owner] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
  if (!owner) return 0; // session.user_id is a NOT NULL cascading FK: no owner, no sessions.
  await db.select({ id: session.id }).from(session).where(eq(session.userId, userId)).orderBy(asc(session.id)).for("update");
  return (await db.delete(session).where(eq(session.userId, userId)).returning({ id: session.id })).length;
}

/** J/2 (docs/design/api-token-own-sessions.md) single sign-out in MED-484's
 * order: owner FOR UPDATE, then the one target row FOR UPDATE, then its
 * DELETE (and FK cascade). Only a session the user can see in the J/2 list
 * qualifies: this user's, not an impersonation session, unexpired at `now`.
 * Resolves to whether that row was deleted. */
export async function deleteVisibleUserSessionOrdered(db: DbExecutor, userId: string, sessionId: string, now: Date): Promise<boolean> {
  const [owner] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
  if (!owner) return false;
  const [target] = await db.select({ id: session.id }).from(session).where(and(eq(session.id, sessionId), eq(session.userId, userId),
    isNull(session.impersonatedBy), gt(session.expiresAt, now))).for("update");
  if (!target) return false;
  return (await db.delete(session).where(and(eq(session.id, sessionId), eq(session.userId, userId))).returning({ id: session.id })).length === 1;
}

/** J/2 revoke-others in MED-484's order: owner FOR UPDATE, then EVERY session
 * of the user in id order FOR UPDATE (the reservations' session order), then
 * the kept row must be among them and visible (not impersonation, unexpired
 * at `now`), then one DELETE of every other row of the user. As in the
 * revoke-all helper above, the owner lock blocks new sessions, so exactly the
 * locked rows minus the kept one are deleted. Resolves to the deleted count,
 * or null with nothing deleted when the kept session is not visible. */
export async function deleteUserSessionsExceptOrdered(db: DbExecutor, userId: string, keepId: string, now: Date): Promise<number | null> {
  const [owner] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
  if (!owner) return null;
  const locked = await db.select({ id: session.id, expiresAt: session.expiresAt, impersonatedBy: session.impersonatedBy })
    .from(session).where(eq(session.userId, userId)).orderBy(asc(session.id)).for("update");
  const kept = locked.find(row => row.id === keepId);
  if (!kept || kept.impersonatedBy !== null || !(kept.expiresAt > now)) return null;
  return (await db.delete(session).where(and(eq(session.userId, userId), ne(session.id, keepId))).returning({ id: session.id })).length;
}

/** Only DB work executes inside this transaction. The injected factory binds
 * the actual pinned Drizzle adapter to the same connection, without hooks. */
export class DrizzleAuthSecurityMutationRepository implements AuthSecurityMutationPort {
  constructor(private readonly db: AppDb, private readonly adapterFor: (tx: Transaction) => DBAdapter) {}

  execute(plan: AuthSecurityMutationPlan, input: AuthSecurityInput): Promise<unknown> {
    return this.db.transaction(async tx => {
      const before = await this.ownerFor(tx, plan);
      if (before === undefined) return this.absent(plan);
      const owners = [before, plan.newOwnerId].filter((value): value is string => value !== null);
      if (!await lockAuthSecurityOwners(tx, owners)) return this.absent(plan);
      // Resolve-before-lock is never authoritative. Recheck after sorted locks;
      // a concurrent owner/identity change fails closed instead of chasing it.
      if (await this.ownerFor(tx, plan) !== before) throw new Error("Authentication security state changed");
      // MED-597: a user DELETE cascades to members and sessions; lock both,
      // sorted, before the cascade reaches any token child.
      if (plan.model === "user" && (plan.action === "delete" || plan.action === "deleteMany")) await lockUserDeletionDependents(tx, before!);
      const adapter = this.adapterFor(tx);
      if (plan.backupConsumption) {
        const { factorId, previousValue, nextValue } = plan.backupConsumption;
        const result = await tx.execute<{ consumed: boolean }>(sql`SELECT public.filestor_consume_backup_codes(${factorId}, ${previousValue}, ${nextValue}) AS consumed`);
        if (result.rows[0]?.consumed !== true) return null;
        // Preserve the adapter's full transformed return contract, still under
        // these locks; the service never interprets or copies factor material.
        return adapter.findOne({ model: "twoFactor", where: [{ field: "id", value: factorId }] });
      }
      const method = adapter[plan.action] as (args: never) => Promise<unknown>;
      return method.call(adapter, input as never);
    }, { isolationLevel: "read committed" });
  }

  updateSessionOrganization(selector: { field: 'id' | 'token'; value: string }, organizationId: string | null, input: AuthSecurityInput): Promise<unknown> {
    return this.db.transaction(async tx => {
      const where = eq(selector.field === 'id' ? session.id : session.token, selector.value);
      const [before] = await tx.select({ id: session.id, userId: session.userId }).from(session).where(where);
      if (!before) throw new Error('Session unavailable');
      await tx.select({ id: user.id }).from(user).where(eq(user.id, before.userId)).for('update');
      // Freeze the referenced organization before the session row, matching
      // deletion's owner → organization → session order. This is a persistence
      // constraint, not a replacement for Better Auth's membership permission.
      if (organizationId !== null && !(await tx.select({ id: organization.id }).from(organization)
        .where(eq(organization.id, organizationId)).for('key share'))[0]) throw new Error('Organization unavailable');
      const [current] = await tx.select({ id: session.id, userId: session.userId }).from(session).where(where).for('update');
      if (!current || current.id !== before.id || current.userId !== before.userId) throw new Error('Session changed');
      return this.adapterFor(tx).update(input as never);
    }, { isolationLevel: 'read committed' });
  }

  deleteUserSessions(userId: string): Promise<number> {
    return this.db.transaction(tx => deleteUserSessionsOrdered(tx, userId), { isolationLevel: "read committed" });
  }

  deleteMember(memberId: string): Promise<number> {
    return runOrderedMembershipDeletion(this.db, tx => deleteMembersOrdered(tx, { memberId }));
  }

  deleteOrganizationMembers(organizationId: string): Promise<number> {
    return runOrderedMembershipDeletion(this.db, tx => deleteMembersOrdered(tx, { organizationId }));
  }

  deleteOrganization(organizationId: string): Promise<number> {
    return runOrderedMembershipDeletion(this.db, tx => deleteOrganizationOrdered(tx, organizationId));
  }

  private async ownerFor(db: DbExecutor, plan: AuthSecurityMutationPlan): Promise<string | null | undefined> {
    if (plan.action === "create") return plan.model === "user" ? null : plan.newOwnerId!;
    const selector = plan.selector!;
    if (selector.field === "userId" || (plan.model === "user" && selector.field === "id")) return selector.value;
    if (plan.model === "user") {
      return (await db.select({ id: user.id }).from(user).where(eq(user.email, selector.value)).limit(1))[0]?.id;
    }
    const table = plan.model === "account" ? account : twoFactor;
    return (await db.select({ id: table.userId }).from(table).where(eq(table.id, selector.value)).limit(1))[0]?.id;
  }
  private absent(plan: AuthSecurityMutationPlan): unknown {
    return plan.action === "delete" ? undefined : ["updateMany", "deleteMany"].includes(plan.action) ? 0 : null;
  }
}

/** Maintenance-only raw ciphertext access, never consumed by token services.
 * Freeze row/owner identities before locks; never introduce a new unlocked
 * owner by rescanning after another write in the transaction. */
export async function lockAuthFactorRows(db: DbExecutor, factorId?: string): Promise<Array<{ id: string; user_id: string; secret: string; backup_codes: string }>> {
  const targets = await db.select({ id: twoFactor.id, userId: twoFactor.userId }).from(twoFactor)
    .where(factorId === undefined ? undefined : eq(twoFactor.id, factorId));
  if (!await lockAuthSecurityOwners(db, targets.map(row => row.userId))) throw new Error("Authentication security state changed");
  const result: Array<{ id: string; user_id: string; secret: string; backup_codes: string }> = [];
  for (const target of targets) {
    const rows = await db.execute<{ id: string; user_id: string; secret: string; backup_codes: string }>(
      sql`SELECT id, user_id, secret, backup_codes FROM two_factor WHERE id = ${target.id} AND user_id = ${target.userId}`);
    if (!rows.rows.length) {
      // Do not confuse a deleted row with a live row now owned elsewhere.
      // This metadata-only read acquires no new owner/child lock. A moved
      // survivor aborts the caller's transaction; retry must start afresh.
      const [survivor] = await db.select({ id: twoFactor.id }).from(twoFactor).where(eq(twoFactor.id, target.id)).limit(1);
      if (survivor) throw new Error("Secret maintenance incomplete: factor ownership changed; retry before retiring previous data keys.");
    }
    result.push(...rows.rows);
  }
  return result;
}
