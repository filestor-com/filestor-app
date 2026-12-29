// HTTP adapters for CustomDomainBusyError (docs/design/
// publishing-custom-hostname-reconciliation.md section 6.4, decision R15) and
// CustomDomainCheckRateLimitedError (docs/design/api-token-publishing-domain.md
// decision 3a). PUT /api/publish/domain, POST /api/publish/domain/verify and
// POST /api/publish/domain/refresh answer the same reply for sessions and
// API tokens. A 503 is a full rollback: nothing was written. A 429 made no
// DNS or provider call and wrote nothing.
import { CustomDomainBusyError, CustomDomainCheckRateLimitedError } from "../utils/custom-hostname-lifecycle";
import { replaceResponseHeaders, type ResponseHeaderRecord } from "./private-response-headers";

export type CustomDomainBusyResponseSet = { status?: number | string; headers: ResponseHeaderRecord };

/** The 503 body for a busy custom-domain transaction, or undefined for any
 *  other error (which the caller rethrows). Called from the route handler,
 *  so the headers belong to this reply only (never a group `onRequest`). */
export function customDomainBusyResponse(error: unknown, set: CustomDomainBusyResponseSet) {
  if (!(error instanceof CustomDomainBusyError)) return;
  set.status = 503;
  replaceResponseHeaders(set.headers, { "retry-after": "5", "cache-control": "no-store" });
  return { error: error.message, code: error.code };
}

/** The 429 for a verify or refresh refused by the per-user custom-domain
 *  check budget (docs/design/api-token-publishing-domain.md decision 3a), or
 *  undefined for any other error. Same reply for sessions and API tokens; the
 *  refused request made no DNS or provider call and wrote nothing. */
export function customDomainCheckLimitedResponse(error: unknown, set: CustomDomainBusyResponseSet) {
  if (!(error instanceof CustomDomainCheckRateLimitedError)) return;
  set.status = 429;
  replaceResponseHeaders(set.headers, { "retry-after": String(error.retryAfter), "cache-control": "no-store" });
  return { error: error.message, code: error.code };
}
