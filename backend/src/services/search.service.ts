import type { SearchResult, IndexStatus } from "../types";
import type { AclService } from "./acl.service";
import { canonicalLogicalPath, isReservedPath, type RootService } from "./root.service";
import { RESERVED_ROOT_DIR } from "@filestor/shared/paths";
import type { SearchIndexRepository } from "./search-ports";
import { partlyHiddenNestedRoots } from "./nested-root-visibility";
import type { RequestContext } from "./request-context";

export class SearchUnavailableError extends Error {
  constructor(message = "Search is temporarily unavailable", options?: ErrorOptions) {
    super(message, options);
    this.name = "SearchUnavailableError";
  }
}

interface SearchOptions {
  rootId?: string;
  path?: string;
  limit?: number;
}

/** Full-text search backed by Postgres + pg_textsearch (BM25 ranking).
 *
 *  The indexed expression (see migration 0016) is the same one referenced
 *  by the repository's query: triple-weighted file_name concatenated with
 *  content. Scoring uses the `<@>` operator — pg_textsearch returns a
 *  negative BM25 score so best matches sort first.
 *
 *  Snippets come from `ts_headline`, which doesn't share an index with
 *  pg_textsearch but is fine for presentation — the user already gets
 *  BM25-correct ranking; highlighting is approximate by design.
 *
 *  Query/scope→SQL compilation lives in `SearchIndexRepository`; this
 *  service owns the policy: which scopes are visible, the empty-scope
 *  short-circuit, and the Date→epoch wire conversion. */
export class SearchService {
  constructor(
    private readonly rootService: RootService,
    private readonly aclService: AclService,
    private readonly searchIndex: SearchIndexRepository,
  ) {}

  /** Route-facing search: resolves the caller's readable scope and runs
   *  the BM25 query. For editor/admin/owner the scope is { kind: "all" }
   *  and the SQL is unchanged from the legacy path; for viewers, the
   *  scope silently filters ACL-blocked rows out of results (no
   *  existence leak). The scope is always derived from `ctx` — there is
   *  deliberately no caller override, so no caller can widen visibility
   *  past the restricted-root filter. */
  async search(ctx: RequestContext, query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
    const scopes = await this.aclService.getReadableScopes(ctx.organizationId, ctx.user.id, ctx.member.role);
    const limit = options.limit ?? 50;
    const trimmed = query.trim();
    if (!trimmed) return [];

    // ACL short-circuit: a viewer with zero readable scope in this org
    // returns empty without hitting Postgres at all. Saves a query and
    // avoids leaking "this corpus has N rows" via timing.
    if (
      scopes.kind === "scoped" &&
      scopes.openRoots.length === 0 &&
      scopes.restrictedRoots.length === 0
    ) {
      return [];
    }

    // Rows indexed before the `.filestor/` reservation stay until the next
    // reindex replaces them; they are never returned (docs/design/board-storage-sqlite-r2.md
    // section 7).
    const roots = await this.rootService.listByOrganization(ctx.organizationId);
    try {
      const rows = await this.searchIndex.search(ctx.organizationId, trimmed, {
        excludePrefixes: roots.map((root) => `${canonicalLogicalPath(root.path)}/${RESERVED_ROOT_DIR}`),
        // FIX-84: a path is the business of the root that owns it. A wider
        // root's rows inside a nested root this viewer can't read wholly
        // are left out; the nested root's own rows go through its ACL.
        shadowedSubtrees: partlyHiddenNestedRoots(scopes, roots)
          .map(({ root, ancestors }) => ({ path: root.path, rootIds: ancestors.map((a) => a.id) })),
        rootId: options.rootId,
        path: options.path,
        limit,
        scopes,
      });
      // SearchResult.modifiedAt is typed as number (epoch ms) in the
      // legacy SQLite shape — keep backward compat for the frontend by
      // converting Date | null → number here.
      return rows
        .filter((r) => !roots.some((root) => isReservedPath(root.path, r.filePath)))
        .map((r) => ({
          ...r,
          modifiedAt: r.modifiedAt ? r.modifiedAt.getTime() : 0,
        })) as SearchResult[];
    } catch (err) {
      // Don't degrade silently — "no results" should mean "no matches",
      // not "the BM25 index is broken". Log at error level so the wrong
      // pg_textsearch image or a corrupt index surfaces in monitoring
      // instead of looking like an empty corpus to the user.
      console.error("search query failed:", (err as Error).message);
      throw new SearchUnavailableError("Search is temporarily unavailable", { cause: err });
    }
  }

  /** Per-root index status, limited to the roots the caller may read —
   *  the same visibility policy as search and `/api/roots` (SEC-10,
   *  docs/design/security-search-status-scope.md):
   *  - writers and open roots: every row, full metadata;
   *  - restricted roots with no grant: omitted silently (no row, no count
   *    of hidden roots);
   *  - restricted roots with only prefix grants: the row is kept, but
   *    `fileCount` is null because the whole-root corpus size would
   *    disclose the size of the paths the viewer can't read. */
  async getStatus(ctx: RequestContext): Promise<IndexStatus[]> {
    const roots = await this.rootService.listByOrganization(ctx.organizationId);
    const scopes = await this.aclService.getReadableScopes(
      ctx.organizationId,
      ctx.user.id,
      ctx.member.role,
      roots,
    );
    const visible = roots.flatMap((root) => {
      if (scopes.kind === "all" || scopes.openRoots.includes(root.id)) {
        return [{ root, wholeRoot: true }];
      }
      const grant = scopes.restrictedRoots.find((r) => r.rootId === root.id);
      if (!grant || grant.pathPrefixes.length === 0) return [];
      return [{ root, wholeRoot: grant.pathPrefixes.includes("") }];
    });
    if (visible.length === 0) return [];

    const metaRows = await this.searchIndex.listMeta(ctx.organizationId);
    const metaByRoot = new Map(metaRows.map((m) => [m.rootId, m]));

    return visible.map(({ root, wholeRoot }) => {
      const meta = metaByRoot.get(root.id);
      return {
        orgId: ctx.organizationId,
        rootId: root.id,
        rootName: root.name,
        fileCount: wholeRoot ? meta?.fileCount ?? 0 : null,
        lastIndexedAt: meta?.lastIndexedAt ? meta.lastIndexedAt.getTime() : null,
        indexing: meta?.indexing ?? false,
      };
    });
  }
}
