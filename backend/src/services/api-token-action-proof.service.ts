import {
  API_TOKEN_ACTION_OPERATIONS, API_TOKEN_ACTION_PROOF_LIMITS, isApiTokenPlatformActionOperation,
} from "./api-token-action-proof-ports";
import type {
  ApiTokenActionBinding, ApiTokenActionCleanupPort, ApiTokenActionDisplayFacts, ApiTokenActionDisplayFactsQuery,
  ApiTokenActionExpectation, ApiTokenActionImpactQuery, ApiTokenActionResolvedTarget, ApiTokenActionTargetQuery,
  ApiTokenActionLiveFacts, ApiTokenActionOperation, ApiTokenActionProofCryptoPort, ApiTokenActionProofUnitOfWork,
  ApiTokenActionRequestReadPort, ApiTokenActionRequestRecord, ApiTokenActionRequestState,
  ApiTokenActionRequestTransactionPort, ApiTokenActionTransition, ApiTokenPlatformRetentionFactsRecord,
} from "./api-token-action-proof-ports";
import { isIntentDate, isIntentEpoch, isIntentHash, isIntentId } from "./api-token-intent.service";
import type { ApiTokenActionDisplayFactsEvaluator } from "./api-token-action-display-facts.service";
import { ApiTokenBudgetError, type ApiTokenPlatformBudgetAction, type ApiTokenRateBudgetService } from "./api-token-rate-budget.service";
import { isActiveBan } from "./identity-policy";

/** The open-request unique index lost a race (A.6): the whole transaction,
 *  including its budget charge, rolls back and is retried once as a dedupe hit. */
class ApiTokenActionRequestRaceError extends Error {}

export type ApiTokenActionProofErrorCode =
  | "INVALID_API_TOKEN" | "FORBIDDEN" | "ACTION_PROOF_LIMITED" | "ACTION_PROOF_NOT_FOUND" | "ACTION_PROOF_UNAVAILABLE"
  | "ACTION_PROOF_IMPACT_CHANGED"
  /** J/4.3: the request no longer admits an approval reauthentication. */
  | "ACTION_PROOF_CLOSED"
  /** K/1b (decision 12): a platform approval needs enrolled MFA. Session
   *  approval routes only; a PAT never reaches them. */
  | "ACTION_PROOF_MFA_REQUIRED";
export class ApiTokenActionProofError extends Error {
  constructor(readonly code: ApiTokenActionProofErrorCode, readonly retryAfter?: number) {
    super({ INVALID_API_TOKEN: "Invalid API token", FORBIDDEN: "Forbidden", ACTION_PROOF_LIMITED: "Too many action proof requests",
      ACTION_PROOF_NOT_FOUND: "Action proof not found", ACTION_PROOF_UNAVAILABLE: "Action proof could not be confirmed",
      ACTION_PROOF_IMPACT_CHANGED: "The reviewed impact changed; a new approval is required",
      ACTION_PROOF_CLOSED: "Action proof no longer accepts approval",
      ACTION_PROOF_MFA_REQUIRED: "Enroll two-factor authentication to approve platform changes" }[code]);
    this.name = "ApiTokenActionProofError";
  }
}

const OPEN = new Set<ApiTokenActionRequestState>(["pending", "approving", "approved"]);
const TERMINAL = new Set<ApiTokenActionRequestState>(["redeemed", "denied", "canceled", "expired", "invalid"]);
const MAX_VERSION = 2_147_483_647;
const OPERATIONS = API_TOKEN_ACTION_OPERATIONS as Readonly<Record<string, { identity: string; impact: boolean }>>;
export const isActionRequestOpen = (state: ApiTokenActionRequestState): boolean => OPEN.has(state);
export const isActionRequestTerminal = (state: ApiTokenActionRequestState): boolean => TERMINAL.has(state);
export const isActionOperation = (value: unknown): value is ApiTokenActionOperation => typeof value === "string" && Object.hasOwn(OPERATIONS, value);
const later = (...dates: Array<Date | null>) => new Date(Math.max(...dates.filter((d): d is Date => d !== null).map(d => d.getTime())));
function invalid(): never { throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE"); }
/** Each impact-bearing operation has exactly one closed dependent-set kind:
 *  the three cascading deletes (J/4.2), the two J/4.6 account pre-states and
 *  the three K/1b platform pre-states. */
const IMPACT_KIND: Partial<Record<ApiTokenActionOperation, ApiTokenActionImpactQuery["kind"]>> = Object.freeze({
  "agents.delete": "agent-roots", "roots.delete": "root-cascade", "groups.delete": "group-cascade",
  "publish.handle.update": "account-handle", "publish.domain.update": "account-domain",
  "agentReleases.publish": "platform-release-tuple", "agentReleases.delete": "platform-release-target",
  "audit.updateRetention": "platform-retention",
  // F/2b: the bound organization's member and invitation set.
  "organization.bound.delete": "organization-cascade",
});
/** K/1 decision 15: the one execution budget of each platform operation,
 *  charged in the redemption transaction. Every other operation has none. */
const PLATFORM_EXECUTION_BUDGET: Partial<Record<ApiTokenActionOperation, ApiTokenPlatformBudgetAction>> = Object.freeze({
  "agentReleases.publish": "platform_release_publish", "agentReleases.delete": "platform_release_delete",
  "audit.updateRetention": "platform_audit_settings",
});
function validBinding(value: ApiTokenActionBinding): boolean {
  return !!value && isIntentId(value.tokenId) && [value.userId, value.organizationId, value.memberId]
    .every(id => typeof id === "string" && id.length > 0 && id.length <= 256);
}
/** A display projection is canonical JSON of a plain object within the bound. */
function validDisplay(display: unknown): display is string {
  if (typeof display !== "string" || Buffer.byteLength(display, "utf8") > API_TOKEN_ACTION_PROOF_LIMITS.displayBytes || !display.startsWith("{")) return false;
  try { return JSON.stringify(JSON.parse(display)) !== undefined; } catch { return false; }
}

/** Pure J/4 request state machine (§4.3). It persists nothing and authorizes
 *  nothing: `approving` and `approved` are written only by J/4.3 inside the
 *  D/3 admission and D/4 consume transactions, `redeemed` only by the
 *  redemption CAS below, after every live check. */
export class ApiTokenActionRequestStateMachine {
  static pending(input: ApiTokenActionBinding & {
    id: string; operationId: ApiTokenActionOperation; routeIdentity: string; actionDigest: string;
    impactFingerprint: string | null; display: string;
  }, now: Date): ApiTokenActionRequestRecord {
    const operation = isActionOperation(input?.operationId) ? OPERATIONS[input.operationId] : undefined;
    if (!isIntentDate(now) || !validBinding(input) || !isIntentId(input.id) || !operation || input.routeIdentity !== operation.identity
      || !isIntentHash(input.actionDigest) || (operation.impact ? !isIntentHash(input.impactFingerprint) : input.impactFingerprint !== null)
      || !validDisplay(input.display)) invalid();
    return {
      id: input.id, tokenId: input.tokenId, userId: input.userId, organizationId: input.organizationId, memberId: input.memberId,
      operationId: input.operationId, routeIdentity: input.routeIdentity, actionDigest: input.actionDigest,
      impactFingerprint: input.impactFingerprint, display: input.display, state: "pending", version: 0,
      createdAt: new Date(now), admissionExpiresAt: new Date(now.getTime() + API_TOKEN_ACTION_PROOF_LIMITS.admissionMs),
      hardExpiresAt: new Date(now.getTime() + API_TOKEN_ACTION_PROOF_LIMITS.hardMs),
      approvingAt: null, approvedAt: null, securityEpoch: null, proofExpiresAt: null, redeemedAt: null, finishedAt: null,
    };
  }

  /** True when the effective state of an `approving` row depends on whether a
   *  bound D/1 attempt is still live (admission closed, hard deadline open). */
  static needsAttemptCheck(row: ApiTokenActionRequestRecord, now: Date): boolean {
    return row.state === "approving" && now >= row.admissionExpiresAt && now < row.hardExpiresAt;
  }

  /** Effective state at `now` (A.4). Equality with a deadline is expired. A
   *  terminal state is final; every open state is expired at the hard deadline. */
  static effective(row: ApiTokenActionRequestRecord, now: Date, liveAttempt?: boolean): ApiTokenActionRequestState {
    if (!isIntentDate(now)) invalid();
    if (TERMINAL.has(row.state)) return row.state;
    if (now >= row.hardExpiresAt) return "expired";
    if (row.state === "pending" && now >= row.admissionExpiresAt) return "expired";
    if (row.state === "approved" && (!row.proofExpiresAt || now >= row.proofExpiresAt)) return "expired";
    if (this.needsAttemptCheck(row, now)) {
      if (typeof liveAttempt !== "boolean") invalid();
      if (!liveAttempt) return "expired";
    }
    return row.state;
  }

  /** The reply deadline for the current state (§5.2 `expiresAt`). */
  static deadline(row: ApiTokenActionRequestRecord): Date {
    if (row.state === "pending") return new Date(row.admissionExpiresAt);
    if (row.state === "approved" && row.proofExpiresAt) return new Date(row.proofExpiresAt);
    return new Date(row.hardExpiresAt);
  }

  static transition(row: ApiTokenActionRequestRecord, change: ApiTokenActionTransition): ApiTokenActionRequestRecord {
    const at = change?.at;
    if (!OPEN.has(row.state) || !isIntentDate(at) || at < row.createdAt || !Number.isSafeInteger(row.version) || row.version < 0
      || row.version >= MAX_VERSION - 1) invalid();
    const next = { ...row, state: change.to, version: row.version + 1 };
    switch (change.to) {
      case "approving":
        // A superseding attempt keeps the first approving time.
        if ((row.state !== "pending" && row.state !== "approving") || at >= row.admissionExpiresAt) invalid();
        return { ...next, approvingAt: row.approvingAt ?? new Date(at) };
      case "approved":
        if (row.state !== "approving" || !row.approvingAt || at < row.approvingAt || at >= row.hardExpiresAt
          || !isIntentEpoch(change.securityEpoch) || !isIntentDate(change.proofExpiresAt)
          || change.proofExpiresAt <= at || change.proofExpiresAt > row.hardExpiresAt) invalid();
        return { ...next, approvedAt: new Date(at), securityEpoch: change.securityEpoch, proofExpiresAt: new Date(change.proofExpiresAt) };
      case "redeemed":
        if (row.state !== "approved" || !row.approvedAt || !row.proofExpiresAt || row.securityEpoch === null
          || at < row.approvedAt || at >= row.proofExpiresAt || at >= row.hardExpiresAt) invalid();
        return { ...next, redeemedAt: new Date(at), finishedAt: new Date(at) };
      case "expired":
        if (this.effective(row, at, false) !== "expired") invalid();
        return { ...next, finishedAt: later(at, row.createdAt, row.approvingAt, row.approvedAt) };
      case "denied": case "canceled": case "invalid":
        return { ...next, finishedAt: later(at, row.createdAt, row.approvingAt, row.approvedAt) };
      default: return invalid();
    }
  }
}
const State = ApiTokenActionRequestStateMachine;

export type ApiTokenActionCreation =
  | { readonly outcome: "created" | "existing"; readonly request: ApiTokenActionRequestRecord }
  | { readonly outcome: "limited"; readonly retryAfter: number };
export type ApiTokenActionRedemption =
  | { readonly redeemed: true; readonly request: ApiTokenActionRequestRecord; readonly facts: ApiTokenActionLiveFacts }
  /** `request` is null for unknown, foreign, other-token or mismatched references. */
  | { readonly redeemed: false; readonly state: ApiTokenActionRequestState; readonly request: ApiTokenActionRequestRecord | null };
export type ApiTokenActionStateReply = { readonly state: ApiTokenActionRequestState; readonly request: ApiTokenActionRequestRecord };

export interface ApiTokenActionCreateInput {
  readonly binding: ApiTokenActionBinding;
  readonly operationId: ApiTokenActionOperation;
  readonly routeIdentity: string;
  readonly actionDigest: string;
  /** The descriptor's dependent-set query, or null when it declares `none`. */
  readonly impact: ApiTokenActionImpactQuery | null;
  /** The descriptor's closed, secret-free display projector. It receives the
   *  dependent IDs read once inside the creating transaction (null when the
   *  descriptor declares no impact), so the stored display and the stored
   *  fingerprint describe the same snapshot (§4.2), plus the J/4.6
   *  display-only facts (null when the descriptor declares none), which the
   *  fingerprint never sees. */
  readonly display: (dependents: readonly string[] | null, targets: ReadonlyArray<ApiTokenActionResolvedTarget | null>,
    facts: ApiTokenActionDisplayFacts | null) => Record<string, unknown>;
  /** J/4.6 display-only facts query; omitted or null means none. */
  readonly facts?: ApiTokenActionDisplayFactsQuery | null;
  /** Closed display lookups, resolved inside the bound workspace in the same
   *  transaction (J/4.2). Omitted means none. */
  readonly targets?: readonly ApiTokenActionTargetQuery[];
  /** Trusted-proxy address only; never a raw forwarded header. */
  readonly address: string | null;
}
export interface ApiTokenActionRedeemInput {
  readonly binding: ApiTokenActionBinding;
  readonly requestId: string;
  readonly operationId: ApiTokenActionOperation;
  readonly actionDigest: string;
  readonly liveAuthority: (facts: ApiTokenActionLiveFacts) => boolean;
  readonly impact: ApiTokenActionImpactQuery | null;
  /** K/1b: the descriptor's platform execution budget, or null/absent. It
   *  must be exactly the operation's own class (fail closed otherwise). */
  readonly budget?: ApiTokenPlatformBudgetAction | null;
  readonly address: string | null;
}

/** Unwired J/4.1 domain core for the gate (J/4.2) and approval routes (J/4.3).
 *  Every operation re-reads live owner, member and token rows under its own
 *  locks in the global order; nothing here trusts a boundary snapshot. */
export class ApiTokenActionProofService {
  constructor(private readonly uow: ApiTokenActionProofUnitOfWork, private readonly crypto: ApiTokenActionProofCryptoPort,
    private readonly budget: Pick<ApiTokenRateBudgetService, "chargeWithin" | "requireTokenAction">,
    private readonly reads: ApiTokenActionRequestReadPort, private readonly now: () => Date = () => new Date(),
    /** J/4.6 service-layer evaluator of the raw display facts; a facts query
     *  without one fails closed. */
    private readonly factsEvaluator: Pick<ApiTokenActionDisplayFactsEvaluator, "evaluate"> | null = null) {}

  /** A.3 gate find-or-create: owner (live ban) → member → token → user-wide
   *  stale-row transition → open request (dedupe) → caps → budget → insert.
   *  A dedupe hit, a cap refusal or a failed insert is never charged. */
  async findOrCreate(input: ApiTokenActionCreateInput): Promise<ApiTokenActionCreation> {
    const operation = isActionOperation(input?.operationId) ? OPERATIONS[input.operationId] : undefined;
    if (!operation || !validBinding(input.binding) || input.routeIdentity !== operation.identity || !isIntentHash(input.actionDigest)
      || typeof input.display !== "function" || !this.validImpact(input.operationId, input.binding, input.impact)) invalid();
    if (input.targets !== undefined && !Array.isArray(input.targets)) invalid();
    if (!this.validFacts(input.operationId, input.binding, input.facts ?? null)) invalid();
    const binding = { ...input.binding }, impact = input.impact && { ...input.impact }, project = input.display;
    const factsQuery = input.facts ? { ...input.facts } : null;
    const targets = (input.targets ?? []).map(target => ({ ...target }));
    const attempt = () => this.uow.run(async ({ requests, budget, impacts, displays }): Promise<ApiTokenActionCreation> => {
      const locked = await this.lockActor(requests, binding, false);
      // Time is sampled only after every lock wait (§4.5).
      const at = this.time();
      this.checkActor(locked, binding, at);
      await requests.expireStale(binding.userId, at);
      const open = await requests.lockOpenByDigest(binding, input.actionDigest);
      if (open) {
        if (open.operationId !== input.operationId || open.routeIdentity !== input.routeIdentity) invalid();
        return { outcome: "existing", request: open };
      }
      const counts = await requests.countOpen(binding);
      const limits = API_TOKEN_ACTION_PROOF_LIMITS;
      if (counts.token >= limits.openPerToken || counts.user >= limits.openPerUser) {
        const next = counts.token >= limits.openPerToken ? counts.nextTokenExpiry : counts.nextUserExpiry;
        return { outcome: "limited", retryAfter: this.retryAfter(next, at) };
      }
      // One impact snapshot feeds both the display and the fingerprint.
      const dependents = impact ? [...await impacts.dependentIds(impact)] : null;
      const fingerprint = dependents
        ? this.crypto.fingerprintImpact({ operationId: input.operationId, organizationId: binding.organizationId, ids: dependents })
        : null;
      // Display names are plain reads inside the bound workspace (decision 9).
      const resolved = targets.length ? await displays.resolveTargets(binding.organizationId, targets) : [];
      if (!Array.isArray(resolved) || resolved.length !== targets.length) invalid();
      // J/4.6 display-only facts: plain reads after the dependents and the
      // targets, evaluated in the service, never fingerprinted (decision 45).
      const facts = factsQuery ? this.evaluateFacts(factsQuery, await displays.readFacts(factsQuery, at)) : null;
      const display = this.crypto.canonical(project(dependents && Object.freeze([...dependents]), Object.freeze([...resolved]), facts));
      if (!display || !validDisplay(display)) invalid();
      const row = State.pending({ ...binding, id: this.crypto.generateId(), operationId: input.operationId, routeIdentity: input.routeIdentity,
        actionDigest: input.actionDigest, impactFingerprint: fingerprint, display }, at);
      try { await this.budget.chargeWithin(budget, "action_proof", { userId: binding.userId, tokenId: binding.tokenId }, input.address); }
      catch (error) {
        if (error instanceof ApiTokenBudgetError && error.code === "API_TOKEN_RATE_LIMITED") return { outcome: "limited", retryAfter: error.retryAfter ?? 300 };
        throw error;
      }
      if (await requests.insert(row) === "duplicate") throw new ApiTokenActionRequestRaceError();
      return { outcome: "created", request: row };
    });
    return this.safe(async () => {
      try { return await attempt(); }
      catch (error) {
        // The losing insert rolled back with its charge; retry once as a dedupe hit.
        if (error instanceof ApiTokenActionRequestRaceError) return attempt();
        throw error;
      }
    });
  }

  /** §4.5 redemption: the standalone redemption charge first, then one short
   *  transaction owner → security → member → token → request with no session,
   *  intent or attempt lock. Only after every live check does it CAS
   *  `approved → redeemed` and commit; the handler runs after the commit. */
  async redeem(input: ApiTokenActionRedeemInput): Promise<ApiTokenActionRedemption> {
    if (!validBinding(input?.binding) || typeof input.liveAuthority !== "function" || !isActionOperation(input.operationId)
      || !this.validImpact(input.operationId, input.binding, input.impact)
      || (input.budget ?? null) !== (PLATFORM_EXECUTION_BUDGET[input.operationId] ?? null)) invalid();
    const binding = { ...input.binding }, impact = input.impact && { ...input.impact }, executionBudget = input.budget ?? null;
    try {
      await this.budget.requireTokenAction("action_proof_redeem", { userId: binding.userId, tokenId: binding.tokenId }, input.address);
    } catch (error) {
      if (error instanceof ApiTokenBudgetError && error.code === "API_TOKEN_RATE_LIMITED") throw new ApiTokenActionProofError("ACTION_PROOF_LIMITED", error.retryAfter);
      throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    }
    // Unknown, foreign, other-token and mismatched references are one reply.
    if (!isIntentId(input.requestId) || !isIntentHash(input.actionDigest)) return { redeemed: false, state: "invalid", request: null };
    return this.safe(() => this.uow.run(async ({ requests, impacts, budget }): Promise<ApiTokenActionRedemption> => {
      const locked = await this.lockActor(requests, binding, true);
      const found = await requests.lockRequest(input.requestId);
      // Time is sampled only after every lock wait, so a redemption that waited
      // past a deadline or the token's expiry sees it (§4.5).
      const at = this.time();
      const { owner, member, epoch } = this.checkActor(locked, binding, at);
      if (!found || !this.sameBinding(found, binding) || found.actionDigest !== input.actionDigest || found.operationId !== input.operationId) {
        return { redeemed: false, state: "invalid", request: null };
      }
      const row = await this.settle(requests, found, at);
      if (row.state !== "approved") return { redeemed: false, state: row.state, request: row };
      // The epoch was read under owner → security locks in lockActor.
      if (epoch === null || row.securityEpoch !== epoch) return this.invalidate(requests, row, at);
      const facts = { owner, member };
      // Predicate failure rolls back: the request stays `approved` (§4.5).
      if (input.liveAuthority(facts) !== true) throw new ApiTokenActionProofError("FORBIDDEN");
      let final = row, finalAt = at;
      if (row.impactFingerprint !== null) {
        if (!impact) invalid();
        // Parent and dependent rows are locked (after the request, A.11) so
        // nothing can join or leave the set before this transaction commits.
        const ids = await impacts.lockDependentIds(impact);
        // These are the last lock waits: resample the clock and repeat every
        // time-dependent check at that instant (A.10 item 16).
        finalAt = this.time();
        this.checkActor(locked, binding, finalAt);
        final = await this.settle(requests, row, finalAt);
        if (final.state !== "approved") return { redeemed: false, state: final.state, request: final };
        const current = this.crypto.fingerprintImpact({ operationId: final.operationId, organizationId: final.organizationId, ids });
        if (current !== final.impactFingerprint) return this.invalidate(requests, final, finalAt);
      }
      // K/1 decision 15: the platform execution budget, charged last (budget
      // rows are leaf locks) and only for a redemption that is about to
      // commit. Exhaustion rolls the whole transaction back, so the request
      // stays `approved`; nothing is charged twice for one execution.
      if (executionBudget) {
        try { await this.budget.chargeWithin(budget, executionBudget, { userId: binding.userId, tokenId: binding.tokenId }, null); }
        catch (error) {
          if (error instanceof ApiTokenBudgetError && error.code === "API_TOKEN_RATE_LIMITED") throw new ApiTokenActionProofError("ACTION_PROOF_LIMITED", error.retryAfter);
          throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
        }
      }
      const redeemed = await requests.compareAndSwap(this.expect(final), State.transition(final, { to: "redeemed", at: finalAt }));
      if (!redeemed) invalid();
      return { redeemed: true, request: redeemed, facts };
    }));
  }

  /** PAT cancellation of the presenting token's own request (§5.3):
   *  pending/approving/approved → canceled; repeating it is idempotent. */
  async cancel(binding: ApiTokenActionBinding, requestId: string): Promise<ApiTokenActionStateReply & { changed: boolean }> {
    if (!validBinding(binding)) invalid();
    if (!isIntentId(requestId)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
    const frozen = { ...binding };
    return this.safe(() => this.uow.run(async ({ requests }) => {
      const locked = await this.lockActor(requests, frozen, false);
      const found = await requests.lockRequest(requestId);
      const at = this.time();
      this.checkActor(locked, frozen, at);
      if (!found || !this.sameBinding(found, frozen)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
      const row = await this.settle(requests, found, at);
      if (!OPEN.has(row.state)) return { state: row.state, request: row, changed: false };
      const next = await requests.compareAndSwap(this.expect(row), State.transition(row, { to: "canceled", at }));
      if (!next) invalid();
      return { state: next.state, request: next, changed: true };
    }));
  }

  /** Session-user denial (§4.3): owner → request. Denying narrows authority,
   *  so it needs no reauthentication. With `revokeToken` (J/4.3, §5.4) the
   *  requesting token is revoked in the same owner-locked transaction through
   *  B/2's conditional `revokeOwned`: owner → token → request, a subsequence of
   *  the global order. The token is revoked even when the request is already
   *  terminal, because the human asked to stop that token; an unknown or
   *  foreign request revokes nothing. */
  async deny(userId: string, requestId: string, options: { revokeToken?: boolean } = {})
    : Promise<ApiTokenActionStateReply & { changed: boolean; revoked: boolean }> {
    if (typeof userId !== "string" || !userId) invalid();
    if (!isIntentId(requestId)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
    const revoke = options?.revokeToken === true;
    return this.safe(async () => {
      // The request's token binding is immutable, so this lock-free read can
      // name the token before the token lock, which must precede the request's.
      const known = revoke ? await this.reads.findRequest(requestId) : null;
      if (revoke && (!known || known.userId !== userId)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
      return this.uow.run(async ({ requests, tokens }) => {
        if (!await requests.lockOwner(userId)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
        let revoked = false;
        if (known) {
          if (!tokens || !await tokens.lockOwner(userId)) invalid();
          revoked = !!await tokens.revokeOwned(known.tokenId, userId, this.time());
        }
        const found = await requests.lockRequest(requestId);
        const at = this.time();
        if (!found || found.userId !== userId || (known && found.tokenId !== known.tokenId)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
        const row = await this.settle(requests, found, at);
        if (!OPEN.has(row.state)) return { state: row.state, request: row, changed: false, revoked };
        const next = await requests.compareAndSwap(this.expect(row), State.transition(row, { to: "denied", at }));
        if (!next) invalid();
        return { state: next.state, request: next, changed: true, revoked };
      });
    });
  }

  /** Lock-free status read for the presenting token's own request: reports the
   *  effective state without writing it. Foreign and unknown IDs are absent. */
  async status(binding: ApiTokenActionBinding, requestId: string): Promise<ApiTokenActionStateReply> {
    if (!validBinding(binding)) invalid();
    if (!isIntentId(requestId)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
    return this.safe(async () => {
      const at = this.time();
      const row = await this.reads.findRequest(requestId);
      if (!row || !this.sameBinding(row, binding)) throw new ApiTokenActionProofError("ACTION_PROOF_NOT_FOUND");
      const live = State.needsAttemptCheck(row, at) ? await this.reads.hasLiveAttempt(row, at) : undefined;
      return { state: State.effective(row, at, live), request: row };
    });
  }

  /** Owner (live ban) → optional security epoch → exact member → exact,
   *  unrevoked, unexpired presenting token, all FOR UPDATE in that order. */
  /** Owner → (security) → member → token, in the global order. A missing row
   *  stops before the next lock; time-dependent checks wait for checkActor. */
  private async lockActor(requests: ApiTokenActionRequestTransactionPort, binding: ApiTokenActionBinding, epoch: boolean) {
    const owner = await requests.lockOwner(binding.userId);
    if (!owner) throw new ApiTokenActionProofError("INVALID_API_TOKEN");
    const securityEpoch = epoch ? await requests.lockSecurityEpoch() : null;
    const member = await requests.lockMember(binding);
    if (!member || member.id !== binding.memberId || member.userId !== binding.userId || member.organizationId !== binding.organizationId) {
      throw new ApiTokenActionProofError("INVALID_API_TOKEN");
    }
    const token = await requests.lockToken(binding);
    if (!token || !this.sameBinding(token, binding)) throw new ApiTokenActionProofError("INVALID_API_TOKEN");
    return { owner, member, token, epoch: securityEpoch };
  }

  /** The time-dependent actor checks, at a time sampled after the locks. */
  private checkActor(locked: Awaited<ReturnType<ApiTokenActionProofService["lockActor"]>>, binding: ApiTokenActionBinding, at: Date) {
    const { owner, member, token, epoch } = locked;
    if ((owner.banExpires !== null && !isIntentDate(owner.banExpires)) || isActiveBan(owner, at)
      || !this.sameBinding(token, binding) || token.revokedAt !== null || !isIntentDate(token.expiresAt) || token.expiresAt <= at) {
      throw new ApiTokenActionProofError("INVALID_API_TOKEN");
    }
    return { owner, member, epoch };
  }

  /** Lazy expiry (§4.3): every transaction that locks a request first expires
   *  it when its effective state is expired, including a dead `approving`. */
  private async settle(requests: ApiTokenActionRequestTransactionPort, row: ApiTokenActionRequestRecord, at: Date) {
    if (!OPEN.has(row.state)) return row;
    const live = State.needsAttemptCheck(row, at) ? await requests.hasLiveAttempt(row, at) : undefined;
    if (State.effective(row, at, live) !== "expired") return row;
    const expired = await requests.compareAndSwap(this.expect(row), State.transition(row, { to: "expired", at }));
    if (!expired) invalid();
    return expired;
  }

  private async invalidate(requests: ApiTokenActionRequestTransactionPort, row: ApiTokenActionRequestRecord, at: Date): Promise<ApiTokenActionRedemption> {
    const next = await requests.compareAndSwap(this.expect(row), State.transition(row, { to: "invalid", at }));
    if (!next) invalid();
    return { redeemed: false, state: "invalid", request: next };
  }

  private validImpact(operationId: ApiTokenActionOperation, binding: ApiTokenActionBinding, impact: ApiTokenActionImpactQuery | null): boolean {
    if (!OPERATIONS[operationId]!.impact) return impact === null;
    if (!impact || impact.kind !== IMPACT_KIND[operationId] || impact.organizationId !== binding.organizationId) return false;
    // J/4.6 (TA5): an account pre-state is only ever the binding's own user's.
    if (impact.kind === "account-handle" || impact.kind === "account-domain") return impact.userId === binding.userId;
    // K/1b: a platform pre-state names a global row; its values are the
    // validated route input (the descriptor's own derivation).
    if (impact.kind === "platform-retention") return true;
    // F/2b: the bound organization itself (organizationId checked above).
    if (impact.kind === "organization-cascade") return true;
    if (impact.kind === "platform-release-target") return typeof impact.releaseId === "string" && impact.releaseId.length > 0;
    if (impact.kind === "platform-release-tuple") return [impact.channel, impact.os, impact.arch, impact.sha256].every(value => typeof value === "string");
    // The target is the validated route parameter; its length is the route's.
    const target = impact.kind === "agent-roots" ? impact.agentId : impact.kind === "root-cascade" ? impact.rootId : impact.groupId;
    return typeof target === "string" && target.length > 0;
  }
  /** Closed facts kinds: J/4.6's `own-publishing`, confined to the binding's
   *  own user and never on a platform operation, and K/1b's
   *  `platform-retention`, valid only for `audit.updateRetention` with a
   *  validated window. */
  private validFacts(operationId: ApiTokenActionOperation, binding: ApiTokenActionBinding, facts: ApiTokenActionDisplayFactsQuery | null): boolean {
    if (facts === null) return true;
    if (typeof facts !== "object" || this.factsEvaluator === null) return false;
    if (facts.kind === "own-publishing") return facts.userId === binding.userId && !isApiTokenPlatformActionOperation(operationId);
    return facts.kind === "platform-retention" && operationId === "audit.updateRetention" && Number.isSafeInteger(facts.cutoffDays)
      && facts.cutoffDays >= 7 && facts.cutoffDays <= 3650;
  }
  /** The raw record must be of the query's own kind. */
  private evaluateFacts(query: ApiTokenActionDisplayFactsQuery, record: unknown): ApiTokenActionDisplayFacts {
    if (!this.factsEvaluator) invalid();
    const retention = !!record && typeof record === "object" && (record as Partial<ApiTokenPlatformRetentionFactsRecord>).kind === "platform-retention";
    if (retention !== (query.kind === "platform-retention")) invalid();
    return this.factsEvaluator.evaluate(record);
  }
  private sameBinding(row: ApiTokenActionBinding, binding: ApiTokenActionBinding): boolean {
    return row.tokenId === binding.tokenId && row.userId === binding.userId && row.organizationId === binding.organizationId && row.memberId === binding.memberId;
  }
  private expect(row: ApiTokenActionRequestRecord): ApiTokenActionExpectation {
    return { requestId: row.id, version: row.version, state: row.state };
  }
  private retryAfter(next: Date | null, at: Date): number {
    const seconds = next ? Math.ceil((next.getTime() - at.getTime()) / 1000) : API_TOKEN_ACTION_PROOF_LIMITS.hardMs / 1000;
    return Math.max(1, Math.min(API_TOKEN_ACTION_PROOF_LIMITS.hardMs / 1000, seconds));
  }
  private time(): Date {
    const value = this.now();
    if (!isIntentDate(value)) invalid();
    return new Date(value);
  }
  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (error) {
      if (error instanceof ApiTokenActionProofError) throw new ApiTokenActionProofError(error.code, error.retryAfter);
      // No adapter, SQL or input detail escapes; database failure is 503.
      throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    }
  }
}

/** Bounded cleanup (§4.6, A.4) and the ordered direct token deletion
 *  (decision 24). Unwired: no timer or boot hook calls it in this slice. */
export class ApiTokenActionCleanupService {
  constructor(private readonly cleanup: ApiTokenActionCleanupPort, private readonly now: () => Date = () => new Date()) {}

  /** First expires every non-terminal row past its hard deadline, then deletes
   *  terminal rows whose retention has ended, one short transaction each.
   *  A contended or failing row is skipped and retried by a later sweep. */
  async sweep(options: { batch?: number } = {}): Promise<{ expired: number; deleted: number; skipped: number }> {
    const batch = options.batch ?? 100;
    if (!Number.isSafeInteger(batch) || batch < 1 || batch > 1000) invalid();
    const at = this.now();
    if (!isIntentDate(at)) invalid();
    const expired = await this.cleanup.expirePastHard(at, batch);
    let deleted = 0, skipped = 0;
    for (const id of await this.cleanup.listDeletable(at, batch)) {
      let result: "deleted" | "skipped";
      try { result = await this.cleanup.deleteRetained(id, at); } catch { result = "skipped"; }
      if (result === "deleted") deleted++; else skipped++;
    }
    return { expired, deleted, skipped };
  }

  /** The supported direct token deletion; a bare DELETE of a token with linked
   *  action intents fails closed at statement end under NO ACTION. */
  async deleteTokenOrdered(binding: ApiTokenActionBinding): Promise<boolean> {
    if (!validBinding(binding)) invalid();
    try { return await this.cleanup.deleteTokenOrdered({ ...binding }); }
    catch { throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE"); }
  }
}
