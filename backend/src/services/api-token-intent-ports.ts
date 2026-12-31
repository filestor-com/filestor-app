import type { ApiTokenBinding, ApiTokenMintSelection } from "./api-token-lifecycle-ports";
import type { UnitOfWork } from "./unit-of-work";
import type { ApiTokenActionExpectation, ApiTokenActionRequestRecord, ApiTokenActionTokenFacts } from "./api-token-action-proof-ports";

export { API_TOKEN_INTENT_LIMITS } from "../../shared/src/api-tokens";
import { API_TOKEN_INTENT_LIMITS as SHIPPED_INTENT_LIMITS } from "../../shared/src/api-tokens";
/** Intent/attempt pending and completed-proof lifetimes. Production always uses
 *  the shipped API_TOKEN_INTENT_LIMITS. Only the browser test fixture's
 *  composition passes shorter ones (docs/design/ci-api-token-browser-window.md);
 *  no environment variable, config file or flag can select them. */
export interface ApiTokenWindowLimits { readonly pendingMs: number; readonly proofMs: number }
/** Accepts the shipped limits or shorter whole-second ones; never longer. */
export function requireApiTokenWindowLimits(limits: ApiTokenWindowLimits): ApiTokenWindowLimits {
  const valid = (value: unknown, max: number) => Number.isSafeInteger(value) && (value as number) >= 1000 && (value as number) <= max && (value as number) % 1000 === 0;
  if (!limits || !valid(limits.pendingMs, SHIPPED_INTENT_LIMITS.pendingMs) || !valid(limits.proofMs, SHIPPED_INTENT_LIMITS.proofMs)) {
    throw new Error("API token window limits refused");
  }
  return Object.freeze({ pendingMs: limits.pendingMs, proofMs: limits.proofMs });
}
export const API_TOKEN_ATTEMPT_STATES = ["pending", "first_factor_complete", "challenge_bound", "verified", "consumed", "invalid", "canceled", "superseded", "expired"] as const;
export type ApiTokenAttemptState = typeof API_TOKEN_ATTEMPT_STATES[number];
export type ApiTokenIntentState = "active" | "consumed" | "invalid" | "canceled" | "superseded" | "expired";
export type ApiTokenTerminalState = Exclude<ApiTokenIntentState, "active" | "consumed">;
export type ApiTokenFirstFactor = "email" | "username" | "google";
/** J/4 discriminator. Mint rows keep every D/1 rule; action rows carry no mint
 *  selection and bind one action request by its keyed digest (§4.4). */
export type ApiTokenIntentPurpose = "mint" | "action";

/** Storage association only. This record is never proof of successful auth. */
export interface ApiTokenIntentRecord extends ApiTokenBinding, ApiTokenMintSelection {
  readonly id: string;
  readonly initialSessionId: string;
  readonly requestHash: string;
  readonly correlationHash: string;
  readonly createdAt: Date;
  readonly pendingExpiresAt: Date;
  readonly state: ApiTokenIntentState;
  readonly version: number;
}

/** J/4 approval intent (`purpose = 'action'`). `requestHash` is the bound
 *  request's action digest. Storage association only, never proof; J/4.3
 *  owns its creation route and the purpose-aware D/3/D/4 paths. */
export interface ApiTokenActionIntentRecord extends ApiTokenBinding {
  readonly id: string;
  readonly purpose: "action";
  readonly actionRequestId: string;
  readonly initialSessionId: string;
  readonly requestHash: string;
  readonly correlationHash: string;
  readonly createdAt: Date;
  readonly pendingExpiresAt: Date;
  readonly state: ApiTokenIntentState;
  readonly version: number;
}

export interface ApiTokenAttemptRecord {
  readonly id: string;
  readonly intentId: string;
  readonly userId: string;
  readonly initialSessionId: string;
  readonly state: ApiTokenAttemptState;
  readonly version: number;
  /** REQUIRED snapshot supplied by D/2 at admission, never defaulted to zero. */
  readonly securityEpoch: string;
  readonly mfaRequired: boolean;
  readonly createdAt: Date;
  readonly pendingExpiresAt: Date;
  /** Bound before dispatch at attempt admission, never chosen by a callback. */
  readonly firstFactor: ApiTokenFirstFactor;
  readonly invocationId: string;
  readonly firstFactorCompletedAt: Date | null;
  /** Hash of the exact challenge identity; no cookie/code/challenge secret. */
  readonly challengeHash: string | null;
  readonly challengeBoundAt: Date | null;
  readonly challengeConsumedAt: Date | null;
  readonly finalSessionId: string | null;
  readonly authenticatedAt: Date | null;
  readonly proofExpiresAt: Date | null;
  readonly finishedAt: Date | null;
}

export interface ApiTokenIntentExpectation extends ApiTokenBinding {
  readonly intentId: string;
  readonly initialSessionId: string;
  readonly requestHash: string;
  readonly intentVersion: number;
  /** J/4.3 purpose discriminator. Absent: a mint intent (every D/1–D/5 mint
   *  expectation, unchanged). Present: an approval intent (`purpose =
   *  'action'`) bound to exactly this action request. The repository matches
   *  the row's purpose to it, so a mint expectation never selects an action
   *  row and vice versa. */
  readonly actionRequestId?: string;
}
export interface ApiTokenAttemptExpectation extends ApiTokenIntentExpectation {
  readonly attemptId: string;
  readonly attemptVersion: number;
  readonly state: ApiTokenAttemptState;
}

/** Evidence-shaped storage data is NOT an authority adapter. D/3 and D/4
 * must establish provenance before constructing a transition. No production
 * service in D/1 creates first-factor, MFA, final-session or mint proof. */
export type ApiTokenAttemptTransition =
  | { readonly to: "first_factor_complete"; readonly at: Date; readonly firstFactor: ApiTokenFirstFactor; readonly invocationId: string }
  | { readonly to: "challenge_bound"; readonly at: Date; readonly challengeHash: string }
  | { readonly to: "verified"; readonly at: Date; readonly finalSessionId: string; readonly challengeConsumedAt: Date | null }
  | { readonly to: "consumed"; readonly at: Date }
  | { readonly to: ApiTokenTerminalState; readonly at: Date };

export interface ApiTokenIntentTransactionPort {
  /** Same owning-user lock as B/2; then security state, exact member and both session parents,
   * before touching any intent/attempt. D/4 constructor-fixed reservation mode
   * also freezes the exact org before member and mutable session state. Reserve the final session here for any
   * transition carrying it; late upgrades are rejected. Same-user FK locking
   * is not final-session authentication/provenance validation. */
  lockBinding(binding: ApiTokenBinding & { initialSessionId: string; finalSessionId?: string }, now: Date): Promise<boolean>;
  /** Primary epoch under owner/security locks; absence throws, never zero-fills. */
  lockedSecurityEpoch(): Promise<string>;
  /** Atomic replacement: supersede prior active intent/attempt for session. */
  replaceIntent(record: ApiTokenIntentRecord): Promise<void>;
  findIntent(expected: ApiTokenIntentExpectation): Promise<ApiTokenIntentRecord | null>;
  /** Snapshot has no default; D/2 owns the atomic authoritative epoch read. */
  admitAttempt(expected: ApiTokenIntentExpectation, row: ApiTokenAttemptRecord): Promise<ApiTokenIntentRecord | null>;
  findAttempt(expected: ApiTokenAttemptExpectation): Promise<ApiTokenAttemptRecord | null>;
  /** Save a state-machine result with exact state/version/attempt CAS. This
   * does not establish provenance; D/4 must share its token transaction. */
  compareAndSwapAttempt(expected: ApiTokenAttemptExpectation, next: ApiTokenAttemptRecord, at: Date): Promise<ApiTokenAttemptRecord | null>;
  /** Expiry uses the active attempt's pending/proof deadline, or the intent's
   * admission deadline only when no active attempt remains. */
  terminateIntent(expected: ApiTokenIntentExpectation, state: ApiTokenTerminalState, at: Date): Promise<boolean>;

  // J/4.3 approval-intent methods (§4.4, A.2, A.3). Optional so mint-only
  // adapters and fixtures stay unchanged; a purpose='action' path refuses
  // when its adapter lacks them. Each requires the binding lock above.
  /** The active approval intent matched by an action expectation. */
  findActionIntent?(expected: ApiTokenIntentExpectation): Promise<ApiTokenActionIntentRecord | null>;
  /** D/3 admission of an approval intent's attempt; same CAS as admitAttempt. */
  admitActionAttempt?(expected: ApiTokenIntentExpectation, row: ApiTokenAttemptRecord): Promise<ApiTokenActionIntentRecord | null>;
  /** Supersedes the session's active intent (any purpose) and its attempts,
   *  then locks the bound action request FOR UPDATE (intent → attempt →
   *  request) and inserts the new approval intent. Returns the request as
   *  locked before the insert, or null (nothing inserted) when absent. */
  replaceActionIntent?(record: ApiTokenActionIntentRecord): Promise<ApiTokenActionRequestRecord | null>;
  /** Plain read of the expectation's action request (no lock): D/4 checks run
   *  before the attempt CAS, and the request lock must stay last. */
  readActionRequest?(expected: ApiTokenIntentExpectation): Promise<ApiTokenActionRequestRecord | null>;
  /** The expectation's action request FOR UPDATE: call only after every
   *  intent, attempt and provenance lock of the transaction. */
  lockActionRequest?(expected: ApiTokenIntentExpectation): Promise<ApiTokenActionRequestRecord | null>;
  compareAndSwapActionRequest?(expected: ApiTokenActionExpectation, next: ApiTokenActionRequestRecord): Promise<ApiTokenActionRequestRecord | null>;
  /** Plain read of the requesting token, serialized by the held owner and
   *  member locks (revocation and membership deletion take them first). */
  actionTokenFacts?(binding: ApiTokenBinding & { tokenId: string }): Promise<ApiTokenActionTokenFacts | null>;
}

export type ApiTokenIntentUnitOfWork = UnitOfWork<{ intents: ApiTokenIntentTransactionPort }>;

export interface EphemeralApiTokenCorrelation { reveal(): string; }
export interface ApiTokenIntentCryptoPort {
  generateId(): string;
  generateCorrelation(): EphemeralApiTokenCorrelation;
  hashCorrelation(value: unknown): string | null;
  verifyCorrelation(value: unknown, storedHash: unknown): boolean;
  hashSelection(selection: ApiTokenMintSelection, context?: string): string;
}
