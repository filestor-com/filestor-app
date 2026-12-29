import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { NotesIndexService } from "../services/notes-index.service";
import type { AuditService } from "../services/audit.service";

/**
 * Vault-wide markdown link index for the notes workspace. Returns every
 * `.md` file in a root with its raw outbound wikilinks and tags; the
 * frontend resolves these into the graph, backlinks, and tag pane.
 *
 * Read gating mirrors the file listing endpoint: open roots are wholly
 * visible to org members; on restricted roots, viewers see only notes their
 * group ACL grants cover (so titles/links of hidden notes never leak). The
 * scope filtering lives in `NotesIndexService.getVisibleGraph`.
 */

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["files:read"], permission: { files: ["read"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

export function createNotesRoutes(
  auth: Auth,
  notesIndex: NotesIndexService,
  // Audit-bound for uniformity with every other route group (notes don't
  // emit). The plugin's derive is scoped per group, so an auth-only plugin
  // here would no longer affect other groups (#181).
  auditService: AuditService,
  authDeps: AuthPluginDeps,
) {
  return new Elysia({ prefix: "/api/notes" }).use(createAuthPlugin(auth, auditService, authDeps)).get(
    "/graph",
    async ({ authenticate, query, set }) => {
        const ctx = await authenticate();
        const graph = await notesIndex.getVisibleGraph(ctx, query.rootId, {
          forceRefresh: query.forceRefresh === "1",
        });
        if (!graph) {
          set.status = 404;
          return { error: "Root not found" };
        }

        return {
          rootId: graph.rootId,
          generatedAt: graph.generatedAt,
          truncated: graph.truncated,
          notes: graph.notes,
          folders: graph.folders,
        };
    },
    { ...TOKEN_READ, query: t.Object({ rootId: t.String(), forceRefresh: t.Optional(t.Literal("1")) }) },
  );
}
