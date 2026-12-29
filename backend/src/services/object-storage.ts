// Leaf module shared by the object-storage adapter and the services
// that orchestrate it. Holds the S3-SDK error classifiers and the
// object-storage path predicate — everything here is dependency-free
// so both sides of the RootService ↔ R2StorageService port boundary
// can import it without creating a runtime cycle.
import { hasDangerousPercentEncoding, hasDotDotSegment } from "@filestor/shared/paths";

/** Thrown when the provider's S3 API returns 501 / NotImplemented for a
 *  versioning call. Cloudflare R2 doesn't implement bucket versioning at
 *  all (no dashboard toggle, no API equivalent) — file version history is
 *  structurally unavailable on R2-backed roots. For other S3-compatible
 *  providers the same response means the operator needs to enable
 *  versioning at the provider level. The route layer catches this by
 *  class and renders the appropriate message. */
export class VersioningNotSupportedError extends Error {
  readonly code = "VERSIONING_NOT_SUPPORTED" as const;
  constructor(provider: "r2" | "s3") {
    super(
      provider === "r2"
        ? "Cloudflare R2 doesn't support bucket versioning. File version history is unavailable on R2-backed roots; switch to AWS S3 (or another S3-compatible provider that supports versioning) if you need it."
        : "This bucket's S3 API doesn't support PutBucketVersioning (501 NotImplemented). Enable versioning at the provider level and reload.",
    );
  }
}

export function isNotImplementedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e.name === "NotImplemented" ||
    e.Code === "NotImplemented" ||
    e.$metadata?.httpStatusCode === 501
  );
}

export function isNoSuchCorsConfiguration(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; Code?: string };
  // Match strictly on the error name/code. A bare 404 from S3 is more
  // likely NoSuchBucket (bucket gone) than NoSuchCORSConfiguration, and
  // we don't want to silently report a missing bucket as "no CORS
  // rules" — the caller would surface the wrong actionable message.
  return e.name === "NoSuchCORSConfiguration" || e.Code === "NoSuchCORSConfiguration";
}

/** True when the S3 SDK error is a permissions denial. Used by the
 *  CORS + versioning probes to decide whether to fall back to a less-
 *  privileged check (object-level for CORS) or just hide the chip
 *  (versioning has no object-level fallback). Matches strictly on the
 *  S3 error name/code — a bare HTTP 403 can come from a CDN/WAF/proxy
 *  in front of S3 and shouldn't be silently classified as a bucket
 *  permission issue. */
export function isAccessDeniedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; Code?: string };
  return e.name === "AccessDenied" || e.Code === "AccessDenied";
}

/**
 * Refuses paths that would let the ACL prefix-match see different
 * bytes than the storage layer eventually requests.
 *
 *  - DANGEROUS percent-encoded bytes — `%2e` (`.`), `%2f` (`/`),
 *    `%5c` (`\`), and any control character (`%00`–`%1f`, `%7f`).
 *    A bare `%` followed by non-hex (e.g. `100% complete.pdf`) is
 *    PRESERVED because S3/R2 object names legitimately contain
 *    literal `%`. Pre-fix the predicate rejected ANY `%`, breaking
 *    those names — PR review follow-up on PR #67.
 *  - Control characters and NUL — break path semantics; never
 *    valid in user input.
 *  - `..` segments. These are already filtered downstream
 *    (`hasDotDot` in acl.service), but rejecting them at the
 *    resolution boundary fails closed earlier and gives consistent
 *    behavior across ACL / storage layers.
 *  - Backslashes — Windows-style separators that the rest of the
 *    code treats as data but some SDKs may interpret.
 */
export function isCanonicalObjectStoragePath(targetPath: string): boolean {
  if (typeof targetPath !== "string" || targetPath.length === 0) return false;
  if (hasDangerousPercentEncoding(targetPath)) return false;
  if (targetPath.includes("\\")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(targetPath)) return false;
  // Reject explicit `..` segments. We split on `/` so a literal "foo..bar"
  // (a legitimate filename containing dots) is preserved.
  if (hasDotDotSegment(targetPath)) return false;
  return true;
}
