import { asc, eq, inArray } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import { recordWorkspaceAssetPurge } from "./board-asset.repository";
import { member, organization, session, user } from "../auth-schema";
import { apiTokenAuthProvenance as provenance, apiTokenMintAttempt as attempt, apiTokenMintIntent as intent } from "../app-schema";

/** MED-597 (docs/design/session-revocation-lock-order.md, "Member and
 * organization deletion order"). Every member or organization DELETE first
 * takes, in one short primary transaction, the canonical `lockBinding` prefix
 * it needs: owners (sorted) → organization (organization deletion only) →
 * members (sorted) → the session parents of their token children (sorted,
 * KEY SHARE). Only then does the DELETE run, so its FK cascade into intent,
 * attempt, provenance, token and request rows re-locks rows that no other
 * writer can be holding: every multi-row writer of those children holds the
 * owner first, and a single-session DELETE needs its session FOR UPDATE.
 * No security row is locked or advanced and no global lock is taken. */
export class MembershipChangedError extends Error {
  constructor() { super("Membership changed during ordered deletion"); this.name = "MembershipChangedError"; }
}

type MemberScope = { readonly memberId: string } | { readonly userId: string } | { readonly organizationId: string };

const scopeWhere = (scope: MemberScope) => "memberId" in scope ? eq(member.id, scope.memberId)
  : "userId" in scope ? eq(member.userId, scope.userId) : eq(member.organizationId, scope.organizationId);

/** The same JavaScript sort as `lockAuthSecurityOwners`, the other
 *  multi-owner locker, so two multi-owner transactions agree on order. */
async function lockOwners(db: DbExecutor, ownerIds: readonly string[]): Promise<Set<string>> {
  const locked = new Set<string>();
  for (const ownerId of [...new Set(ownerIds)].sort()) {
    if ((await db.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update"))[0]) locked.add(ownerId);
  }
  return locked;
}

/** KEY SHARE on every session that parents a token child the member cascade
 *  will delete: intent initial, attempt final and provenance candidate
 *  sessions. KEY SHARE blocks a session DELETE (FOR UPDATE) without blocking
 *  Better Auth's session UPDATEs. The child reads need no lock: their only
 *  writers hold the owner, which this transaction already holds. */
export async function lockChildSessionParents(db: DbExecutor, memberIds: readonly string[]): Promise<void> {
  const intents = await db.select({ id: intent.id, sessionId: intent.initialSessionId }).from(intent)
    .where(inArray(intent.memberId, [...memberIds]));
  const attempts = intents.length ? await db.select({ id: attempt.id, sessionId: attempt.finalSessionId }).from(attempt)
    .where(inArray(attempt.intentId, intents.map(row => row.id))) : [];
  const provenances = attempts.length ? await db.select({ sessionId: provenance.candidateSessionId }).from(provenance)
    .where(inArray(provenance.attemptId, attempts.map(row => row.id))) : [];
  const ids = [...new Set([...intents, ...attempts, ...provenances].map(row => row.sessionId).filter((id): id is string => id !== null))];
  if (ids.length) await db.select({ id: session.id }).from(session).where(inArray(session.id, ids)).orderBy(asc(session.id)).for("key share");
}

/** Locks the owner → (organization) → member → session-parent prefix for one
 *  scope and returns the locked member IDs. The owners come from an unlocked
 *  read; a member whose owner this transaction does not hold (it joined after
 *  that read) aborts with `MembershipChangedError`, because taking its owner
 *  now would invert the order. */
async function lockMembers(db: DbExecutor, scope: MemberScope): Promise<string[]> {
  const planned = await db.select({ userId: member.userId }).from(member).where(scopeWhere(scope));
  const owners = await lockOwners(db, [...planned.map(row => row.userId), ...("userId" in scope ? [scope.userId] : [])]);
  // FOR UPDATE, not SHARE: a member INSERT's FK check takes KEY SHARE on the
  // organization, so this freezes the organization's membership from here on.
  if ("organizationId" in scope) {
    await db.select({ id: organization.id }).from(organization).where(eq(organization.id, scope.organizationId)).for("update");
    // The frozen membership is checked BEFORE any member row lock. A late
    // joiner's owner-holding writer (a D/3 reservation, a token insert) can
    // hold its member row and next need KEY SHARE on this organization, so
    // waiting on that row would close a cycle.
    const frozen = await db.select({ userId: member.userId }).from(member).where(scopeWhere(scope));
    if (frozen.some(row => !owners.has(row.userId))) throw new MembershipChangedError();
  }
  const rows = await db.select({ id: member.id, userId: member.userId }).from(member).where(scopeWhere(scope))
    .orderBy(asc(member.id)).for("update");
  // Backstop only: by-member and by-user scopes are frozen by the owner lock,
  // and the organization scope was checked above.
  if (rows.some(row => !owners.has(row.userId))) throw new MembershipChangedError();
  if (rows.length) await lockChildSessionParents(db, rows.map(row => row.id));
  return rows.map(row => row.id);
}

/** Better Auth `deleteMember` (by ID), Better Auth `deleteOrganization`'s
 *  member step (by organization) and Filestor's provisioning rollback (by
 *  user). Deletes exactly the members it locked; the scope is frozen by the
 *  owner lock (member, user) or the organization lock. */
export async function deleteMembersOrdered(db: DbExecutor, scope: MemberScope): Promise<number> {
  const ids = await lockMembers(db, scope);
  if (!ids.length) return 0;
  return (await db.delete(member).where(inArray(member.id, ids)).returning({ id: member.id })).length;
}

/** Better Auth `deleteOrganization`'s final step: the organization DELETE
 *  cascades to its remaining members and, directly, to token and intent rows.
 *  F/2b's token deletion passes `beforeDelete`, which runs after every lock of
 *  this prefix (owners, organization FOR UPDATE, members, session parents) and
 *  before the DELETE; a throw rolls the whole transaction back. Every path
 *  then records the Board image purge for the workspace's prefix. */
export async function deleteOrganizationOrdered(db: DbExecutor, organizationId: string,
  beforeDelete?: (lockedMemberIds: readonly string[]) => Promise<void>): Promise<number> {
  const memberIds = await lockMembers(db, { organizationId });
  if (beforeDelete) await beforeDelete(memberIds);
  // Board images: the owned-prefix purge survives the cascade below.
  await recordWorkspaceAssetPurge(db, organizationId);
  return (await db.delete(organization).where(eq(organization.id, organizationId)).returning({ id: organization.id })).length;
}

/** User DELETE (owner and security row already held by the caller): lock the
 *  user's members, then all of the user's sessions, both sorted FOR UPDATE,
 *  before the cascade. The cascade then never waits on a row after it holds a
 *  token child, whatever order PostgreSQL fires its FK triggers in. */
export async function lockUserDeletionDependents(db: DbExecutor, userId: string): Promise<void> {
  await db.select({ id: member.id }).from(member).where(eq(member.userId, userId)).orderBy(asc(member.id)).for("update");
  await db.select({ id: session.id }).from(session).where(eq(session.userId, userId)).orderBy(asc(session.id)).for("update");
}

/** One short read-committed primary transaction per attempt. A concurrent
 *  join between the unlocked read and the organization lock rolls back and
 *  retries with the new owner set, at most three times. The executor must be
 *  the root pool, never a transaction that already holds locks. */
export async function runOrderedMembershipDeletion<T>(db: DbExecutor, work: (tx: DbExecutor) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(tx => work(tx), { isolationLevel: "read committed" });
    } catch (error) {
      if (!(error instanceof MembershipChangedError) || attempt >= 3) throw error;
    }
  }
}
