import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { SearchUnavailableError, type SearchService } from "../services/search.service";
import type { SearchIndexer } from "../services/search-indexer.service";
import type { AuditService } from "../services/audit.service";

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["files:read"], permission: { files: ["read"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_REINDEX = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["search:reindex"], permission: { search: ["reindex"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

export function createSearchRoutes(
  auth: Auth,
  searchService: SearchService,
  indexer: SearchIndexer,
  auditService: AuditService,
  authDeps: AuthPluginDeps,
) {
  return new Elysia({ prefix: "/api/search" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .get(
      "/",
      async ({ authenticate, query, set }) => {
        const ctx = await authenticate();
        try {
          // The service resolves the caller's readable scope: for
          // editor/admin/owner it's { kind: "all" } (legacy unfiltered
          // path); for viewers it silently filters ACL-blocked rows.
          return await searchService.search(ctx, query.q, {
            rootId: query.rootId,
            path: query.path,
          });
        } catch (error) {
          if (error instanceof SearchUnavailableError) {
            set.status = 503;
            return { error: error.message, code: "SEARCH_UNAVAILABLE" };
          }
          throw error;
        }
      },
      { ...TOKEN_READ, query: t.Object({ q: t.String(), rootId: t.Optional(t.String()), path: t.Optional(t.String()) }) }
    )
    .get("/status", async ({ authenticate }) => {
      const ctx = await authenticate();
      return searchService.getStatus(ctx);
    }, TOKEN_READ)
    .post(
      "/reindex",
      async ({ authenticate, body, set }) => {
        const ctx = await authenticate({
          permission: { search: ["reindex"] },
        });
        const { alreadyRunning } = await indexer.requestReindex(ctx, body.rootId);
        set.status = 202;
        return { ok: true, accepted: true, alreadyRunning };
      },
      { ...TOKEN_REINDEX, body: t.Object({ rootId: t.String() }) }
    );
}
