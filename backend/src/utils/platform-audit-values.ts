/** K/1b bounded platform-audit and retention values
 *  (docs/design/api-token-platform-authority.md §6.3 and §8, decisions 23 and
 *  29). Pure helpers shared by the services (the audit subject, the effective
 *  retention) and the approval-display presenter (the bounded `from`), so the
 *  page, the service and the 0047 CHECKs agree on every stored value.
 *  Leaf module: only `node:crypto` for the unkeyed SHA-256. */
import { createHash } from "node:crypto";

export const AUDIT_RETENTION_SETTING = "audit_retention_days";
export const DEFAULT_RETENTION_DAYS = 90;
export const MIN_RETENTION_DAYS = 7;
export const MAX_RETENTION_DAYS = 3650; // 10 years — operator's choice
/** The largest effective value recorded or displayed as a decimal: exactly
 *  representable, 1–15 digits. */
export const RETENTION_EXACT_MAX = 999_999_999_999_999;

/** Unkeyed SHA-256 of the UTF-8 value, as `h:` and 64 lowercase hex digits.
 *  Unkeyed on purpose: an investigator recomputes it from a backup. */
export const hashedAuditValue = (value: string): string => `h:${createHash("sha256").update(value, "utf8").digest("hex")}`;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/** Decision 23: a release ID or version is recorded raw when it has 1–64
 *  characters (code points) and no control character, otherwise in `h:` form. */
export function opaqueAuditValue(value: string): string {
  const length = [...value].length;
  return length >= 1 && length <= 64 && !CONTROL.test(value) ? value : hashedAuditValue(value);
}

/** Decision 23: the stored hash lowercased when it is 64 hex digits, otherwise
 *  (a legacy value) in `h:` form. */
export function auditArtifactSha256(value: string): string {
  return /^[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : hashedAuditValue(value);
}

/** The effective retention of a stored raw value, exactly as
 *  `AuditService.getRetentionDays` computes it: `parseInt(raw, 10)`, or 90 when
 *  the row is absent or the value is empty, not finite or below 7. There is
 *  NO upper bound: a legacy value above 3650 is effective as `parseInt` reads it. */
export function effectiveRetentionDays(raw: string | null): number {
  if (!raw) return DEFAULT_RETENTION_DAYS;
  const days = Number.parseInt(raw, 10);
  if (!Number.isFinite(days) || days < MIN_RETENTION_DAYS) return DEFAULT_RETENTION_DAYS;
  return days;
}

/** Decision 29 (audit `retention_from`) and the display's `from`: the effective
 *  predecessor value as a decimal when it is 7 to 999,999,999,999,999,
 *  otherwise `h:` and the SHA-256 of the stored raw string. */
export function boundedRetentionValue(raw: string | null): number | string {
  const days = effectiveRetentionDays(raw);
  return Number.isSafeInteger(days) && days >= MIN_RETENTION_DAYS && days <= RETENTION_EXACT_MAX ? days : hashedAuditValue(raw ?? "");
}

/** The retention pre-state key (decision 10): `["retention", <stored raw value,
 *  or "" when no row>]`. */
export function retentionPreStateIds(raw: string | null): string[] {
  return [JSON.stringify(["retention", raw ?? ""])];
}

/** The bound raw value of a retention pre-state (`""` for no row). */
export function parseRetentionPreState(ids: readonly string[] | null): string {
  if (!Array.isArray(ids) || ids.length !== 1) throw new Error("Invalid retention pre-state");
  const parts = JSON.parse(ids[0]!) as unknown;
  if (!Array.isArray(parts) || parts.length !== 2 || parts[0] !== "retention" || typeof parts[1] !== "string") {
    throw new Error("Invalid retention pre-state");
  }
  return parts[1];
}

/** The validated new retention value: finite, 7–3650, floored; null otherwise. */
export function acceptedRetentionDays(requested: unknown): number | null {
  if (typeof requested !== "number" || !Number.isFinite(requested) || requested < MIN_RETENTION_DAYS || requested > MAX_RETENTION_DAYS) return null;
  return Math.floor(requested);
}
