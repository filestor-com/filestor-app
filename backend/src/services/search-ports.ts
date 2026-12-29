import type { ReadableScopes } from "./acl.service";

/** Row as returned by the search query, already normalized from the
 *  driver's shapes (int8 → number, timestamptz → Date) by the repository.
 *  `SearchService` converts `modifiedAt` to epoch ms for the wire. */
export interface SearchIndexRow {
  filePath: string;
  fileName: string;
  snippet: string | null;
  score: number;
  size: number | null;
  modifiedAt: Date | null;
  mimeType: string | null;
  rootId: string;
}

export interface SearchIndexMetaRow {
  rootId: string;
  fileCount: number;
  lastIndexedAt: Date | null;
  indexing: boolean;
}

/** Storage-neutral index entry. `modifiedAt` is epoch ms (or 0); the
 *  repository converts to whatever the driver expects. */
export interface SearchIndexEntryRow {
  filePath: string;
  fileName: string;
  content: string | null;
  size: number;
  modifiedAt: number;
  mimeType: string | null;
}

export interface SearchIndexQuery {
  rootId?: string;
  path?: string;
  limit: number;
  /** Caller-computed ACL scope. `undefined` / `{ kind: "all" }` adds no
   *  predicate; `{ kind: "scoped" }` compiles into the OR-of-IN/LIKE
   *  visibility disjunction. The empty-scoped short-circuit happens in
   *  the service, so a scoped spec reaching the repository always has
   *  at least one clause. */
  scopes?: ReadableScopes;
  /** Rows at or under any of these logical paths are excluded before the
   *  limit, comparing case-insensitively. The service passes every root's
   *  reserved `.filestor` directory. */
  excludePrefixes?: string[];
  /** FIX-84: rows at or under `path` whose `root_id` is one of `rootIds` are
   *  excluded before the limit (exact, case-sensitive paths, as root
   *  resolution compares them). The service passes each nested root the
   *  viewer can't read wholly, with the wider roots that also index it. */
  shadowedSubtrees?: Array<{ path: string; rootIds: string[] }>;
}

/** Sole accessor for `search_index` + `search_index_meta`. Query
 *  construction (BM25 score expression, ts_headline snippets, the
 *  scope→WHERE compilation) lives in the implementation — services hand
 *  it a storage-neutral spec. */
export interface SearchIndexRepository {
  /** BM25-ranked search over one org's index. Throws on driver/SQL
   *  failure; callers map to SearchUnavailableError. */
  search(orgId: string, query: string, opts: SearchIndexQuery): Promise<SearchIndexRow[]>;
  listMeta(orgId: string): Promise<SearchIndexMetaRow[]>;
  /** Upsert the meta row's `indexing` flag for a rebuild. */
  markIndexing(orgId: string, rootId: string): Promise<void>;
  /** Atomically swap a root's index: delete old rows, insert the new
   *  batch, then flip meta to `indexing=false` with the final count.
   *  Returns the number of rows written. */
  replaceRootIndex(orgId: string, rootId: string, rows: SearchIndexEntryRow[]): Promise<number>;
  /** Clear the in-flight flag after a failed rebuild (old rows kept). */
  clearIndexing(orgId: string, rootId: string): Promise<void>;
  /** Delete an entry AND anything beneath it (directory delete). */
  removeFile(orgId: string, filePath: string): Promise<void>;
  /** Incremental upsert of file-name metadata (no content extraction). */
  upsertEntries(orgId: string, rootId: string, rows: SearchIndexEntryRow[]): Promise<void>;
}
