// Central domain-error → HTTP mapping. Domain classes stay in services/errors.ts.
//
// Two plugins consume applyDomainError:
//   - createDomainErrorPlugin (middleware/domain-errors.ts) — mounted
//     FIRST in createApp (app.ts), so it covers every route in the app,
//     public and protected; bare-Elysia factories that are also built
//     standalone (e.g. signup verification) mount it themselves too
//   - createAuthPlugin's global onError (middleware/auth-macro.ts) —
//     maps AuthError/AgentOfflineError, then falls back to the same
//     registry for factories built without createApp (route tests)
//
// `as: "global"` is NOT order-independent: in Elysia 1.4 a plugin's
// global onError only reaches routes registered AFTER its `.use()`.
// That is why the domain-error plugin must stay the first mount in
// createApp — a DomainError thrown by a route mounted above it is a 500.
//
// Services throw typed errors; controllers don't translate them — an
// error that escapes a handler lands on the global onError, which calls
// mapDomainError. Anything not listed here keeps the status-quo behavior
// (Elysia's default 500 or an explicit per-handler catch).
//
// Per-handler catches stay for mappings that are NOT route-invariant —
// see the "context-specific" list at the bottom of mapDomainError.

import { AGENT_DISCONNECTED } from "@filestor/shared/contracts";
import { AgentBusyError, AgentDisconnectedError } from "../services/agent-registry.service";
import { AgentTunnelHostnameError } from "../services/agent-tunnel.service";
import { ConversionBusyError, ConversionFailedError, LibreOfficeUnavailableError } from "../services/office-conversion.service";
import { StorageOperationNotSupportedError, UnsupportedStoragePathError } from "../services/filesystem.service";
import { InvalidFileNameError } from "../security";
import { CustomDomainRoutingError, CustomDomainTakenError, CustomDomainVerificationError, InvalidSlugError, InvalidTemplateError, SlugTakenError } from "../services/publish.service";
import { InvalidCustomDomainError } from "../utils/publish-domain";
import { ProviderUnsupportedError } from "../services/shares.service";
import { SearchUnavailableError } from "../services/search.service";
import { SignupIntentError } from "../services/signup-intent.service";
import { VerificationError } from "../services/signup-verification.service";
import { AlreadySubscribedError, AttachCheckoutError, NoSubscriptionToReactivateError, StripeConfigError, StripeScheduleLookupError, TeamMembersBlockDowngradeError } from "../services/stripe.service";

import { ContextError, DomainError, R2FolderSpellingError, RootInUseByAgentContextError, RootInUseByBoardsError, RootInUseByIssueDatabasesError } from "../services/errors";
import { BoardError } from "../services/board-errors";
import { IssueError } from "../services/issue-errors";

export type MappedErrorBody = { error: string; code?: string; conflict?: unknown };
export type MappedError = {
  status: number;
  body: MappedErrorBody;
  /** Extra response headers — e.g. Retry-After on saturated queues. */
  headers?: Record<string, string>;
};

/** Structural subset of Elysia's `set` used by applyDomainError. */
export interface ErrorResponseSet {
  status?: number | string;
  headers?: Record<string, string | number>;
}

/**
 * Shared onError body for every error-mapping plugin (createAuthPlugin's
 * global onError in middleware/auth-macro.ts and createDomainErrorPlugin
 * in middleware/domain-errors.ts for bare-Elysia public factories).
 * Returns the body to send, or undefined when the error isn't mapped.
 */
export function applyDomainError(
  error: unknown,
  set: ErrorResponseSet,
): MappedErrorBody | undefined {
  const mapped = mapDomainError(error);
  if (!mapped) return undefined;
  set.status = mapped.status;
  if (mapped.headers) {
    set.headers = { ...set.headers, ...mapped.headers };
  }
  return mapped.body;
}

/**
 * Route-invariant mappings for every existing typed error — each row was
 * inventoried from the route's current catch site so that deleting a
 * per-handler catch during a slice never downgrades the response to 500.
 *
 * NOT mapped here (context-specific; per-handler catches stay):
 * - ShareNotFoundError / ShareExpiredError / ShareRevokedError — routes
 *   deliberately mask the message ("Page unavailable" / null → 404); a
 *   global map would leak err.message.
 * - VersioningNotSupportedError — files route returns a 200-shaped
 *   {supported:false} payload; other callers rethrow or swallow.
 * - AgentCapError — WebSocket close semantics, no HTTP response.
 * - EmailDispatcher* / CloudflareCustomHostnameError — uncaught today;
 *   mapping them now would change behavior.
 */
export function mapDomainError(error: unknown): MappedError | undefined {
  // Coded DomainError subclasses first: the generic row drops `code`.
  if (error instanceof IssueError || error instanceof BoardError) {
    return { status: error.statusCode, body: { error: error.message, code: error.code, ...(error.conflict === undefined ? {} : { conflict: error.conflict }) } };
  }
  if (error instanceof AgentTunnelHostnameError) {
    return { status: 400, body: { error: error.message, code: error.code } };
  }
  if (error instanceof RootInUseByAgentContextError || error instanceof RootInUseByBoardsError || error instanceof RootInUseByIssueDatabasesError || error instanceof R2FolderSpellingError) {
    return { status: 409, body: { error: error.message, code: error.code } };
  }
  if (error instanceof ContextError) return { status: error.statusCode, body: { error: error.message, code: error.code } };
  if (error instanceof DomainError) {
    return { status: error.statusCode, body: { error: error.message } };
  }
  // Stripe
  if (error instanceof StripeConfigError) return map(error, 400);
  if (error instanceof AlreadySubscribedError) return map(error, 409);
  if (error instanceof AttachCheckoutError) return map(error, error.statusCode);
  if (error instanceof TeamMembersBlockDowngradeError) return map(error, 409);
  if (error instanceof NoSubscriptionToReactivateError) return map(error, 400);
  // Strict schedule lookup failed (cancel-scheduled-downgrade) — upstream
  // Stripe error, retryable, so 502 rather than the handler's generic 400.
  if (error instanceof StripeScheduleLookupError) return map(error, 502);
  // Search
  if (error instanceof SearchUnavailableError) {
    return { status: 503, body: { error: error.message, code: "SEARCH_UNAVAILABLE" } };
  }
  // Signup
  if (error instanceof SignupIntentError) return map(error, error.statusCode);
  if (error instanceof VerificationError) return map(error, error.status);
  // Publish
  if (error instanceof InvalidSlugError) return map(error, 400);
  if (error instanceof SlugTakenError) return map(error, 409);
  if (error instanceof InvalidTemplateError) return map(error, 400);
  if (error instanceof InvalidCustomDomainError) return map(error, 400);
  if (error instanceof CustomDomainVerificationError) return map(error, 400);
  if (error instanceof CustomDomainTakenError) return map(error, 409);
  if (error instanceof CustomDomainRoutingError) return map(error, 502);
  if (error instanceof ProviderUnsupportedError) {
    return { status: 400, body: { error: error.message, code: error.code } };
  }
  // Office conversion
  if (error instanceof LibreOfficeUnavailableError) return map(error, 503);
  // Retry-After is load-bearing — it stops clients hammering a backend
  // already at its LibreOffice concurrency limit.
  if (error instanceof ConversionBusyError) {
    return { status: 503, body: { error: error.message }, headers: { "Retry-After": "10" } };
  }
  if (error instanceof AgentDisconnectedError) {
    // A write may have committed. Do not encourage automatic retries or
    // forward the registry's internal disconnect reason.
    return {
      status: 503,
      body: { code: AGENT_DISCONNECTED, error: "Agent connection lost. Check the result after reconnecting before retrying." },
    };
  }
  if (error instanceof AgentBusyError) {
    return { status: 503, body: { error: error.message }, headers: { "Retry-After": "5" } };
  }
  if (error instanceof ConversionFailedError) return map(error, 415);
  // Filesystem
  if (error instanceof StorageOperationNotSupportedError) return map(error, 400);
  // Defense in depth: FilesService refuses a path no root owns with 403
  // before storage, and both adapters validate names before any I/O.
  if (error instanceof UnsupportedStoragePathError) return map(error, 400);
  if (error instanceof InvalidFileNameError) return map(error, 400);
  // Exclusive create/upload collision. The storage adapters (R2/S3
  // IfNoneMatch precondition, agent `exists` code) tag a plain Error by `name`
  // rather than a shared class, so match on the name.
  if (error instanceof Error && error.name === "ObjectAlreadyExistsError") return map(error, 409);
  return undefined;
}

function map(error: Error, status: number): MappedError {
  return { status, body: { error: error.message } };
}
