/** HTTP adapter for the public-link policy service — maps
 *  transport-neutral verdicts onto Elysia `set.status` and owns the
 *  share/publish rate limiter. Lives in middleware/ (not presenters/):
 *  presenters are pure domain→DTO mappers; this file touches request
 *  state and service error classes. */

import { maybeRateLimit } from "../security";
import { isPublicLinkExpiry } from "@filestor/shared/public-links";
import type { BillingWriteGate } from "../services/access-policy.service";
import type { FileSystemService } from "../services/filesystem.service";
import { resolvePublicLinkSource as resolvePublicLinkSourceVerdict } from "../services/public-link-policy.service";
import {
  ShareExpiredError,
  ShareNotFoundError,
  ShareRevokedError,
} from "../services/shares.service";

export function validatePublicLinkExpiry(
  value: number | null | undefined,
  set: { status?: number | string },
): boolean {
  if (value !== undefined && isPublicLinkExpiry(value)) return true;
  set.status = 400;
  return false;
}

/** HTTP adapter over the transport-neutral policy service — preserves
 *  the pre-refactor signature so share/publish routes stay unchanged.
 *  The verdict's status goes onto `set`; the response body is the
 *  caller-worded `{ error }`. */
export async function resolvePublicLinkSource(params: {
  organizationId: string;
  member: { role: string };
  billingAuthorized: boolean;
  path: string;
  fsService: FileSystemService;
  billingWriteGate: BillingWriteGate;
  requireMarkdown?: boolean;
  missingMessage: string;
  nonFileMessage: string;
  set: { status?: number | string };
}): Promise<
  | { ok: true; filename: string }
  | { ok: false; response: { error: string } }
> {
  const verdict = await resolvePublicLinkSourceVerdict(params);
  if (verdict.ok) return verdict;
  params.set.status = verdict.status;
  return { ok: false, response: { error: verdict.error } };
}

export function createPublicLinkRateLimiter(): (request: Request) => Response | null {
  const windowMs = 60_000;
  const override = Number(process.env.RATE_LIMIT_SHARE_MAX);
  const maxPerWindow = Number.isFinite(override) && override > 0 ? override : 60;
  return (request) => maybeRateLimit(request, "share", windowMs, maxPerWindow);
}

export async function resolvePublicLinkOr404<T>(
  resolve: () => Promise<T>,
  set: { status?: number | string },
): Promise<T | null> {
  try {
    return await resolve();
  } catch (error) {
    if (
      error instanceof ShareNotFoundError ||
      error instanceof ShareExpiredError ||
      error instanceof ShareRevokedError
    ) {
      set.status = 404;
      return null;
    }
    throw error;
  }
}
