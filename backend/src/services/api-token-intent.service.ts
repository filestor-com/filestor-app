import type { ApiTokenBinding, ApiTokenMintSelection } from "./api-token-lifecycle-ports";
import { prepareApiTokenSelection } from "./api-token.service";
import { API_TOKEN_INTENT_LIMITS } from "./api-token-intent-ports";
import type { ApiTokenAttemptRecord, ApiTokenAttemptTransition, ApiTokenIntentRecord, ApiTokenIntentCryptoPort, ApiTokenFirstFactor, ApiTokenWindowLimits } from "./api-token-intent-ports";
import type { ApiTokenActionIntentRecord } from "./api-token-intent-ports";

export class ApiTokenIntentError extends Error {
  constructor() { super("API token reauthentication required"); this.name = "ApiTokenIntentError"; }
}

export const isIntentId = (value: unknown): value is string => typeof value === "string" && value.length === 22 && /^[A-Za-z0-9_-]{21}[AQgw]$/.test(value);
export const isIntentHash = (value: unknown): value is string => typeof value === "string" && value.length === 64 && /^[0-9a-f]{64}$/.test(value);
export const isIntentDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
export const isIntentEpoch = (value: unknown): value is string => typeof value === "string" && /^(0|[1-9][0-9]{0,18})$/.test(value)
  && BigInt(value) <= 9_223_372_036_854_775_807n && BigInt(value).toString() === value;
export const isAttemptActive = (state: string): boolean => ["pending", "first_factor_complete", "challenge_bound", "verified"].includes(state);

/** Pure state machine/preparation only. It cannot authorize, persist, consume
 * credentials or call Better Auth. Forward transitions below merely validate
 * storage shape; D/2–D/4 must prove epoch/factors/final session independently. */
export class ApiTokenIntentStateMachine {
  static pendingIntent(input: ApiTokenBinding & ApiTokenMintSelection & {
    id: string; initialSessionId: string; correlationHash: string; context?: string;
  }, now: Date, crypto: ApiTokenIntentCryptoPort, limits: ApiTokenWindowLimits = API_TOKEN_INTENT_LIMITS): ApiTokenIntentRecord {
    if (!isIntentDate(now) || !isIntentId(input.id) || !isIntentHash(input.correlationHash)
      || [input.userId, input.organizationId, input.memberId, input.initialSessionId].some(value => typeof value !== "string" || !value)) throw new ApiTokenIntentError();
    const canonical = prepareApiTokenSelection(input, now);
    if (canonical.name !== input.name || JSON.stringify(canonical.scopes) !== JSON.stringify(input.scopes)) throw new ApiTokenIntentError();
    const requestHash = crypto.hashSelection(canonical, input.context);
    if (!isIntentHash(requestHash)) throw new ApiTokenIntentError();
    return { id: input.id, userId: input.userId, organizationId: input.organizationId, memberId: input.memberId,
      initialSessionId: input.initialSessionId, correlationHash: input.correlationHash, ...canonical, requestHash,
      createdAt: new Date(now), pendingExpiresAt: new Date(now.getTime() + limits.pendingMs), state: "active", version: 0 };
  }

  /** J/4 (A.1, decision 19): an approval intent never outlives its request's
   *  admission. Its pending deadline is min(now + 10 min, admission) and must
   *  be after `now`; `created_at` is never backdated. `pendingIntent` above is
   *  unchanged. Storage preparation only: J/4.3 owns the route that persists
   *  it after locking the request and checking its live state. */
  static pendingActionIntent(input: ApiTokenBinding & {
    id: string; initialSessionId: string; correlationHash: string; actionRequestId: string; actionDigest: string;
  }, admissionExpiresAt: Date, now: Date): ApiTokenActionIntentRecord {
    if (!isIntentDate(now) || !isIntentDate(admissionExpiresAt) || !isIntentId(input.id) || !isIntentId(input.actionRequestId)
      || !isIntentHash(input.correlationHash) || !isIntentHash(input.actionDigest)
      || [input.userId, input.organizationId, input.memberId, input.initialSessionId].some(value => typeof value !== "string" || !value)) throw new ApiTokenIntentError();
    const pendingExpiresAt = new Date(Math.min(now.getTime() + API_TOKEN_INTENT_LIMITS.pendingMs, admissionExpiresAt.getTime()));
    if (!(pendingExpiresAt > now)) throw new ApiTokenIntentError();
    return { id: input.id, purpose: "action", actionRequestId: input.actionRequestId, userId: input.userId,
      organizationId: input.organizationId, memberId: input.memberId, initialSessionId: input.initialSessionId,
      correlationHash: input.correlationHash, requestHash: input.actionDigest, createdAt: new Date(now), pendingExpiresAt,
      state: "active", version: 0 };
  }

  /** J/4.3: reads only the purpose-independent intent columns, so an
   *  approval intent admits an attempt through the same rule. */
  static pendingAttempt(intent: Pick<ApiTokenIntentRecord, "id" | "userId" | "initialSessionId" | "state" | "createdAt" | "pendingExpiresAt">, input: { id: string; securityEpoch: string; mfaRequired: boolean; firstFactor: ApiTokenFirstFactor; invocationId: string }, now: Date,
    limits: ApiTokenWindowLimits = API_TOKEN_INTENT_LIMITS): ApiTokenAttemptRecord {
    if (intent.state !== "active" || !isIntentId(input.id) || !isIntentEpoch(input.securityEpoch) || typeof input.mfaRequired !== "boolean"
      || !["email", "username", "google"].includes(input.firstFactor) || !isIntentId(input.invocationId)
      || !isIntentDate(now) || now < intent.createdAt || now >= intent.pendingExpiresAt) throw new ApiTokenIntentError();
    return {
      id: input.id, intentId: intent.id, userId: intent.userId, initialSessionId: intent.initialSessionId,
      securityEpoch: input.securityEpoch, mfaRequired: input.mfaRequired, state: "pending", version: 0,
      createdAt: new Date(now), pendingExpiresAt: new Date(now.getTime() + limits.pendingMs),
      firstFactor: input.firstFactor, invocationId: input.invocationId, firstFactorCompletedAt: null, challengeHash: null,
      challengeBoundAt: null, challengeConsumedAt: null, finalSessionId: null,
      authenticatedAt: null, proofExpiresAt: null, finishedAt: null,
    };
  }

  static transition(row: ApiTokenAttemptRecord, change: ApiTokenAttemptTransition, limits: ApiTokenWindowLimits = API_TOKEN_INTENT_LIMITS): ApiTokenAttemptRecord {
    const at = change.at;
    if (!isAttemptActive(row.state) || !isIntentEpoch(row.securityEpoch) || typeof row.mfaRequired !== "boolean"
      || !isIntentDate(row.createdAt) || !isIntentDate(row.pendingExpiresAt) || !isIntentId(row.invocationId)
      || !["email", "username", "google"].includes(row.firstFactor)
      || !Number.isSafeInteger(row.version) || row.version < 0 || row.version >= 2_147_483_647
      || !isIntentDate(at) || at < row.createdAt) throw new ApiTokenIntentError();
    for (const previous of [row.firstFactorCompletedAt, row.challengeBoundAt, row.challengeConsumedAt, row.authenticatedAt]) {
      if (previous && (!isIntentDate(previous) || at < previous)) throw new ApiTokenIntentError();
    }
    const deadline = row.state === "verified" ? row.proofExpiresAt : row.pendingExpiresAt;
    if (!isIntentDate(deadline) || (change.to === "expired" ? at < deadline : at >= deadline)) throw new ApiTokenIntentError();
    const next = { ...row, version: row.version + 1, state: change.to };
    switch (change.to) {
      case "first_factor_complete":
        if (row.state !== "pending" || !["email", "username", "google"].includes(change.firstFactor) || !isIntentId(change.invocationId)
          || change.firstFactor !== row.firstFactor || change.invocationId !== row.invocationId) throw new ApiTokenIntentError();
        return { ...next, firstFactor: change.firstFactor, invocationId: change.invocationId, firstFactorCompletedAt: new Date(at) };
      case "challenge_bound":
        if (row.state !== "first_factor_complete" || !row.mfaRequired || !row.firstFactorCompletedAt || at < row.firstFactorCompletedAt || !isIntentHash(change.challengeHash)) throw new ApiTokenIntentError();
        return { ...next, challengeHash: change.challengeHash, challengeBoundAt: new Date(at) };
      case "verified": {
        const factorValid = row.mfaRequired
          ? row.state === "challenge_bound" && row.challengeHash && row.challengeBoundAt && isIntentDate(change.challengeConsumedAt)
            && change.challengeConsumedAt >= row.challengeBoundAt && change.challengeConsumedAt <= at
          : row.state === "first_factor_complete" && change.challengeConsumedAt === null;
        if (!factorValid || !row.firstFactorCompletedAt || at < row.firstFactorCompletedAt || typeof change.finalSessionId !== "string" || !change.finalSessionId
          || change.finalSessionId === row.initialSessionId) throw new ApiTokenIntentError();
        return { ...next, finalSessionId: change.finalSessionId, challengeConsumedAt: change.challengeConsumedAt && new Date(change.challengeConsumedAt),
          authenticatedAt: new Date(at), proofExpiresAt: new Date(at.getTime() + limits.proofMs) };
      }
      case "consumed":
        if (row.state !== "verified" || !row.authenticatedAt || at < row.authenticatedAt || !row.finalSessionId
          || row.finalSessionId === row.initialSessionId || !row.firstFactorCompletedAt || !row.invocationId || !row.firstFactor
          || (row.mfaRequired && (!row.challengeHash || !row.challengeBoundAt || !row.challengeConsumedAt))) throw new ApiTokenIntentError();
        return { ...next, finishedAt: new Date(at) };
      case "invalid": case "canceled": case "superseded": case "expired":
        return { ...next, finishedAt: new Date(at) };
      default: throw new ApiTokenIntentError();
    }
  }
}
