import { extname } from "path";
import { isReservedPath, type RootService } from "./root.service";
import type { R2StorageService } from "./r2-storage.service";
import { readAgentText, walkAgentTree } from "./agent-tree.service";
import type { AgentConnection } from "./agent-ports";
import { mimeTypeForExtension } from "./mime-types";
import { AUDIT_ACTIONS } from "./audit.service";
import { backgroundTasks } from "./background-tasks";
import type { SearchIndexRepository } from "./search-ports";
import type { RequestContext } from "./request-context";
import { DirectoryTooLargeError, ForbiddenError, NotFoundError } from "./errors";
import { hasPermission } from "../permissions";
import type { FileEntry, ListOptions, Root } from "../types";

const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".json", ".js", ".ts", ".jsx", ".tsx",
  ".py", ".rb", ".go", ".rs", ".java", ".c", ".cpp", ".h",
  ".css", ".html", ".xml", ".yaml", ".yml", ".csv", ".sh",
  ".toml", ".ini", ".cfg", ".conf", ".env", ".sql", ".graphql",
  ".svelte", ".vue",
]);

const MAX_CONTENT_SIZE = 100 * 1024; // 100KB
const CONTENT_READ_CONCURRENCY = 8;
// Tighter timeout per agent read — indexing a large tree multiplies these.
const AGENT_READ_TIMEOUT_MS = 15_000;

const SEARCH_MIME_BY_EXT: Record<string, string> = {
  ".py": "text/x-python",
  ".sh": "text/x-shellscript",
  ".go": "text/x-go",
  ".rs": "text/x-rust",
  ".java": "text/x-java",
  ".c": "text/x-c",
  ".cpp": "text/x-c++",
};

interface IndexedFile {
  path: string;
  name: string;
  size: number;
  modifiedAt: number;
  mimeType: string | null;
  content: string | null;
}

type IndexEntryInput = {
  name: string;
  path: string;
  type: string;
  size: number;
  modifiedAt: number;
  mimeType: string | null;
};

/** Writes into the BM25-indexed `search_index` table. Was previously
 *  per-org SQLite FTS5 (removed in migration 0016); the route call shape
 *  is unchanged but the writes are now async because they hit Postgres. */
export class SearchIndexer {
  /** In-flight reindex job keys (`org:root`) — dedupes concurrent
   *  POST /reindex calls so a root rebuild can't be double-scheduled. */
  private readonly reindexJobs = new Set<string>();

  constructor(
    private rootService: RootService,
    private r2Storage: R2StorageService,
    private agentConnection: AgentConnection,
    private searchIndex: SearchIndexRepository,
  ) {}

  /** Route-facing use-case: dedupe + schedule a root reindex and emit
   *  the SearchReindex audit. The route's `authenticate()` macro gates
   *  `search:reindex` first (its 403 precedence is unchanged); this
   *  re-asserts it so the use case is safe for any future caller. */
  async requestReindex(ctx: RequestContext, rootId: string): Promise<{ alreadyRunning: boolean }> {
    if (!hasPermission(ctx.member.role, { search: ["reindex"] })) {
      throw new ForbiddenError();
    }
    // Tenancy check up front, like every other root-id endpoint: a root
    // outside the caller's org is a 404 — never a scheduled job or an
    // audit row in the caller's org naming another tenant's root.
    const root = await this.rootService.findById(rootId);
    if (!root || root.organizationId !== ctx.organizationId) throw new NotFoundError("Root not found");
    const jobKey = `${ctx.organizationId}:${rootId}`;
    if (this.reindexJobs.has(jobKey)) return { alreadyRunning: true };
    this.reindexJobs.add(jobKey);
    void backgroundTasks.run("search.reindex", () => this.indexRoot(ctx.organizationId, rootId))
      .finally(() => this.reindexJobs.delete(jobKey));
    // Admin-gated org-state mutation — audited like the comparable
    // root-management actions (read-mode / versioning changes).
    void ctx.audit({
      action: AUDIT_ACTIONS.SearchReindex,
      targetType: "root",
      targetId: rootId,
    });
    return { alreadyRunning: false };
  }

  async indexRoot(orgId: string, rootId: string): Promise<void> {
    const root = await this.rootService.findById(rootId);
    if (!root || root.organizationId !== orgId) throw new Error(`Root not found: ${rootId}`);

    // Flip the in-flight flag immediately so /api/search/status reports
    // "indexing" while the walk runs.
    await this.searchIndex.markIndexing(orgId, rootId);

    let files: IndexedFile[] = [];
    let collected = false;
    try {
      // Every root's reserved `.filestor/` directory (Board data) is skipped
      // before its content is read, including a nested root's inside a wider
      // root's walk (docs/design/board-storage-sqlite-r2.md section 7). The
      // replacement below also drops any row indexed before the reservation.
      const reserved = await this.reservedFilter(orgId);
      if (root.provider === "r2" || root.provider === "s3") {
        files = await this.collectBucketFiles(orgId, root, reserved);
      } else if (root.provider === "agent") {
        files = await this.collectAgentFiles(root, reserved);
      } else {
        // Local-disk roots were retired in migration 0015.
        // `assertSupportedProvider` in RootService makes this branch
        // statically unreachable; the throw here is defense-in-depth
        // against schema drift introducing a new unrecognized provider.
        throw new Error(`Unsupported root provider for indexing: ${root.provider}`);
      }
      collected = true;
    } finally {
      if (collected) {
        // Swap in the new index only after collection succeeded — the
        // previous index stays usable if the walk failed partway. The
        // repository wraps the wipe + repopulate in one transaction so
        // concurrent searches don't see an empty result set mid-rebuild.
        await this.searchIndex.replaceRootIndex(orgId, rootId, files.map((file) => ({
          filePath: file.path,
          fileName: file.name,
          content: file.content,
          size: file.size,
          modifiedAt: file.modifiedAt,
          mimeType: file.mimeType,
        })));
      } else {
        // Collection failed — leave existing rows in place and clear the
        // in-flight flag. Caller still sees the thrown error.
        await this.searchIndex.clearIndexing(orgId, rootId);
      }
    }
  }

  async removeFile(orgId: string, filePath: string): Promise<void> {
    await this.searchIndex.removeFile(orgId, filePath);
  }

  /** Provider-agnostic incremental update. Inserts (or replaces) one row
   *  in the search index using metadata the file route already has on
   *  hand — no fresh `stat`/`HeadObject`/WS round-trip required. Used by
   *  write ops (create / upload / rename / move / copy) to keep search
   *  results live for the **name** of the entry; content snippets remain
   *  a /reindex job.
   *
   *  Directories are skipped; the routes only call this for `type: "file"`. */
  async indexEntry(
    orgId: string,
    rootId: string,
    entry: IndexEntryInput,
  ): Promise<void> {
    await this.indexEntries(orgId, rootId, [entry]);
  }

  async indexEntries(
    orgId: string,
    rootId: string,
    entries: IndexEntryInput[],
  ): Promise<void> {
    let files = entries.filter((entry) => entry.type === "file");
    if (files.length === 0) return;
    const reserved = await this.reservedFilter(orgId);
    files = files.filter((entry) => !reserved(entry.path));
    if (files.length === 0) return;
    await this.searchIndex.upsertEntries(orgId, rootId, files.map((entry) => ({
      filePath: entry.path,
      fileName: entry.name,
      content: null,
      size: entry.size,
      modifiedAt: entry.modifiedAt,
      mimeType: entry.mimeType,
    })));
  }

  /** Provider-neutral subtree indexing used after directory move/copy.
   * Directory traversal remains serial; metadata upserts are batched per
   * directory instead of issuing one database statement per file. */
  async indexSubtree(
    orgId: string,
    rootId: string,
    subtreePath: string,
    listDirectory: (path: string, options: ListOptions) => Promise<FileEntry[]>,
  ): Promise<void> {
    const entries = await listDirectory(subtreePath, { sort: "name", order: "asc" });
    for (const entry of entries) {
      if (entry.type === "directory") {
        try {
          await this.indexSubtree(orgId, rootId, entry.path, listDirectory);
        } catch (err) {
          // FIX-78 (Codex review on #811): a folder too large to list over
          // the agent skips only its own branch; its parent's files and its
          // siblings are still indexed.
          if (!(err instanceof DirectoryTooLargeError)) throw err;
        }
      }
    }
    await this.indexEntries(orgId, rootId, entries);
  }

  // --- R2 / S3 ---------------------------------------------------------

  /** Whether a path is inside any of the organization's roots' reserved
   *  `.filestor/` directories, against one snapshot of its roots. */
  private async reservedFilter(orgId: string): Promise<(path: string) => boolean> {
    const roots = await this.rootService.listByOrganization(orgId);
    return (path) => roots.some((r) => isReservedPath(r.path, path));
  }

  private async collectBucketFiles(orgId: string, root: Root, reserved: (path: string) => boolean): Promise<IndexedFile[]> {
    const out: IndexedFile[] = [];
    let pending: Array<Promise<IndexedFile>> = [];
    for await (const obj of this.r2Storage.walkObjects(orgId, root.id)) {
      if (reserved(obj.path)) continue;
      pending.push((async () => {
        const ext = extname(obj.name).toLowerCase();
        let content: string | null = null;
        if (TEXT_EXTENSIONS.has(ext)) {
          // R2 egress is free; S3 charges. The 100KB cap bounds the
          // worst-case cost: one ranged GET per text file regardless of size.
          try {
            content = await this.r2Storage.readTextForRoot(root, obj.path, MAX_CONTENT_SIZE);
          } catch {
            // An unreadable object should not abort the rest of a rebuild.
            content = null;
          }
        }
        return {
          path: obj.path,
          name: obj.name,
          size: obj.size,
          modifiedAt: obj.modifiedAt,
          mimeType: obj.mimeType ?? this.getMimeForExt(ext),
          content,
        };
      })());
      if (pending.length >= CONTENT_READ_CONCURRENCY) {
        out.push(...await Promise.all(pending));
        pending = [];
      }
    }
    if (pending.length > 0) out.push(...await Promise.all(pending));
    return out;
  }

  // --- Agent ----------------------------------------------------------

  private async collectAgentFiles(root: Root, reserved: (path: string) => boolean): Promise<IndexedFile[]> {
    if (!root.agentId || !root.agentRootPath) return [];
    const out: IndexedFile[] = [];
    let pending: Array<Promise<IndexedFile>> = [];
    for await (const { entry, absolutePath, logicalPath } of walkAgentTree(this.agentConnection, root)) {
      if (entry.type !== "file" || reserved(logicalPath)) continue;
      pending.push((async () => {
        const ext = extname(entry.name).toLowerCase();
        const mimeType = entry.mimeType ?? this.getMimeForExt(ext);
        const content = TEXT_EXTENSIONS.has(ext)
          ? await readAgentText(this.agentConnection, root, absolutePath, MAX_CONTENT_SIZE, AGENT_READ_TIMEOUT_MS)
          : null;
        return {
          path: logicalPath,
          name: entry.name,
          size: entry.size,
          modifiedAt: entry.mtime,
          mimeType,
          content,
        };
      })());
      if (pending.length >= CONTENT_READ_CONCURRENCY) {
        out.push(...await Promise.all(pending));
        pending = [];
      }
    }
    if (pending.length > 0) out.push(...await Promise.all(pending));
    return out;
  }

  private getMimeForExt(ext: string): string | null {
    return mimeTypeForExtension(ext, SEARCH_MIME_BY_EXT);
  }
}
