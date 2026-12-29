import { and, eq, or, sql, type SQL } from "drizzle-orm";
import { searchIndex, searchIndexMeta } from "../app-schema";
import type { DbExecutor } from "../executor";
import type {
  SearchIndexEntryRow,
  SearchIndexMetaRow,
  SearchIndexQuery,
  SearchIndexRepository,
  SearchIndexRow,
} from "../../services/search-ports";

/** Postgres LIKE treats `%`, `_`, and (with ESCAPE) the escape character
 *  as meta-chars. File paths may legitimately contain any of these on
 *  Linux/macOS or in S3 keys, so we backslash-escape them before
 *  interpolating into a LIKE pattern. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const BATCH_SIZE = 500;

/** Driver-native row from the raw BM25 query — before normalization. */
interface RawSearchRow {
  filePath: string;
  fileName: string;
  snippet: string | null;
  score: number | string;
  size: number | string | null;
  modifiedAt: Date | string | null;
  mimeType: string | null;
  rootId: string;
}

export class DrizzleSearchIndexRepository implements SearchIndexRepository {
  constructor(private readonly db: DbExecutor) {}

  async search(orgId: string, query: string, opts: SearchIndexQuery): Promise<SearchIndexRow[]> {
    // pg_textsearch parses the query string itself; no escaping needed for
    // the `<@>` operator. The explicit `to_bm25query(q, 'index_name')`
    // form binds the query to a specific index — auto-detect via column
    // reference is flakier when the LHS is referenced via prepared
    // statement parameters (as drizzle does), so we name the index.
    const bm25Query = sql`to_bm25query(${query}, 'search_index_bm25')`;
    // The score expression is reused in SELECT, WHERE, and ORDER BY.
    // pg_textsearch returns NEGATIVE BM25 scores for matches and 0 for
    // non-matches — the `< 0` predicate filters non-matches out the way
    // SQLite FTS5's `MATCH` did, so the result set is "docs that contain
    // the query terms", ranked best-first.
    const scoreExpr = sql`${sql.identifier("search_text")} <@> ${bm25Query}`;
    // The same query string also drives ts_headline's highlight matching —
    // close-enough overlap with the BM25 tokenizer for snippet purposes.
    const conditions = [
      sql`${sql.identifier("organization_id")} = ${orgId}`,
      sql`${scoreExpr} < 0`,
    ];
    if (opts.rootId) {
      conditions.push(sql`${sql.identifier("root_id")} = ${opts.rootId}`);
    }
    if (opts.path) {
      // Descendants of the scope folder. Don't double a trailing slash: an
      // agent rooted at `/` has the logical path `agent://<id>/`, and
      // `agent://<id>//%` matches none of its files. The boundary slash
      // keeps `/a` from widening to the sibling `/ab`
      // (docs/design/search-root-slash.md). Postgres LIKE meta-chars are
      // escaped so user paths containing `%` or `_` match literally.
      const base = opts.path.endsWith("/") ? opts.path : `${opts.path}/`;
      const escaped = escapeLikePattern(base);
      conditions.push(
        sql`${sql.identifier("file_path")} LIKE ${escaped + "%"} ESCAPE '\\'`,
      );
    }
    // Excluded subtrees (the service's reserved directories), applied before
    // the LIMIT so they never crowd visible matches out of a page.
    for (const prefix of opts.excludePrefixes ?? []) {
      const lowered = prefix.replace(/\/+$/, "").toLowerCase();
      const escaped = escapeLikePattern(`${lowered}/`);
      conditions.push(
        sql`NOT (lower(${sql.identifier("file_path")}) = ${lowered} OR lower(${sql.identifier("file_path")}) LIKE ${escaped + "%"} ESCAPE '\\')`,
      );
    }
    // Nested roots (FIX-84): a wider root's copy of a nested root's file is
    // left out, so only the nested root's own row, under its own ACL, can
    // match. Applied before the LIMIT, like the reserved subtrees.
    for (const { path, rootIds } of opts.shadowedSubtrees ?? []) {
      if (rootIds.length === 0) continue;
      const boundary = path.endsWith("/") ? path : `${path}/`;
      const ids = rootIds.map((id) => sql`${id}`);
      conditions.push(
        sql`NOT ((${sql.identifier("file_path")} = ${path} OR ${sql.identifier("file_path")} LIKE ${escapeLikePattern(boundary) + "%"} ESCAPE '\\') AND ${sql.identifier("root_id")} IN (${sql.join(ids, sql`, `)}))`,
      );
    }
    // ACL filter: when scopes are scoped, restrict rows to (open roots) UNION
    // (restricted roots × granted prefixes). When scopes are absent or
    // `{ kind: "all" }` (admin/editor/owner), no extra predicate is added.
    // Performance note: very long OR-chains (a viewer with many narrow
    // prefix grants in one root) produce a large WHERE clause. Postgres
    // handles hundreds of clauses fine; nudge admins toward whole-folder
    // grants if planner cost rises.
    if (opts.scopes && opts.scopes.kind === "scoped") {
      const aclClauses: SQL[] = [];
      if (opts.scopes.openRoots.length > 0) {
        const ids = opts.scopes.openRoots.map((id) => sql`${id}`);
        aclClauses.push(sql`${sql.identifier("root_id")} IN (${sql.join(ids, sql`, `)})`);
      }
      for (const { rootId, rootPath, pathPrefixes } of opts.scopes.restrictedRoots) {
        const pathClauses: SQL[] = [];
        for (const prefix of pathPrefixes) {
          if (prefix === "") {
            // Whole-root grant — every row under this rootId matches.
            pathClauses.length = 0;
            pathClauses.push(sql`TRUE`);
            break;
          }
          // Compose the absolute prefix from rootPath + relative grant.
          // rootPath examples: `r2://bucket/data`, `agent://abc/srv/shared`.
          // The grant `team/reports` becomes
          // `r2://bucket/data/team/reports` and we match equality OR
          // descendants via LIKE. Escape LIKE meta-chars same way the
          // existing `path` filter does.
          const rootBase = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
          const absPrefix = `${rootBase}${prefix}`;
          const escaped = escapeLikePattern(absPrefix);
          pathClauses.push(
            sql`(${sql.identifier("file_path")} = ${absPrefix} OR ${sql.identifier("file_path")} LIKE ${escaped + "/%"} ESCAPE '\\')`,
          );
        }
        if (pathClauses.length === 0) continue;
        aclClauses.push(
          sql`(${sql.identifier("root_id")} = ${rootId} AND (${sql.join(pathClauses, sql` OR `)}))`,
        );
      }
      if (aclClauses.length > 0) {
        conditions.push(sql`(${sql.join(aclClauses, sql` OR `)})`);
      } else {
        // A scoped spec with no clauses means nothing is visible — the
        // service normally short-circuits before reaching the repo, so
        // this is defense-in-depth.
        return [];
      }
    }
    const whereClause = sql.join(conditions, sql` AND `);

    const result = await this.db.execute(sql`
      SELECT
        ${sql.identifier("file_path")} AS "filePath",
        ${sql.identifier("file_name")} AS "fileName",
        ts_headline(
          'english',
          coalesce(${sql.identifier("content")}, ${sql.identifier("file_name")}),
          websearch_to_tsquery('english', ${query}),
          'StartSel=<b>, StopSel=</b>, MaxFragments=1, MaxWords=24, MinWords=8, ShortWord=2'
        ) AS "snippet",
        (${scoreExpr}) AS "score",
        ${sql.identifier("size")} AS "size",
        ${sql.identifier("modified_at")} AS "modifiedAt",
        ${sql.identifier("mime_type")} AS "mimeType",
        ${sql.identifier("root_id")} AS "rootId"
      FROM ${sql.identifier("search_index")}
      WHERE ${whereClause}
      ORDER BY ${scoreExpr} ASC
      LIMIT ${opts.limit}
    `);
    // Raw `db.execute` bypasses Drizzle's column decoders, so node-postgres
    // hands back driver-native shapes: int8 (`size`) as a string and
    // timestamptz (`modified_at`) as an ISO string. Map explicitly so the
    // port returns what it declares (same bug class as issue #76).
    return (result.rows as unknown as RawSearchRow[]).map((r) => ({
      filePath: r.filePath,
      fileName: r.fileName,
      snippet: r.snippet,
      score: Number(r.score),
      size: r.size == null ? null : Number(r.size),
      modifiedAt: r.modifiedAt == null ? null : new Date(r.modifiedAt),
      mimeType: r.mimeType,
      rootId: r.rootId,
    }));
  }

  async listMeta(orgId: string): Promise<SearchIndexMetaRow[]> {
    // Query-builder (not db.execute) so the timestamptz column
    // auto-deserializes to Date — raw SQL returns ISO strings, which broke
    // /api/search/status (issue #76: .getTime() on a string).
    return this.db
      .select({
        rootId: searchIndexMeta.rootId,
        fileCount: searchIndexMeta.fileCount,
        lastIndexedAt: searchIndexMeta.lastIndexedAt,
        indexing: searchIndexMeta.indexing,
      })
      .from(searchIndexMeta)
      .where(eq(searchIndexMeta.organizationId, orgId));
  }

  async markIndexing(orgId: string, rootId: string): Promise<void> {
    await this.db
      .insert(searchIndexMeta)
      .values({ organizationId: orgId, rootId, indexing: true, fileCount: 0, lastIndexedAt: null })
      .onConflictDoUpdate({
        target: [searchIndexMeta.organizationId, searchIndexMeta.rootId],
        set: { indexing: true },
      });
  }

  async replaceRootIndex(orgId: string, rootId: string, rows: SearchIndexEntryRow[]): Promise<number> {
    // Swap in the new index only after collection succeeded — the
    // previous index stays usable if the walk failed partway. Wrap
    // the wipe + repopulate in one transaction so concurrent searches
    // don't see an empty result set mid-rebuild.
    let count = 0;
    await this.db.transaction(async (tx) => {
      await tx
        .delete(searchIndex)
        .where(and(eq(searchIndex.organizationId, orgId), eq(searchIndex.rootId, rootId)));
      for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        const batch = rows.slice(i, i + BATCH_SIZE);
        if (batch.length === 0) continue;
        await tx.insert(searchIndex).values(
          batch.map((file) => ({
            organizationId: orgId,
            rootId,
            filePath: file.filePath,
            fileName: file.fileName,
            content: file.content,
            size: file.size,
            modifiedAt: file.modifiedAt ? new Date(file.modifiedAt) : null,
            mimeType: file.mimeType,
          })),
        );
        count += batch.length;
      }
    });

    await this.db
      .update(searchIndexMeta)
      .set({ indexing: false, fileCount: count, lastIndexedAt: new Date() })
      .where(
        and(
          eq(searchIndexMeta.organizationId, orgId),
          eq(searchIndexMeta.rootId, rootId),
        ),
      );
    return count;
  }

  async clearIndexing(orgId: string, rootId: string): Promise<void> {
    await this.db
      .update(searchIndexMeta)
      .set({ indexing: false })
      .where(
        and(
          eq(searchIndexMeta.organizationId, orgId),
          eq(searchIndexMeta.rootId, rootId),
        ),
      );
  }

  async removeFile(orgId: string, filePath: string): Promise<void> {
    // Cover the deleted entry AND anything beneath it (directory delete).
    const prefix = escapeLikePattern(filePath) + "/%";
    await this.db
      .delete(searchIndex)
      .where(
        and(
          eq(searchIndex.organizationId, orgId),
          or(eq(searchIndex.filePath, filePath), sql`${searchIndex.filePath} LIKE ${prefix} ESCAPE '\\'`),
        ),
      );
  }

  async upsertEntries(orgId: string, rootId: string, rows: SearchIndexEntryRow[]): Promise<void> {
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      await this.db
        .insert(searchIndex)
        .values(batch.map((entry) => ({
          organizationId: orgId,
          rootId,
          filePath: entry.filePath,
          fileName: entry.fileName,
          content: null,
          size: entry.size,
          modifiedAt: entry.modifiedAt ? new Date(entry.modifiedAt) : null,
          mimeType: entry.mimeType,
        })))
        .onConflictDoUpdate({
          target: [searchIndex.organizationId, searchIndex.rootId, searchIndex.filePath],
          set: {
            fileName: sql.raw("excluded.file_name"),
            // Incremental writes do not extract text; retaining the prior
            // snippet would surface stale content after a rewrite.
            content: null,
            size: sql.raw("excluded.size"),
            modifiedAt: sql.raw("excluded.modified_at"),
            mimeType: sql.raw("excluded.mime_type"),
          },
        });
    }
  }
}
