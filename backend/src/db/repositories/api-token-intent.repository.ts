import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { apiTokenActionRequest as actionRequest, apiTokenMintAttempt as attempt, apiTokenMintIntent as intent, apiTokenSecurityState, userApiToken } from "../app-schema";
import { organization, session } from "../auth-schema";
import { DrizzleApiTokenTransactionRepository } from "./api-token.repository";
import { lockAuthSecurityOwners } from "./auth-security-mutation.repository";
import type { ApiTokenBinding } from "../../services/api-token-lifecycle-ports";
import type {
  ApiTokenActionIntentRecord, ApiTokenAttemptExpectation, ApiTokenAttemptRecord, ApiTokenAttemptState,
  ApiTokenIntentExpectation, ApiTokenIntentRecord, ApiTokenIntentTransactionPort,
  ApiTokenIntentUnitOfWork, ApiTokenTerminalState,
} from "../../services/api-token-intent-ports";
import type { ApiTokenActionExpectation, ApiTokenActionRequestRecord, ApiTokenActionTokenFacts } from "../../services/api-token-action-proof-ports";
import { DrizzleApiTokenActionRequestRepository } from "./api-token-action-proof.repository";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];
type Binding = ApiTokenBinding & { initialSessionId: string };
type LockBinding = Binding & { finalSessionId?: string };
const active: ApiTokenAttemptState[] = ["pending", "first_factor_complete", "challenge_bound", "verified"];
const record = (row: typeof attempt.$inferSelect): ApiTokenAttemptRecord => ({ ...row, securityEpoch: row.securityEpoch.toString() });
/** Mint record in D/1's exact shape (no J/4 columns); null for any other row.
 * J/4.3 action rows are read through `actionRecord` and the action methods. */
function mintRecord(row: typeof intent.$inferSelect): ApiTokenIntentRecord | null {
  const { purpose, actionRequestId, name, scopes, expiresAt, ...rest } = row;
  if (purpose !== "mint" || actionRequestId !== null || name === null || scopes === null || expiresAt === null) return null;
  return { ...rest, name, scopes, expiresAt };
}
/** J/4.3 approval intent: no mint selection, exactly one bound request. */
function actionRecord(row: typeof intent.$inferSelect): ApiTokenActionIntentRecord | null {
  const { purpose, actionRequestId, name, scopes, expiresAt, ...rest } = row;
  if (purpose !== "action" || actionRequestId === null || name !== null || scopes !== null || expiresAt !== null) return null;
  return { ...rest, purpose, actionRequestId };
}
const actionRequestRecord = (row: typeof actionRequest.$inferSelect): ApiTokenActionRequestRecord =>
  ({ ...row, securityEpoch: row.securityEpoch === null ? null : row.securityEpoch.toString() });
const timestamp = (date: Date) => sql`${date.toISOString()}::timestamptz`;
const terminalTime = (date: Date) => sql<Date>`greatest(${attempt.createdAt}, ${attempt.firstFactorCompletedAt},
  ${attempt.challengeBoundAt}, ${attempt.challengeConsumedAt}, ${attempt.authenticatedAt}, ${timestamp(date)})`;
const attemptDeadline = () => sql`CASE WHEN ${attempt.state} = 'verified' THEN ${attempt.proofExpiresAt} ELSE ${attempt.pendingExpiresAt} END`;

/** Mechanical CAS persistence with primary epoch consistency. This does not
 * establish factor/session proof, authorize scope or issue a token. D/3–D/4
 * must use this same transaction after provenance checks, never a nested UoW. */
export class DrizzleApiTokenIntentTransactionRepository implements ApiTokenIntentTransactionPort {
  readonly #locks: DrizzleApiTokenTransactionRepository;
  #binding: Binding | null = null;
  #finalSessionId: string | undefined;
  constructor(private readonly db: Transaction, private readonly reservation: "provenance" | "issuance" = "provenance") { this.#locks = new DrizzleApiTokenTransactionRepository(db); }

  async lockBinding(binding: LockBinding, now: Date): Promise<boolean> {
    if (this.#binding) {
      if (!this.matches(binding) || binding.finalSessionId !== this.#finalSessionId) throw new Error("API token intent lock order violation");
    }
    if (binding.finalSessionId !== undefined && (!binding.finalSessionId || binding.finalSessionId === binding.initialSessionId)) {
      throw new Error("Distinct final session binding required");
    }
    if (!await this.#locks.lockOwner(binding.userId)) return false;
    if (!await lockAuthSecurityOwners(this.db, [binding.userId])) return false;
    // D/4 freezes the exact billing row BEFORE member: org deletion reserves
    // organization then cascades to member. Mode is constructor-fixed, never
    // upgraded after a transaction already owns member/session/intent locks.
    if (this.reservation === "issuance") {
      const [org] = await this.db.select({ id: organization.id }).from(organization)
        .where(eq(organization.id, binding.organizationId)).for("share");
      if (!org) return false;
    }
    if (!await this.#locks.lockMembership(binding)) return false;
    // Reserve both exact same-user FK parents before ANY intent/attempt lock.
    // The final session can also own another intent, so reserving it only
    // immediately before UPDATE attempt still leaves a cascade lock cycle.
    const ids = binding.finalSessionId ? [binding.initialSessionId, binding.finalSessionId] : [binding.initialSessionId];
    const rows = await this.db.select({ id: session.id, expiresAt: session.expiresAt, impersonatedBy: session.impersonatedBy })
      .from(session).where(and(eq(session.userId, binding.userId), inArray(session.id, ids)))
      .orderBy(asc(session.id)).for(this.reservation === "issuance" ? "update" : "key share");
    const initial = rows.find(row => row.id === binding.initialSessionId);
    if (rows.length !== ids.length || !initial || !(initial.expiresAt > now) || initial.impersonatedBy !== null) return false;
    // Final-session liveness, non-impersonation and actual auth provenance
    // remain D/3–D/4 checks; this reservation proves same-user association only.
    this.#binding = { ...binding };
    this.#finalSessionId = binding.finalSessionId;
    return true;
  }

  async lockedSecurityEpoch(): Promise<string> {
    if (!this.#binding) throw new Error("API token intent binding lock required");
    const [state] = await this.db.select({ epoch: apiTokenSecurityState.epoch }).from(apiTokenSecurityState)
      .where(eq(apiTokenSecurityState.userId, this.#binding.userId));
    if (!state || state.epoch < 0n) throw new Error("Issuance security state unavailable");
    return state.epoch.toString();
  }

  async replaceIntent(row: ApiTokenIntentRecord): Promise<void> {
    this.requireBinding(row);
    if (row.state !== "active" || row.version !== 0) throw new Error("New intent state required");
    await this.supersedeSessionIntents(row);
    await this.db.insert(intent).values({ ...row, scopes: [...row.scopes] });
  }

  private async supersedeSessionIntents(row: { userId: string; initialSessionId: string; createdAt: Date }): Promise<void> {
    // The owning-user lock serializes replicas even when an initial session
    // has no intent yet. Partial indexes are independent database backstops.
    const previous = await this.db.select({ id: intent.id, version: intent.version }).from(intent).where(and(
      eq(intent.userId, row.userId), eq(intent.initialSessionId, row.initialSessionId), eq(intent.state, "active"),
    )).for("update");
    for (const old of previous) {
      const [closed] = await this.db.update(intent).set({ state: "superseded", version: sql`${intent.version} + 1` })
        .where(and(eq(intent.id, old.id), eq(intent.version, old.version), eq(intent.state, "active"), lt(intent.version, 2_147_483_647))).returning({ id: intent.id });
      if (!closed) throw new Error("Intent supersession CAS failed");
      await this.closeActiveAttempts(old.id, "superseded", row.createdAt);
    }
  }

  async findIntent(expected: ApiTokenIntentExpectation): Promise<ApiTokenIntentRecord | null> {
    this.requireBinding(expected);
    const [row] = await this.db.select().from(intent).where(this.intentWhere(expected)).limit(1);
    return row ? mintRecord(row) : null;
  }

  async admitAttempt(expected: ApiTokenIntentExpectation, row: ApiTokenAttemptRecord): Promise<ApiTokenIntentRecord | null> {
    return this.admit(expected, row, mintRecord, "Mint intent required");
  }

  /** J/4.3: the same CAS for an approval intent (A.2). The D/3 service then
   *  admits the bound request last, in this transaction. */
  async admitActionAttempt(expected: ApiTokenIntentExpectation, row: ApiTokenAttemptRecord): Promise<ApiTokenActionIntentRecord | null> {
    if (expected.actionRequestId === undefined) throw new Error("Action intent expectation required");
    return this.admit(expected, row, actionRecord, "Action intent required");
  }

  private async admit<T>(expected: ApiTokenIntentExpectation, row: ApiTokenAttemptRecord,
    shape: (row: typeof intent.$inferSelect) => T | null, refusal: string): Promise<T | null> {
    this.requireBinding(expected);
    if (row.intentId !== expected.intentId || row.userId !== expected.userId || row.initialSessionId !== expected.initialSessionId
      || row.state !== "pending" || row.version !== 0 || !/^(0|[1-9][0-9]{0,18})$/.test(row.securityEpoch)
      || BigInt(row.securityEpoch).toString() !== row.securityEpoch) throw new Error("New bound attempt required");
    if (row.securityEpoch !== await this.lockedSecurityEpoch()) return null;
    const [updated] = await this.db.update(intent).set({ version: sql`${intent.version} + 1` }).where(and(
      this.intentWhere(expected), lt(intent.version, 2_147_483_647), gt(intent.pendingExpiresAt, row.createdAt),
      sql`${intent.createdAt} <= ${timestamp(row.createdAt)}`,
    )).returning();
    if (!updated) return null;
    const admitted = shape(updated);
    if (!admitted) throw new Error(refusal);
    await this.closeActiveAttempts(expected.intentId, "superseded", row.createdAt);
    await this.db.insert(attempt).values({ ...row, securityEpoch: BigInt(row.securityEpoch) });
    return admitted;
  }

  async findActionIntent(expected: ApiTokenIntentExpectation): Promise<ApiTokenActionIntentRecord | null> {
    this.requireBinding(expected);
    if (expected.actionRequestId === undefined) return null;
    const [row] = await this.db.select().from(intent).where(this.intentWhere(expected)).limit(1);
    return row ? actionRecord(row) : null;
  }

  async replaceActionIntent(row: ApiTokenActionIntentRecord): Promise<ApiTokenActionRequestRecord | null> {
    this.requireBinding(row);
    if (row.state !== "active" || row.version !== 0 || row.purpose !== "action") throw new Error("New action intent state required");
    // D/1 session supersession, purpose-agnostic (§4.4): an approval started in
    // this session supersedes an in-progress mint and vice versa.
    await this.supersedeSessionIntents(row);
    // Request last (intent → attempt → request), and before the insert whose
    // foreign key would otherwise take a weaker lock on it first.
    const locked = await this.lockRequestRow(row, row.actionRequestId);
    if (!locked) return null;
    const { purpose, actionRequestId, ...rest } = row;
    await this.db.insert(intent).values({ ...rest, purpose, actionRequestId, name: null, scopes: null, expiresAt: null });
    return locked;
  }

  async readActionRequest(expected: ApiTokenIntentExpectation): Promise<ApiTokenActionRequestRecord | null> {
    this.requireBinding(expected);
    if (expected.actionRequestId === undefined) return null;
    const [row] = await this.db.select().from(actionRequest).where(this.requestWhere(expected, expected.actionRequestId)).limit(1);
    return row ? actionRequestRecord(row) : null;
  }

  async lockActionRequest(expected: ApiTokenIntentExpectation): Promise<ApiTokenActionRequestRecord | null> {
    this.requireBinding(expected);
    if (expected.actionRequestId === undefined) return null;
    return this.lockRequestRow(expected, expected.actionRequestId);
  }

  /** The J/4.1 request CAS, unchanged, on this transaction. Re-selecting the
   *  owner row this transaction already holds FOR UPDATE takes no new lock. */
  async compareAndSwapActionRequest(expected: ApiTokenActionExpectation, next: ApiTokenActionRequestRecord): Promise<ApiTokenActionRequestRecord | null> {
    if (!this.#binding || next.userId !== this.#binding.userId || next.organizationId !== this.#binding.organizationId
      || next.memberId !== this.#binding.memberId) throw new Error("API token intent binding lock required");
    const requests = new DrizzleApiTokenActionRequestRepository(this.db);
    if (!await requests.lockOwner(this.#binding.userId)) return null;
    return requests.compareAndSwap(expected, next);
  }

  async actionTokenFacts(binding: ApiTokenBinding & { tokenId: string }): Promise<ApiTokenActionTokenFacts | null> {
    if (!this.#binding || binding.userId !== this.#binding.userId || binding.organizationId !== this.#binding.organizationId
      || binding.memberId !== this.#binding.memberId) throw new Error("API token intent binding lock required");
    const [row] = await this.db.select({ tokenId: userApiToken.id, userId: userApiToken.userId, organizationId: userApiToken.organizationId,
      memberId: userApiToken.memberId, revokedAt: userApiToken.revokedAt, expiresAt: userApiToken.expiresAt }).from(userApiToken)
      .where(and(eq(userApiToken.id, binding.tokenId), eq(userApiToken.userId, binding.userId),
        eq(userApiToken.organizationId, binding.organizationId), eq(userApiToken.memberId, binding.memberId))).limit(1);
    return row ?? null;
  }

  private async lockRequestRow(binding: ApiTokenBinding, requestId: string): Promise<ApiTokenActionRequestRecord | null> {
    const [row] = await this.db.select().from(actionRequest).where(this.requestWhere(binding, requestId)).for("update");
    return row ? actionRequestRecord(row) : null;
  }
  private requestWhere(binding: ApiTokenBinding, requestId: string) {
    return and(eq(actionRequest.id, requestId), eq(actionRequest.userId, binding.userId),
      eq(actionRequest.organizationId, binding.organizationId), eq(actionRequest.memberId, binding.memberId));
  }

  async findAttempt(expected: ApiTokenAttemptExpectation): Promise<ApiTokenAttemptRecord | null> {
    this.requireBinding(expected);
    const [row] = await this.db.select({ row: attempt }).from(attempt).innerJoin(intent, eq(intent.id, attempt.intentId))
      .where(and(this.intentWhere(expected), this.attemptWhere(expected))).limit(1);
    return row ? record(row.row) : null;
  }

  async compareAndSwapAttempt(expected: ApiTokenAttemptExpectation, next: ApiTokenAttemptRecord, at: Date): Promise<ApiTokenAttemptRecord | null> {
    this.requireBinding(expected);
    if (next.finalSessionId !== null && next.finalSessionId !== this.#finalSessionId) {
      throw new Error("Final session binding lock required");
    }
    // Intent is locked before attempt. Even a CAS against the correct old
    // attempt ID cannot revive a superseded/canceled/consumed intent.
    const [parent] = await this.db.select({ id: intent.id }).from(intent).where(this.intentWhere(expected)).for("update");
    if (!parent) return null;
    const current = await this.findAttempt(expected);
    if (!current) return null;
    if (next.id !== current.id || next.intentId !== current.intentId || next.userId !== current.userId
      || next.initialSessionId !== current.initialSessionId || next.securityEpoch !== current.securityEpoch
      || next.mfaRequired !== current.mfaRequired || next.createdAt.getTime() !== current.createdAt.getTime()
      || next.pendingExpiresAt.getTime() !== current.pendingExpiresAt.getTime() || next.version !== current.version + 1) {
      throw new Error("Immutable attempt binding changed");
    }
    // No caller gets a generic table patch. Once set, provenance associations
    // cannot be swapped to another invocation/challenge/session by a later CAS.
    for (const field of ["firstFactor", "invocationId", "challengeHash", "finalSessionId"] as const) {
      if (current[field] !== null && next[field] !== current[field]) throw new Error("Immutable attempt provenance changed");
    }
    for (const field of ["firstFactorCompletedAt", "challengeBoundAt", "challengeConsumedAt", "authenticatedAt", "proofExpiresAt"] as const) {
      if (current[field] !== null && next[field]?.getTime() !== current[field]?.getTime()) throw new Error("Immutable attempt provenance changed");
    }
    // Terminal cleanup remains possible after invalidation. Every forward
    // transition, including consume, must keep the admission-time snapshot.
    if ([...active, "consumed"].includes(next.state) && current.securityEpoch !== await this.lockedSecurityEpoch()) return null;
    const deadline = attemptDeadline();
    const [updated] = await this.db.update(attempt).set({
      state: next.state, version: next.version, firstFactor: next.firstFactor, invocationId: next.invocationId,
      firstFactorCompletedAt: next.firstFactorCompletedAt, challengeHash: next.challengeHash,
      challengeBoundAt: next.challengeBoundAt, challengeConsumedAt: next.challengeConsumedAt,
      finalSessionId: next.finalSessionId, authenticatedAt: next.authenticatedAt,
      proofExpiresAt: next.proofExpiresAt, finishedAt: next.finishedAt,
    }).where(and(this.attemptWhere(expected), inArray(attempt.state, active), lt(attempt.version, 2_147_483_647),
      sql`${attempt.createdAt} <= ${timestamp(at)}`,
      next.state === "expired" ? sql`${deadline} <= ${timestamp(at)}` : sql`${deadline} > ${timestamp(at)}`,
    )).returning();
    if (!updated) return null;
    if (!active.includes(next.state)) {
      const [closed] = await this.db.update(intent).set({ state: next.state as Exclude<ApiTokenIntentRecord["state"], "active">,
        version: sql`${intent.version} + 1` }).where(and(this.intentWhere(expected), lt(intent.version, 2_147_483_647))).returning({ id: intent.id });
      if (!closed) throw new Error("Intent CAS changed during attempt transition");
    }
    return record(updated);
  }

  async terminateIntent(expected: ApiTokenIntentExpectation, state: ApiTokenTerminalState, at: Date): Promise<boolean> {
    this.requireBinding(expected);
    if (state === "expired") return this.expireIntent(expected, at);
    const [closed] = await this.db.update(intent).set({ state, version: sql`${intent.version} + 1` })
      .where(and(this.intentWhere(expected), lt(intent.version, 2_147_483_647))).returning({ id: intent.id });
    if (!closed) return false;
    await this.closeActiveAttempts(closed.id, state, at);
    return true;
  }

  private async expireIntent(expected: ApiTokenIntentExpectation, at: Date): Promise<boolean> {
    const [parent] = await this.db.select({ id: intent.id, pendingExpiresAt: intent.pendingExpiresAt })
      .from(intent).where(this.intentWhere(expected)).for("update");
    if (!parent) return false;
    const [current] = await this.db.select({ id: attempt.id, version: attempt.version, state: attempt.state })
      .from(attempt).where(and(eq(attempt.intentId, parent.id), inArray(attempt.state, active))).for("update");
    if (current) {
      // An admitted attempt owns its independent pending/proof lifetime.
      // A live attempt leaves BOTH rows unchanged even after admission closes.
      const [expired] = await this.db.update(attempt).set({ state: "expired", version: sql`${attempt.version} + 1`, finishedAt: terminalTime(at) })
        .where(and(this.attemptWhere({ ...expected, attemptId: current.id, attemptVersion: current.version, state: current.state }),
          inArray(attempt.state, active), lt(attempt.version, 2_147_483_647), sql`${attemptDeadline()} <= ${timestamp(at)}`))
        .returning({ id: attempt.id });
      if (!expired) return false;
    } else if (!(at >= parent.pendingExpiresAt)) return false;
    const [closed] = await this.db.update(intent).set({ state: "expired", version: sql`${intent.version} + 1` })
      .where(and(this.intentWhere(expected), lt(intent.version, 2_147_483_647))).returning({ id: intent.id });
    if (!closed) throw new Error("Intent expiry CAS changed during attempt transition");
    return true;
  }

  private async closeActiveAttempts(intentId: string, state: Exclude<ApiTokenTerminalState, "expired">, at: Date): Promise<void> {
    const rows = await this.db.select({ id: attempt.id, version: attempt.version, state: attempt.state }).from(attempt)
      .where(and(eq(attempt.intentId, intentId), inArray(attempt.state, active))).for("update");
    for (const row of rows) {
      const [closed] = await this.db.update(attempt).set({ state, version: sql`${attempt.version} + 1`, finishedAt: terminalTime(at) })
        .where(and(eq(attempt.id, row.id), eq(attempt.intentId, intentId), eq(attempt.version, row.version), eq(attempt.state, row.state),
          lt(attempt.version, 2_147_483_647))).returning({ id: attempt.id });
      if (!closed) throw new Error("Attempt terminal CAS failed");
    }
  }

  private intentWhere(expected: ApiTokenIntentExpectation) {
    return and(eq(intent.id, expected.intentId), eq(intent.userId, expected.userId), eq(intent.organizationId, expected.organizationId),
      eq(intent.memberId, expected.memberId), eq(intent.initialSessionId, expected.initialSessionId),
      eq(intent.requestHash, expected.requestHash), eq(intent.version, expected.intentVersion), eq(intent.state, "active"),
      // J/4.3: the expectation selects the purpose. A mint expectation (no
      // request ID) matches only mint rows, exactly as before; an action
      // expectation matches only the approval intent of its one request.
      ...(expected.actionRequestId === undefined ? [eq(intent.purpose, "mint")]
        : [eq(intent.purpose, "action"), eq(intent.actionRequestId, expected.actionRequestId)]));
  }
  private attemptWhere(expected: ApiTokenAttemptExpectation) {
    return and(eq(attempt.id, expected.attemptId), eq(attempt.intentId, expected.intentId), eq(attempt.userId, expected.userId),
      eq(attempt.initialSessionId, expected.initialSessionId), eq(attempt.version, expected.attemptVersion), eq(attempt.state, expected.state));
  }
  private matches(value: Binding): boolean {
    return !!this.#binding && ["userId", "organizationId", "memberId", "initialSessionId"].every(key => this.#binding![key as keyof Binding] === value[key as keyof Binding]);
  }
  private requireBinding(value: Binding): void { if (!this.matches(value)) throw new Error("API token intent binding lock required"); }
}

/** Standalone storage UoW for D/1 tests/future composition only. Real epoch,
 * dispatch and mint adapters must use a single shared transaction instead. */
export class DrizzleApiTokenIntentUnitOfWork implements ApiTokenIntentUnitOfWork {
  constructor(private readonly db: AppDb) {}
  run<T>(work: (repos: { intents: ApiTokenIntentTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => work({ intents: new DrizzleApiTokenIntentTransactionRepository(tx) }), {
      isolationLevel: "read committed", accessMode: "read write",
    });
  }
}
