import { basename, extname } from "path";
import { isReservedPath, type RootService } from "./root.service";
import type { R2StorageService } from "./r2-storage.service";
import { readAgentText, walkAgentTree } from "./agent-tree.service";
import type { AgentConnection } from "./agent-ports";
import { isPrefixVisible, type AclService } from "./acl.service";
import { parseNote, type NoteLink } from "./notes-parse";
import type { RequestContext } from "./request-context";
import type { Root } from "../types";
import { joinStoragePath, relativeToRoot } from "@filestor/shared/paths";
import { isWithinRootPath, partlyHiddenNestedRoots } from "./nested-root-visibility";

export interface NoteEntry {
  path: string;
  name: string;
  relPath: string;
  title: string;
  links: NoteLink[];
  tags: string[];
  modifiedAt: number;
  size: number;
}

export interface NotesGraph {
  rootId: string;
  generatedAt: number;
  truncated: boolean;
  notes: NoteEntry[];
  /** Root-relative paths of every directory in the vault, including empty
   *  ones (so the sidebar can render Obsidian-style empty folders). */
  folders: string[];
}

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown"]);
const MAX_CONTENT_SIZE = 256 * 1024; // per-note read cap
const MAX_NOTES = 5000; // vault-size cap; beyond this the index is truncated
// Folders are bounded independently of notes: a vault can hold far more empty
// directories than markdown files (esp. agent-backed filesystems), and the
// folder list is shipped whole to the client + walked by buildNoteTree.
const MAX_FOLDERS = 5000;
const AGENT_READ_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 60_000;
// A forced refresh never re-walks a graph younger than this, bounding the
// storage work one principal can trigger by repeating `forceRefresh=1` to at
// most one full walk per root per interval (SEC-05).
export const FORCE_REFRESH_MIN_INTERVAL_MS = 5_000;
const CONTENT_READ_CONCURRENCY = 8;

function noop(): void {}

/**
 * Per-(org, root) index state. One record holds everything that bounds
 * storage work for the root (SEC-05):
 * - `graph` + `walkedAt`: the cached graph and when the full walk that
 *   produced it settled. TTL and the forced-refresh floor are measured from
 *   `walkedAt`, never from `updateCachedNote` patches.
 * - `failure`: the last failed walk; inside the floor it is rethrown
 *   instead of walking again.
 * - `running`: the one walk in progress, tagged with the generation it
 *   started under.
 * - `queued`: at most one follow-up walk, waiting for a stale `running`
 *   walk (generation changed by `invalidate`) to settle. Every request in
 *   the meantime joins it, so any burst of invalidations costs at most one
 *   extra walk.
 * Records with nothing in flight and nothing still relevant are pruned.
 */
interface RootIndexState {
  generation: number;
  graph?: NotesGraph;
  walkedAt?: number;
  failure?: { at: number; error: unknown };
  running?: { generation: number; promise: Promise<NotesGraph> };
  queued?: Promise<NotesGraph>;
}

function isMarkdown(name: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extname(name).toLowerCase());
}

/**
 * Walks a vault (storage root) collecting every markdown file's outbound
 * wikilinks, tags, and title. The result is the unresolved link index that
 * the frontend resolves into a graph / backlinks / tag pane. Cached per
 * (org, root) for a short TTL; the cache is user-independent (the full
 * vault). ACL filtering happens in `getVisibleGraph`, which resolves the
 * caller's read scope BEFORE any storage work (SEC-05,
 * docs/design/security-notes-graph-scope.md).
 *
 * Walks of one (org, root) never run in parallel and are bounded — see
 * `getGraph` and `RootIndexState`.
 */
export class NotesIndexService {
  private states = new Map<string, RootIndexState>();

  constructor(
    private rootService: RootService,
    private r2Storage: R2StorageService,
    private agentConnection: AgentConnection,
    private aclService: AclService,
  ) {}

  invalidate(orgId: string, rootId: string): void {
    const state = this.states.get(`${orgId}:${rootId}`);
    if (!state) return;
    state.graph = undefined;
    state.generation += 1;
  }

  /** Patch an already-cached Markdown entry after a text save. If the graph
   * has not been built yet there is nothing to update; its first load will
   * still perform the normal full walk. */
  updateCachedNote(
    orgId: string,
    root: Root,
    entry: { path: string; name: string; size: number; modifiedAt: number },
    content: string,
  ): void {
    if (!isMarkdown(entry.name)) return;
    const graph = this.states.get(`${orgId}:${root.id}`)?.graph;
    if (!graph) return;
    const next = this.buildEntry(root, entry.path, entry.name, entry.size, entry.modifiedAt, content);
    const index = graph.notes.findIndex((note) => note.path === entry.path);
    if (index >= 0) graph.notes[index] = next;
    else graph.notes.push(next);
    // Patches refresh the wire timestamp only. Cache age stays measured from
    // the last full walk, so out-of-band storage changes still surface within
    // the TTL however often notes are saved.
    graph.generatedAt = Date.now();
  }

  /** Route-facing use-case: resolve the caller's read scope, then fetch the
   *  vault graph and apply it. Open roots are wholly visible; on restricted
   *  roots, viewers see only notes/folders their group ACL grants cover (so
   *  titles/links of hidden notes never leak). Returns null when the root
   *  doesn't exist or belongs to another org — same 404 the route returned
   *  before.
   *
   *  Scope is decided before any storage work (SEC-05):
   *  - a viewer with no grant on a restricted root gets an empty graph and
   *    causes zero storage list/read calls;
   *  - only principals who read the whole root (writers, open roots,
   *    whole-root grants) may bypass the cache with `forceRefresh`; a
   *    partially scoped viewer is served the shared, TTL-bounded cache. */
  async getVisibleGraph(
    ctx: RequestContext,
    rootId: string,
    opts: { forceRefresh?: boolean } = {},
  ): Promise<NotesGraph | null> {
    const root = await this.rootService.findById(rootId, ctx.organizationId);
    if (!root) return null;

    // Every root, not only this one: a nested root's ACL governs its part of
    // this root's graph (FIX-84).
    const roots = await this.rootService.listByOrganization(ctx.organizationId);
    const scopes = await this.aclService.getReadableScopes(
      ctx.organizationId,
      ctx.user.id,
      ctx.member.role,
      roots.some((r) => r.id === root.id) ? roots : [...roots, root],
    );
    // null = no path filtering (writer, or an open root).
    const prefixes = scopes.kind === "scoped" && root.readMode === "restricted"
      ? scopes.restrictedRoots.find((r) => r.rootId === root.id)?.pathPrefixes ?? []
      : null;

    if (prefixes !== null && prefixes.length === 0) {
      // No grant: the root is invisible to this viewer. Answer without
      // touching storage or the shared cache.
      return { rootId: root.id, generatedAt: Date.now(), truncated: false, notes: [], folders: [] };
    }

    const readsWholeRoot = prefixes === null || prefixes.includes("");
    const graph = await this.getGraph(
      ctx.organizationId,
      rootId,
      { forceRefresh: readsWholeRoot && opts.forceRefresh === true },
      root,
    );
    if (!graph) return null;

    // The cached graph may predate a root created since (a nested root makes
    // `team/.filestor/` reserved), so the current roots' reserved directories
    // are filtered at serve time too, not only when the graph is built.
    // FIX-84 (docs/design/fix-84-nested-root-search-notes.md): so is every
    // nested root inside this one that the viewer can't read wholly. Its
    // notes are its own graph's, under its own ACL, never this root's.
    const hiddenNested = partlyHiddenNestedRoots(scopes, roots)
      .filter(({ ancestors }) => ancestors.some((a) => a.id === root.id))
      .map(({ root: nested }) => nested.path);
    const reserved = (path: string) => roots.some((r) => isReservedPath(r.path, path))
      || hiddenNested.some((nestedPath) => isWithinRootPath(nestedPath, path));
    const unreserved = roots.length === 0 ? graph : {
      ...graph,
      notes: graph.notes.filter((n) => !reserved(n.path)),
      folders: graph.folders.filter((f) => !reserved(joinStoragePath(root.path, f))),
    };
    if (readsWholeRoot) return unreserved;

    // Hide empty folders outside the viewer's granted prefixes too, so a
    // restricted root never leaks the existence of off-limits folders.
    return {
      ...unreserved,
      notes: unreserved.notes.filter((n) => isPrefixVisible(n.relPath, prefixes)),
      folders: unreserved.folders.filter((f) => isPrefixVisible(f, prefixes)),
    };
  }

  /** Full, unfiltered vault graph — callers own authorization (the route
   *  goes through `getVisibleGraph`). Storage walks of one root are bounded:
   *  - the cache is fresh for `CACHE_TTL_MS` after the walk that built it
   *    (patches don't extend it); a forced refresh may re-walk once the
   *    graph is `FORCE_REFRESH_MIN_INTERVAL_MS` old;
   *  - within that floor after a failed walk, requests get the cached graph
   *    if any, else the failure — no retry;
   *  - a request joins the running walk of the current generation; after an
   *    invalidation, all requests share ONE queued walk that starts when the
   *    stale walk settles and rechecks the failure floor first. */
  async getGraph(
    orgId: string,
    rootId: string,
    opts: { forceRefresh?: boolean } = {},
    knownRoot?: Root,
  ): Promise<NotesGraph | null> {
    const root = knownRoot ?? await this.rootService.findById(rootId);
    if (!root || root.organizationId !== orgId) return null;

    const key = `${orgId}:${rootId}`;
    const now = Date.now();
    let state = this.states.get(key);
    if (!state) {
      this.prune(now);
      state = { generation: 0 };
      this.states.set(key, state);
    }

    const failedRecently = state.failure !== undefined && now - state.failure.at < FORCE_REFRESH_MIN_INTERVAL_MS;
    if (state.graph && state.walkedAt !== undefined) {
      const age = now - state.walkedAt;
      if (failedRecently || age < (opts.forceRefresh ? FORCE_REFRESH_MIN_INTERVAL_MS : CACHE_TTL_MS)) {
        return state.graph;
      }
    }

    if (state.running?.generation === state.generation) return state.running.promise;
    if (state.queued) return state.queued;
    if (state.running) {
      // The running walk predates an invalidation: queue one follow-up.
      const s = state;
      s.queued = s.running!.promise.then(noop, noop).then(() => {
        s.queued = undefined;
        if (s.failure && Date.now() - s.failure.at < FORCE_REFRESH_MIN_INTERVAL_MS) throw s.failure.error;
        return this.startWalk(s, orgId, root);
      });
      return s.queued;
    }
    if (failedRecently) throw state.failure!.error;
    return this.startWalk(state, orgId, root);
  }

  private startWalk(state: RootIndexState, orgId: string, root: Root): Promise<NotesGraph> {
    const generation = state.generation;
    const promise = this.buildGraph(orgId, root).then(
      (data) => {
        state.failure = undefined;
        // A walk that started before an invalidation is not cached.
        if (state.generation === generation) {
          state.graph = data;
          state.walkedAt = Date.now();
        }
        return data;
      },
      (error: unknown) => {
        state.failure = { at: Date.now(), error };
        throw error;
      },
    );
    const running = { generation, promise };
    state.running = running;
    const clear = () => {
      if (state.running === running) state.running = undefined;
    };
    promise.then(clear, clear);
    return promise;
  }

  /** Drop records with no walk in flight, no fresh graph and no failure still
   *  inside the floor, so per-root state can't accumulate across every root a
   *  long-lived process has ever indexed (deleted roots included). */
  private prune(now: number): void {
    for (const [key, s] of this.states) {
      if (s.running || s.queued) continue;
      if (s.graph && s.walkedAt !== undefined && now - s.walkedAt < CACHE_TTL_MS) continue;
      if (s.failure && now - s.failure.at < FORCE_REFRESH_MIN_INTERVAL_MS) continue;
      this.states.delete(key);
    }
  }

  private async buildGraph(orgId: string, root: Root): Promise<NotesGraph> {
    const notes: NoteEntry[] = [];
    const folders = new Set<string>();
    let truncated = false;
    // Every root's reserved `.filestor/` directory (Board data) is left out of
    // the graph before any note in it is read, including a nested root's
    // inside this root's walk (docs/design/board-storage-sqlite-r2.md section 7).
    const roots = await this.rootService.listByOrganization(orgId);
    const reserved = (path: string) => roots.some((r) => isReservedPath(r.path, path));
    if (root.provider === "r2" || root.provider === "s3") {
      truncated = await this.collectBucketNotes(orgId, root, notes, folders, reserved);
    } else if (root.provider === "agent") {
      truncated = await this.collectAgentNotes(root, notes, folders, reserved);
    }

    // Hitting the folder ceiling means the index is partial too — surface it
    // via the same `truncated` flag rather than silently dropping folders.
    if (folders.size >= MAX_FOLDERS) truncated = true;

    return { rootId: root.id, generatedAt: Date.now(), truncated, notes, folders: [...folders] };
  }

  private buildEntry(root: Root, path: string, name: string, size: number, modifiedAt: number, content: string): NoteEntry {
    const parsed = parseNote(content);
    const rel = relativeToRoot(root.path, path) ?? name;
    const title = parsed.title ?? name.replace(/\.(md|markdown)$/i, "");
    return { path, name, relPath: rel, title, links: parsed.links, tags: parsed.tags, modifiedAt, size };
  }

  private async collectBucketNotes(orgId: string, root: Root, out: NoteEntry[], folders: Set<string>, reserved: (path: string) => boolean): Promise<boolean> {
    let pending: Array<Promise<NoteEntry>> = [];
    for await (const obj of this.r2Storage.walkObjects(orgId, root.id, { includeDirectories: true })) {
      if (reserved(obj.path)) continue;
      if (obj.type === "directory") {
        const rel = relativeToRoot(root.path, obj.path);
        if (rel && folders.size < MAX_FOLDERS) folders.add(rel);
        continue;
      }
      if (!isMarkdown(obj.name)) continue;
      if (out.length >= MAX_NOTES) return true;
      pending.push((async () => {
        let content = "";
        try {
          content = (await this.r2Storage.readTextForRoot(root, obj.path, MAX_CONTENT_SIZE)) ?? "";
        } catch {
          // Keep graph generation best-effort when one note is unreadable.
        }
        return this.buildEntry(root, obj.path, obj.name, obj.size, obj.modifiedAt, content);
      })());
      if (pending.length >= CONTENT_READ_CONCURRENCY) {
        out.push(...await Promise.all(pending));
        pending = [];
      }
    }
    if (pending.length > 0) out.push(...await Promise.all(pending));
    return false;
  }

  private async collectAgentNotes(root: Root, out: NoteEntry[], folders: Set<string>, reserved: (path: string) => boolean): Promise<boolean> {
    if (!root.agentId || !root.agentRootPath) return false;
    let pending: Array<Promise<NoteEntry>> = [];
    for await (const { entry, absolutePath, logicalPath } of walkAgentTree(this.agentConnection, root)) {
      if (reserved(logicalPath)) continue;
      if (entry.type === "directory") {
        const rel = relativeToRoot(root.path, logicalPath);
        if (rel && folders.size < MAX_FOLDERS) folders.add(rel);
        continue;
      }
      if (entry.type !== "file" || !isMarkdown(entry.name)) continue;
      if (out.length >= MAX_NOTES) return true;
      pending.push(readAgentText(
        this.agentConnection,
        root,
        absolutePath,
        MAX_CONTENT_SIZE,
        AGENT_READ_TIMEOUT_MS,
      ).then((content) => this.buildEntry(
        root,
        logicalPath,
        basename(entry.name),
        entry.size,
        entry.mtime,
        content ?? "",
      )));
      if (pending.length >= CONTENT_READ_CONCURRENCY) {
        out.push(...await Promise.all(pending));
        pending = [];
      }
    }
    if (pending.length > 0) out.push(...await Promise.all(pending));
    return false;
  }
}
