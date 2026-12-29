// Error→HTTP mapping for route factories that do NOT use
// createAuthPlugin — anonymous public surfaces like signup verification
// are bare Elysia apps, so without this plugin a typed domain error that
// escapes a handler falls through to Elysia's default 500 instead of
// keeping its inventoried status (see domain-error-response.ts).
//
// createApp mounts it first so it covers the whole app — a global
// onError only reaches routes registered after its `.use()`, so position
// is load-bearing. Factories that are also built standalone (route tests)
// can additionally mount it inside themselves; Elysia dedupes the named
// plugin and both copies map identically, so nothing is handled twice.
import { Elysia } from "elysia";
import { AgentOfflineError } from "../services/agent-registry.service";
import { applyDomainError, mapDomainError } from "./domain-error-response";
import { AuthError } from "./auth-macro";

export function createDomainErrorPlugin() {
  return new Elysia({ name: "filestor-domain-errors" }).onError(
    { as: "global" },
    ({ error, set }) => applyDomainError(error, set),
  );
}

// Elysia's own error codes (schema validation, body parse, route miss, …)
// keep the framework's response — only application throws get masked.
const ELYSIA_ERROR_CODES = new Set([
  "VALIDATION",
  "PARSE",
  "NOT_FOUND",
  "INTERNAL_SERVER_ERROR",
  "INVALID_COOKIE_SIGNATURE",
  "INVALID_FILE_TYPE",
]);

/**
 * Generic-500 fallback for errors nothing upstream mapped. Elysia's
 * default 500 echoes `error.message` as the body, so an unexpected
 * driver/pool failure would leak connection or SQL detail to the
 * client; this logs the error and answers `{ error: "Internal server
 * error" }` instead.
 *
 * `as: "scoped"` — covers only the routes of the factory that mounts it
 * (adopting it is a per-slice decision). It defers to the auth plugin's
 * mappings (AuthError, AgentOfflineError, every typed domain error)
 * regardless of hook order. Deliberately unnamed so Elysia never
 * dedupes it away from a second factory.
 */
export function createUnexpectedErrorMask(label: string) {
  return new Elysia().onError({ as: "scoped" }, ({ code, error, set }) => {
    if (typeof code === "number" || ELYSIA_ERROR_CODES.has(code)) return;
    if (error instanceof AuthError || error instanceof AgentOfflineError) return;
    if (mapDomainError(error)) return;
    console.error(`${label}: unexpected error`, error);
    set.status = 500;
    return { error: "Internal server error" };
  });
}
