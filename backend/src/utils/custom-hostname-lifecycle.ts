/** Pure custom-hostname lifecycle rules (docs/design/
 *  publishing-custom-hostname-reconciliation.md sections 4, 5 and 6). Leaf
 *  module: the Cloudflare adapter, the publishing and reconciliation services
 *  and the repositories all import these; nothing here imports back. */
import { createHash } from "node:crypto";

/** Every multi-statement custom-domain transaction ends by its total deadline
 *  (decision R22). The repositories translate SQLSTATE 55P03/57014, an
 *  exhausted deadline and a timed-out pool checkout into this error; the
 *  three domain routes answer `503 CUSTOM_DOMAIN_BUSY` (decision R15). */
export class CustomDomainBusyError extends Error {
  readonly code = "CUSTOM_DOMAIN_BUSY";
  constructor(readonly reason: "deadline" | "checkout" | "lock" | "statement" | "unavailable" = "deadline") {
    super("Custom domain is busy; try again");
  }
}

/** The total deadline passed while COMMIT was in flight: the connection was
 *  destroyed, but the server may already have committed. Never mapped to the
 *  "definitely not applied" 503; it surfaces as an ordinary server error. */
export class CustomDomainOutcomeUnknownError extends Error {
  constructor() {
    super("Custom domain transaction outcome is unknown");
  }
}

/** A verify or refresh refused by the per-user custom-domain check budget
 *  (docs/design/api-token-publishing-domain.md decision 3a): no DNS lookup,
 *  provider call or write happened. `retryAfter` is whole seconds until the
 *  user's window ends, from the database clock (1..window). Sessions and API
 *  tokens get the same `429 CUSTOM_DOMAIN_CHECK_RATE_LIMITED`. */
export class CustomDomainCheckRateLimitedError extends Error {
  readonly code = "CUSTOM_DOMAIN_CHECK_RATE_LIMITED";
  constructor(readonly retryAfter: number) {
    super("Too many custom-domain checks; try again later");
  }
}

/** The per-user budget for custom-domain verify and refresh, which both may
 *  call DNS and the shared Cloudflare zone API: at most `maximum` charged
 *  requests per user in each fixed `windowSeconds` window, verify and refresh
 *  combined, sessions and API tokens combined. */
export const CUSTOM_DOMAIN_CHECK_BUDGET = Object.freeze({ maximum: 10, windowSeconds: 300 });

/** The sweep or operator singleton lock could not be connected or queried
 *  within its bound; the dedicated client was closed. */
export class CustomHostnameSingletonTimeoutError extends Error {
  constructor() {
    super("Custom-hostname singleton lock timed out");
  }
}

/** Total deadlines and per-call provider bounds, in milliseconds (section 6.4
 *  and decision R9). Tests scale them down; the production composition uses
 *  these values. */
export const CUSTOM_DOMAIN_DEADLINES = Object.freeze({
  verifiedMarkMs: 40_000,
  domainSaveMs: 10_000,
  routingPersistMs: 5_000,
  guardedDeleteMs: 40_000,
  sweepStatementMs: 10_000,
  providerCallMs: 10_000,
  /** The check-budget charge (decision 3a of the H/3 design): its own short
   *  transaction before any DNS or provider call. */
  checkBudgetMs: 5_000,
});
export type CustomDomainDeadlines = { -readonly [K in keyof typeof CUSTOM_DOMAIN_DEADLINES]: number };

/** Grace period G (decision R1): report classification and operator deletes
 *  never treat an object younger than this as an orphan. */
export const CUSTOM_HOSTNAME_GRACE_MS = 30 * 60_000;

/** A total deadline shared by a transaction's checkout, statements and (for a
 *  guarded delete) provider calls. */
export interface TransactionDeadline {
  /** Milliseconds left; 0 or less means the budget is exhausted. */
  remaining(): number;
}

/** The default clock for elapsed-time and deadline arithmetic (MED-592): a
 *  monotonic source, so an NTP step or a manual wall-clock change can neither
 *  end a budget early nor extend it. Wall time (`Date.now()`) stays for stored
 *  timestamps and for comparisons against provider or database timestamps. */
export const monotonicNow = (): number => performance.now();

export function createDeadline(totalMs: number, now: () => number = monotonicNow): TransactionDeadline {
  const end = now() + totalMs;
  return { remaining: () => end - now() };
}

/** Hostname statuses a profile may store (decision R29, fail closed): drawn
 *  from Cloudflare's 16-value custom-hostname status enum. Every other enum
 *  value, a missing status and an unrecognized value are refused. Changing
 *  this list is a reviewed design change. */
export const ADOPTABLE_HOSTNAME_STATUSES: readonly string[] = Object.freeze([
  "active", "active_redeploying", "pending", "pending_provisioned", "provisioned",
]);

/** The remaining (refused) values of the cited enum, for tests and reports. */
export const REFUSED_HOSTNAME_STATUSES: readonly string[] = Object.freeze([
  "moved", "pending_deletion", "deleted", "pending_blocked", "pending_migration", "blocked",
  "test_pending", "test_active", "test_active_apex", "test_blocked", "test_failed",
]);

/** Secondary SSL deny-list: refuses an otherwise adoptable object. */
export const TEARDOWN_SSL_STATUSES: readonly string[] = Object.freeze([
  "pending_deletion", "deleted", "deletion_timed_out", "pending_cleanup", "deactivating",
]);

/** Section 5, rule 4: present and allow-listed hostname status, and no SSL
 *  teardown status. */
export function customHostnameAdoptable(state: { status: string | null; sslStatus: string | null }): boolean {
  if (typeof state.status !== "string" || !ADOPTABLE_HOSTNAME_STATUSES.includes(state.status)) return false;
  return !(typeof state.sslStatus === "string" && TEARDOWN_SSL_STATUSES.includes(state.sslStatus));
}

/** The guarded delete's confirming read (rule 1, step 6): the object shows a
 *  teardown state. */
export function customHostnameInTeardown(state: { status: string | null; sslStatus: string | null }): boolean {
  return state.status === "pending_deletion" || state.status === "deleted" ||
    (typeof state.sslStatus === "string" && TEARDOWN_SSL_STATUSES.includes(state.sslStatus));
}

/** Section 4: Filestor-owned when the v1 marker is present, or a legacy
 *  object carries a string `filestor_user_id` (decision R4). */
export function customHostnameOwned(metadata: Record<string, unknown> | null | undefined): boolean {
  if (!metadata || typeof metadata !== "object") return false;
  return metadata.filestor_managed === "v1" || typeof metadata.filestor_user_id === "string";
}

/** The metadata's Filestor user ID, when it carries one. */
export function customHostnameMetadataUserId(metadata: Record<string, unknown> | null | undefined): string | null {
  return metadata && typeof metadata.filestor_user_id === "string" ? metadata.filestor_user_id : null;
}

const RFC3339 = /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/;
const FUTURE_SKEW_MS = 5 * 60_000;

/** A provider `created_at`, accepted only as valid RFC 3339 no later than
 *  now + 5 min (sweep step 6c). Anything else is missing: never "old". */
export function validProviderCreatedAt(raw: unknown, nowMs: number): Date | null {
  if (typeof raw !== "string" || !RFC3339.test(raw)) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed) || parsed > nowMs + FUTURE_SKEW_MS) return null;
  return new Date(parsed);
}

/** The sweep's target fingerprint (decision R16): the first 16 hex characters
 *  of SHA-256 over the API base URL, zone and account. The API token is not
 *  part of it. */
export function customHostnameTargetFingerprint(target: { apiBaseUrl: string; zoneId: string; accountId: string }): string {
  return createHash("sha256")
    .update(`filestor.custom-hostname-sweep.v1\0${target.apiBaseUrl}\0${target.zoneId}\0${target.accountId}`)
    .digest("hex")
    .slice(0, 16);
}

/** The retryable routing error a refused (teardown, missing or unrecognized)
 *  lifecycle persists (section 5, rule 4). */
export const CUSTOM_HOSTNAME_RESET_MESSAGE = "Routing for this domain is being reset; refresh again shortly";
