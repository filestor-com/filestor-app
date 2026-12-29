// File use-cases, extracted from files.routes.ts. The service owns
// authorization ordering (writes: billing → role; reads: role →
// restricted-root grants), root resolution, and the audit / search-index /
// notes-index side effects that used to live inline in each handler.
// Controllers keep only transport concerns: body-size caps, multipart
// parsing, streaming responses, and redirects.
import { AGENT_UPLOAD_MAX_BYTES } from "@filestor/shared/contracts";
import { RESERVED_ROOT_DIR, relativeToRoot, storageBasename } from "@filestor/shared/paths";
import { assertSafeFileName } from "../security";
import { canonicalLogicalPath, isReservedPath } from "./root.service";
import { isPrefixVisible } from "./acl.service";
import { AUDIT_ACTIONS } from "./audit.service";
import { backgroundTasks } from "./background-tasks";
import { canWriteFiles, type BillingWriteGate } from "./access-policy.service";
import {
  DomainError,
  ForbiddenError,
  IncompleteFolderDeletionError,
  IntoItselfError,
  NotFoundError,
  ValidationError,
} from "./errors";
import { VersioningNotSupportedError } from "./object-storage";
import type { RequestContext } from "./request-context";
import type { LinkHold, LinkHoldReason } from "./shares.service";
import type {
  FilesAclPort,
  FilesPdfConversionPort,
  FilesIndexPort,
  FilesNotesPort,
  FilesRootsPort,
  FilesSharesPort,
  FilesStoragePort,
  FilesVersioningPort,
} from "./files-ports";
import type {
  DirectoryPage,
  FileEntry,
  FileVersion,
  ListOptions,
  Root,
} from "../types";

/** Request context for file use-cases — the auth plugin's authenticate()
 *  result already satisfies this shape. */
export type FilesContext = RequestContext & { billingAuthorized: boolean };

export interface FilesServiceDeps {
  storage: FilesStoragePort;
  pdfConversion: FilesPdfConversionPort;
  roots: FilesRootsPort;
  acl: FilesAclPort;
  indexer: FilesIndexPort;
  versions: FilesVersioningPort;
  notesIndex?: FilesNotesPort;
  /** Revokes a renamed, moved (FIX-7) or deleted (FIX-8) path's share
   *  links. */
  shares: FilesSharesPort;
  /** Billing write-gate — bound at the composition root to
   *  stripe.service's `isOrgWriteBlockedByBilling`. */
  billingWrite: BillingWriteGate;
}

/**
 * Combined access verdict for listing endpoints. Single-path reads use
 * the simpler `acl.canReadPath`; only listings need ancestor-of-grant
 * visibility, which is folded in here.
 *
 * Outcomes:
 *  - `allow-all`: open root, or write-permission role — return entries verbatim.
 *  - `allow-filtered`: restricted root + viewer with prefix grants. The
 *    caller must run `isPrefixVisible` over each entry against
 *    `pathPrefixes`, using `rootPath` to compute the relative path.
 *  - `deny`: viewer has no grant in this root, AND the requested path
 *    isn't an ancestor of any grant they hold elsewhere.
 */
export type ListingVerdict =
  | { kind: "allow-all"; root: Root }
  | { kind: "allow-filtered"; root: Root; rootPath: string; pathPrefixes: string[] }
  | { kind: "deny" };

const EDITABLE_TEXT_MIMES = new Set([
  "application/json",
  "application/javascript",
  "application/xml",
  "application/yaml",
]);

const EDITABLE_TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".js",
  ".ts",
  ".html",
  ".css",
  ".csv",
  ".xml",
  ".yaml",
  ".yml",
]);

/** The text-edit gate: which files `updateTextFile` will overwrite. This is
 *  write-path domain policy (an extension/MIME allowlist), not response
 *  shaping, so it lives here rather than in the presenter — unlike
 *  `sanitizeInlineMime`, which neutralizes a response header and sits in
 *  `routes/presenters/file.presenter.ts`. */
export function isEditableTextFile(name: string, mimeType: string | null): boolean {
  if (mimeType?.startsWith("text/") || (mimeType && EDITABLE_TEXT_MIMES.has(mimeType))) return true;
  const lowerName = name.toLowerCase();
  return Array.from(EDITABLE_TEXT_EXTENSIONS).some((extension) => lowerName.endsWith(extension));
}

/** PUT /text rejects non-text payloads with 415 — carried as a
 *  DomainError so the route needs no per-handler catch. */
export class FileNotEditableError extends DomainError {
  constructor() {
    super("Only text files can be edited", 415);
  }
}

/** Upload over the per-file byte cap — 413, raised only AFTER the write
 *  is authorized so a denied caller gets 403 regardless of size. */
export class UploadTooLargeError extends DomainError {
  constructor(maxBytes: number) {
    super(`File exceeds the ${maxBytes} byte upload limit`, 413);
  }
}

/** Upload payload as the transport hands it over (a multipart `File`
 *  satisfies it). Bytes are only read after authorization + the size cap. */
export interface UploadSource {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** GET /content outcome: a presigned redirect target, or the metadata +
 *  byte stream to proxy. */
export type FileContentResult =
  | { kind: "redirect"; url: string }
  | { kind: "stream"; info: FileEntry; stream: ReadableStream };

const MAX_BULK_PATHS = 500;

/** Stats in flight at once while checking which held links' files survived
 *  a refused rename, move or delete (failure path only). */
const RELEASE_STAT_CONCURRENCY = 16;

function trimTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, "");
}

export type BulkDeleteResult = { path: string; ok: boolean; error?: string };

export type VersionsListResult =
  | { supported: true; versions: FileVersion[] }
  | { supported: false; versions: [] };

export class FilesService {
  constructor(private deps: FilesServiceDeps) {}

  // ── Reads ───────────────────────────────────────────────────────────

  /** Listing verdict for `path` — see ListingVerdict for the contract. */
  async listingVerdict(
    ctx: FilesContext,
    roots: Root[],
    path: string,
  ): Promise<ListingVerdict> {
    const resolved = this.deps.roots.resolveRootAndCanonicalPathFromRoots(roots, path);
    if (!resolved) return { kind: "deny" };
    const scopes = await this.deps.acl.getReadableScopes(
      ctx.organizationId,
      ctx.user.id,
      ctx.member.role,
      roots,
    );
    if (scopes.kind === "all" || resolved.root.readMode === "open") {
      return { kind: "allow-all", root: resolved.root };
    }
    const restricted = scopes.restrictedRoots.find((r) => r.rootId === resolved.root.id);
    if (!restricted) return { kind: "deny" };

    // Relative path inside the root.
    const rel = relativeToRoot(resolved.root.path, resolved.canonicalPath);
    if (rel === null) return { kind: "deny" };

    // Listing the root path itself ("") is always allowed when there's at
    // least one grant in this restricted root — the user needs to enter
    // the explorer to navigate INTO their granted subtree. The entry-
    // filter loop below will then drop sibling entries they can't reach
    // via `isPrefixVisible`. Note: `isPrefixVisible("", [...])` returns
    // false by design (the root isn't itself a directory entry within a
    // listing), so we can't reuse the helper here.
    if (rel === "") {
      return {
        kind: "allow-filtered",
        root: resolved.root,
        rootPath: resolved.root.path,
        pathPrefixes: restricted.pathPrefixes,
      };
    }

    // Sub-directory listings: must be a grant target, descendant of a
    // grant, OR an ancestor of any grant. `isPrefixVisible` encodes all
    // three relations, so reuse it.
    if (!isPrefixVisible(rel, restricted.pathPrefixes)) return { kind: "deny" };
    return {
      kind: "allow-filtered",
      root: resolved.root,
      rootPath: resolved.root.path,
      pathPrefixes: restricted.pathPrefixes,
    };
  }

  private filterListingEntries(entries: FileEntry[], verdict: ListingVerdict, roots: Root[]): FileEntry[] {
    if (verdict.kind !== "allow-all" && verdict.kind !== "allow-filtered") return [];
    // A root's reserved `.filestor/` directory never appears in a listing
    // (docs/design/board-storage-sqlite-r2.md section 7), whoever lists it.
    const visible = entries.filter((entry) => !roots.some((root) => isReservedPath(root.path, entry.path)));
    if (verdict.kind === "allow-all") return visible;
    return visible.filter((entry) => {
      const rel = relativeToRoot(verdict.rootPath, entry.path);
      return rel !== null && isPrefixVisible(rel, verdict.pathPrefixes);
    });
  }

  async listDirectory(
    ctx: FilesContext,
    path: string,
    options: ListOptions,
  ): Promise<FileEntry[]> {
    const roots = await this.deps.roots.listByOrganization(ctx.organizationId);
    const verdict = await this.listingVerdict(ctx, roots, path);
    if (verdict.kind === "deny") throw new ForbiddenError();
    const entries = await this.deps.storage.listDirectory(ctx.organizationId, path, options, verdict.root);
    return this.filterListingEntries(entries, verdict, roots);
  }

  async listDirectoryPage(
    ctx: FilesContext,
    path: string,
    options: ListOptions,
    cursor: string | null,
    limit: number,
  ): Promise<DirectoryPage> {
    const roots = await this.deps.roots.listByOrganization(ctx.organizationId);
    const verdict = await this.listingVerdict(ctx, roots, path);
    if (verdict.kind === "deny") throw new ForbiddenError();
    const page = await this.deps.storage.listDirectoryPage(
      ctx.organizationId,
      path,
      options,
      cursor,
      limit,
      verdict.root,
    );
    return { ...page, entries: this.filterListingEntries(page.entries, verdict, roots) };
  }

  /** Resolve the owning root once for a single-path read and reuse that
   *  same snapshot for ACL canonicalization and storage dispatch.
   *  Storage and conversion adapters receive only an authorized snapshot. */
  async resolveReadableRoot(ctx: FilesContext, path: string): Promise<Root> {
    const roots = await this.deps.roots.listByOrganization(ctx.organizationId);
    const resolved = this.deps.roots.resolveRootAndCanonicalPathFromRoots(roots, path);
    if (!resolved) throw new ForbiddenError();
    const allowed = await this.deps.acl.canReadPath(
      ctx.organizationId,
      ctx.user.id,
      ctx.member.role,
      path,
      roots,
    );
    if (!allowed) throw new ForbiddenError();
    return resolved.root;
  }

  /** Authorize before conversion so denied paths never reach the adapter. */
  async getPdfPreview(ctx: FilesContext, path: string): Promise<string> {
    const root = await this.resolveReadableRoot(ctx, path);
    return this.deps.pdfConversion.convertToPdf(ctx.organizationId, path, root);
  }

  /**
   * Authorize a single-path read, then either presign (R2/S3, when not
   * `inline`) or open the byte stream. Local + agent paths can't be
   * presigned and fall through to streaming; `inline` callers always
   * stream. The presigned URL carries its own Content-Disposition, so the
   * attachment name comes from the already-authorized logical path.
   */
  async openContent(
    ctx: FilesContext,
    path: string,
    options: { inline: boolean },
  ): Promise<FileContentResult> {
    const root = await this.resolveReadableRoot(ctx, path);
    if (!options.inline) {
      const filename = storageBasename(path) || "download";
      const url = await this.deps.storage.getDownloadUrl(ctx.organizationId, path, filename, root);
      if (url) return { kind: "redirect", url };
    }
    const info = await this.deps.storage.getFileInfo(ctx.organizationId, path, root);
    const stream = await this.deps.storage.readFile(ctx.organizationId, path, root);
    return { kind: "stream", info, stream };
  }

  async getInfo(ctx: FilesContext, path: string): Promise<FileEntry> {
    const root = await this.resolveReadableRoot(ctx, path);
    return this.deps.storage.getFileInfo(ctx.organizationId, path, root);
  }

  async getPreview(
    ctx: FilesContext,
    path: string,
  ): Promise<{ type: "text" | "image" | "metadata"; content: string | null }> {
    const root = await this.resolveReadableRoot(ctx, path);
    return this.deps.storage.getPreview(ctx.organizationId, path, root);
  }

  // ── Writes ──────────────────────────────────────────────────────────

  private async writeRoots(ctx: FilesContext): Promise<Root[]> {
    return this.deps.roots.listByOrganization(ctx.organizationId);
  }

  /** Role + billing only — group ACL grants never elevate writes (see
   *  canWriteFiles), so the check doesn't depend on which path is written. */
  private async assertCanWrite(ctx: FilesContext): Promise<void> {
    const allowed = await canWriteFiles(ctx.member, ctx.organizationId, this.deps.billingWrite, ctx.billingAuthorized);
    if (!allowed) throw new ForbiddenError();
  }

  /** A write that would create `<dir>/<name>` inside a root's reserved
   *  `.filestor/` directory is refused (docs/design/board-storage-sqlite-r2.md
   *  section 7). The request paths themselves are already unroutable there;
   *  this covers the path a create, rename, upload, move or copy produces. */
  private refuseReservedTarget(roots: Root[], dir: string, name: string): void {
    const target = `${dir.replace(/\/+$/, "")}/${name}`;
    if (roots.some((root) => isReservedPath(root.path, target))) {
      throw new ValidationError(`'${RESERVED_ROOT_DIR}' is reserved at the top of a storage root`);
    }
  }

  /** A delete, move, copy or rename of a folder acts on everything under it.
   *  A folder that is a root's top level, or an ancestor of one (a nested
   *  root seen from a wider root), contains that root's reserved `.filestor/`
   *  directory, so the operation is refused rather than sweeping it
   *  (docs/design/board-storage-sqlite-r2.md section 7, S1c-2). */
  private refuseContainingReserved(roots: Root[], path: string): void {
    const source = canonicalLogicalPath(path);
    const contains = roots.some((root) => {
      const top = canonicalLogicalPath(root.path);
      return top === source || relativeToRoot(source, top) !== null;
    });
    if (contains) throw new ValidationError(`This folder contains a storage location's reserved '${RESERVED_ROOT_DIR}' folder`);
  }

  /** A folder can't be moved or copied into itself or one of its subfolders
   *  (FIX-10). Checked on paths before storage, so every backend answers 400
   *  the same way; a file has no subfolders, so a file source never matches
   *  a real folder. */
  private refuseIntoItself(operation: "move" | "copy", sourcePath: string, targetDir: string): void {
    if (relativeToRoot(canonicalLogicalPath(sourcePath), canonicalLogicalPath(targetDir)) !== null) {
      throw new IntoItselfError(operation);
    }
  }

  private rootFromSnapshot(roots: Root[], path: string): Root | undefined {
    return this.deps.roots.resolveRootAndCanonicalPathFromRoots(roots, path)?.root;
  }

  /** The root that owns a path a write touches, or 403 — the same answer
   *  reads give (`resolveReadableRoot`), so "not one of your roots" and
   *  "not a storage URI" are indistinguishable and no write ever reaches
   *  storage with an unresolved root (docs/design/file-write-error-statuses.md). */
  private requireWriteRoot(roots: Root[], path: string): Root {
    const root = this.rootFromSnapshot(roots, path);
    if (!root) throw new ForbiddenError();
    return root;
  }

  async createEntry(
    ctx: FilesContext,
    parentPath: string,
    name: string,
    type: "file" | "directory",
    exclusive?: boolean,
  ): Promise<FileEntry> {
    await this.assertCanWrite(ctx);
    const roots = await this.writeRoots(ctx);
    // Files default to exclusive create — a bare POST must never
    // silently overwrite an existing object.
    const excl = exclusive === true || type === "file";
    const root = this.requireWriteRoot(roots, parentPath);
    this.refuseReservedTarget(roots, parentPath, name);
    assertSafeFileName(name, "entry");
    const created = await this.deps.storage.createEntry(
      ctx.organizationId,
      parentPath,
      name,
      type,
      root,
      excl ? { exclusive: true } : undefined,
    );
    await this.invalidateNotesForPath(ctx.organizationId, created.path, root);
    void this.recordIndexEntry(ctx.organizationId, created, root);
    void ctx.audit({
      action: AUDIT_ACTIONS.FileCreate,
      targetType: "file",
      targetId: created.path,
      metadata: { name, type, parentPath },
    });
    return created;
  }

  async rename(ctx: FilesContext, path: string, newName: string, exclusive = false): Promise<FileEntry> {
    await this.assertCanWrite(ctx);
    const roots = await this.writeRoots(ctx);
    const root = this.requireWriteRoot(roots, path);
    if (exclusive && path.endsWith("/")) {
      throw new ValidationError("Use the source entry path without a trailing slash");
    }
    // The adapters rename within the canonical parent ("agent://a/srv/x/"
    // renames /srv/x), so the guard computes the same parent.
    const canonical = canonicalLogicalPath(path);
    this.refuseReservedTarget(roots, canonical.slice(0, canonical.lastIndexOf("/")), newName);
    this.refuseContainingReserved(roots, path);
    // Renaming to the current name changes nothing (FIX-1): return the
    // entry without reaching the adapter, so no notes, search-index or
    // audit side effect runs for a path that didn't move.
    if (newName === storageBasename(canonical)) {
      return this.deps.storage.getFileInfo(ctx.organizationId, path, root);
    }
    assertSafeFileName(newName, "entry");
    // The same-name no-op returned above, so the rename is never lexically one.
    const renamed = await this.relocateRevokingLinks(ctx, root, path, false,
      () => this.deps.storage.rename(ctx.organizationId, path, newName, root, { exclusive }));
    await Promise.all([
      this.invalidateNotesForPath(ctx.organizationId, path, root),
      this.invalidateNotesForPath(ctx.organizationId, renamed.path, root),
    ]);
    void this.recordIndexRemoval(ctx.organizationId, path);
    void this.recordIndexEntry(ctx.organizationId, renamed, root);
    if (renamed?.type === "directory") {
      void this.recordIndexSubtree(ctx.organizationId, renamed.path, root);
    }
    void ctx.audit({
      action: AUDIT_ACTIONS.FileRename,
      targetType: renamed?.type ?? "file",
      targetId: renamed?.path ?? path,
      metadata: { fromPath: path, newName },
    });
    return renamed;
  }

  async move(ctx: FilesContext, sourcePath: string, targetDir: string, exclusive = false): Promise<FileEntry> {
    await this.assertCanWrite(ctx);
    const roots = await this.writeRoots(ctx);
    const sourceRoot = this.requireWriteRoot(roots, sourcePath);
    const targetRoot = this.requireWriteRoot(roots, targetDir);
    if (exclusive && sourcePath.endsWith("/")) {
      throw new ValidationError("Use the source entry path without a trailing slash");
    }
    this.refuseReservedTarget(roots, targetDir, storageBasename(canonicalLogicalPath(sourcePath)));
    this.refuseContainingReserved(roots, sourcePath);
    this.refuseIntoItself("move", sourcePath, targetDir);
    const trimmedSource = trimTrailingSlashes(sourcePath);
    const moved = await this.relocateRevokingLinks(ctx, sourceRoot, sourcePath,
      trimmedSource.slice(0, trimmedSource.lastIndexOf("/")) === trimTrailingSlashes(targetDir),
      () => this.deps.storage.move(
        ctx.organizationId,
        sourcePath,
        targetDir,
        sourceRoot,
        targetRoot,
        { exclusive },
      ));
    void this.recordIndexRemoval(ctx.organizationId, sourcePath);
    await Promise.all([
      this.invalidateNotesForPath(ctx.organizationId, sourcePath, sourceRoot),
      this.invalidateNotesForPath(ctx.organizationId, moved.path, this.rootFromSnapshot(roots, moved.path)),
    ]);
    const movedRoot = this.rootFromSnapshot(roots, moved.path);
    void this.recordIndexEntry(ctx.organizationId, moved, movedRoot);
    if (moved?.type === "directory") {
      void this.recordIndexSubtree(ctx.organizationId, moved.path, movedRoot);
    }
    void ctx.audit({
      action: AUDIT_ACTIONS.FileMove,
      targetType: moved?.type ?? "file",
      targetId: moved?.path ?? targetDir,
      metadata: { sourcePath, targetDir },
    });
    return moved;
  }

  async copy(ctx: FilesContext, sourcePath: string, targetDir: string): Promise<FileEntry> {
    // Write access (editor+) also implies reading the source: those roles
    // bypass read ACLs entirely, so no separate read check is needed.
    await this.assertCanWrite(ctx);
    const roots = await this.writeRoots(ctx);
    const sourceRoot = this.requireWriteRoot(roots, sourcePath);
    const targetRoot = this.requireWriteRoot(roots, targetDir);
    this.refuseReservedTarget(roots, targetDir, storageBasename(canonicalLogicalPath(sourcePath)));
    this.refuseContainingReserved(roots, sourcePath);
    this.refuseIntoItself("copy", sourcePath, targetDir);
    const copied = await this.deps.storage.copy(
      ctx.organizationId,
      sourcePath,
      targetDir,
      sourceRoot,
      targetRoot,
    );
    const copiedRoot = this.rootFromSnapshot(roots, copied.path);
    void this.recordIndexEntry(ctx.organizationId, copied, copiedRoot);
    await this.invalidateNotesForPath(ctx.organizationId, copied.path, copiedRoot);
    if (copied?.type === "directory") {
      void this.recordIndexSubtree(ctx.organizationId, copied.path, copiedRoot);
    }
    void ctx.audit({
      action: AUDIT_ACTIONS.FileCopy,
      targetType: copied?.type ?? "file",
      targetId: copied?.path ?? targetDir,
      metadata: { sourcePath, targetDir },
    });
    return copied;
  }

  async deleteEntry(ctx: FilesContext, path: string): Promise<void> {
    await this.assertCanWrite(ctx);
    const roots = await this.writeRoots(ctx);
    const root = this.requireWriteRoot(roots, path);
    this.refuseContainingReserved(roots, path);
    await this.deleteRevokingLinks(ctx, root, path);
    await this.invalidateNotesForPath(ctx.organizationId, path, root);
    // Catches subtree deletes too (search-indexer.removeFile LIKE-matches
    // descendants under `${path}/`).
    void this.recordIndexRemoval(ctx.organizationId, path);
    void ctx.audit({
      action: AUDIT_ACTIONS.FileDelete,
      targetType: "file",
      targetId: path,
      metadata: null,
    });
  }

  /**
   * Best-effort fan-out: each path is authorized + deleted independently,
   * and the result carries a per-path outcome so a partial failure
   * doesn't lose information about which succeeded. The client can
   * refresh and retry only the failing paths.
   */
  async bulkDelete(ctx: FilesContext, paths: string[]): Promise<BulkDeleteResult[]> {
    if (paths.length === 0) return [];
    if (paths.length > MAX_BULK_PATHS) {
      throw new ValidationError(`Cannot delete more than ${MAX_BULK_PATHS} items at once`);
    }
    // One role + billing check covers the whole batch (write access no
    // longer varies by path) — a caller without it gets a plain 403, like
    // the single-file delete, before anything is touched.
    await this.assertCanWrite(ctx);
    const roots = await this.writeRoots(ctx);
    // Process serially. The storage backends (R2/S3 and the agent
    // WebSocket RPC) get rate-limited on burst traffic; serial keeps
    // a 500-path delete from tripping a rate limiter or saturating
    // an agent's per-connection capacity. The search-indexer's
    // `removeFile` IS concurrency-safe (it's a single atomic DELETE)
    // — so a future tuning pass could chunk these in small parallel
    // groups without breaking the index.
    const results: BulkDeleteResult[] = [];
    for (const path of paths) {
      try {
        // An unroutable path fails just this entry (ok:false), like any
        // other per-path error.
        const root = this.requireWriteRoot(roots, path);
        this.refuseContainingReserved(roots, path);
        await this.deleteRevokingLinks(ctx, root, path);
        await this.invalidateNotesForPath(ctx.organizationId, path, root);
        void this.recordIndexRemoval(ctx.organizationId, path);
        // Each successful delete fires its own audit event — same
        // schema as the single-file delete handler so an analyst
        // querying for `action = "file.delete"` sees both bulk and
        // single deletes without a special-case filter.
        void ctx.audit({
          action: AUDIT_ACTIONS.FileDelete,
          targetType: "file",
          targetId: path,
          metadata: { bulk: true, batchSize: paths.length },
        });
        results.push({ path, ok: true });
      } catch (err) {
        // Server-side: log the real error for debugging. Client-side:
        // hand back a generic, non-leaking message so storage-backend
        // detail (R2 bucket, agent IDs, internal paths) doesn't leak
        // through the per-path result.
        console.error("bulk-delete: storage error", { path, err });
        const error = err instanceof IncompleteFolderDeletionError ? err.message : "Delete failed";
        results.push({ path, ok: false, error });
      }
    }
    return results;
  }

  /**
   * Order is load-bearing: authorize (403) → owning root (403) → size cap
   * (413) → buffer. A denied caller (viewer, billing-blocked org) or an
   * unroutable target must not force a full-size in-memory copy of the
   * upload before the 403.
   */
  async saveUpload(
    ctx: FilesContext,
    targetDir: string,
    file: UploadSource,
    options: { maxBytes: number; exclusive: boolean },
  ): Promise<FileEntry> {
    await this.assertCanWrite(ctx);
    const roots = await this.writeRoots(ctx);
    const root = this.requireWriteRoot(roots, targetDir);
    this.refuseReservedTarget(roots, targetDir, file.name);
    const limit = root.provider === "agent" ? Math.min(options.maxBytes, AGENT_UPLOAD_MAX_BYTES) : options.maxBytes;
    if (file.size > limit) throw new UploadTooLargeError(limit);
    const content = new Uint8Array(await file.arrayBuffer());
    const fileName = file.name;
    const uploaded = await this.deps.storage.saveUpload(
      ctx.organizationId,
      targetDir,
      fileName,
      content,
      root,
      options.exclusive ? { exclusive: true } : undefined,
    );
    await this.invalidateNotesForPath(ctx.organizationId, uploaded.path, root);
    void this.recordIndexEntry(ctx.organizationId, uploaded, root);
    void ctx.audit({
      action: AUDIT_ACTIONS.FileUpload,
      targetType: "file",
      targetId: uploaded.path,
      metadata: {
        name: fileName,
        size: file.size,
        targetDir,
        exclusive: options.exclusive || undefined,
      },
    });
    return uploaded;
  }

  /**
   * `content` is the already-encoded request body (the route applies the
   * byte cap); `text` is the same payload as a string for the notes-index
   * cache patch, which stores Markdown source.
   */
  async updateTextFile(
    ctx: FilesContext,
    path: string,
    content: Uint8Array,
    text: string,
  ): Promise<FileEntry> {
    await this.assertCanWrite(ctx);
    const roots = await this.writeRoots(ctx);
    const root = this.requireWriteRoot(roots, path);
    const info = await this.deps.storage.getFileInfo(ctx.organizationId, path, root);
    if (info.type !== "file" || !isEditableTextFile(info.name, info.mimeType)) {
      throw new FileNotEditableError();
    }
    const updated = await this.deps.storage.overwriteFile(ctx.organizationId, path, content, root);
    if (this.deps.notesIndex) {
      this.deps.notesIndex.updateCachedNote(ctx.organizationId, root, updated, text);
    }
    void this.recordIndexEntry(ctx.organizationId, updated, root);
    void ctx.audit({
      action: AUDIT_ACTIONS.FileUpdate,
      targetType: "file",
      targetId: updated.path,
      metadata: { path, size: content.byteLength },
    });
    return updated;
  }

  // ── Version history (R2/S3 only) ─────────────────────────────────────

  async listVersions(ctx: FilesContext, path: string): Promise<VersionsListResult> {
    const roots = await this.deps.roots.listByOrganization(ctx.organizationId);
    if (!(await this.deps.acl.canReadPath(
      ctx.organizationId,
      ctx.user.id,
      ctx.member.role,
      path,
      roots,
    ))) {
      throw new ForbiddenError();
    }
    const root = this.deps.roots.resolveRootAndCanonicalPathFromRoots(roots, path)?.root ?? null;
    if (!root) throw new NotFoundError("Path is outside any configured root");
    // Provider not supported (currently agent-backed). Return a
    // structured 200 with `supported: false` rather than a 4xx so
    // the client can switch UI states off the shape, not off an
    // error string. Mirrors the GET /api/roots/:id/versioning shape.
    if (root.provider !== "r2" && root.provider !== "s3") {
      return { supported: false, versions: [] };
    }
    try {
      const versions = await this.deps.versions.listVersions(ctx.organizationId, path, root);
      return { supported: true, versions };
    } catch (err) {
      // R2 doesn't implement bucket versioning — same `supported: false`
      // shape as agent-backed roots so the dialog renders the
      // "not available" state instead of a 500.
      if (err instanceof VersioningNotSupportedError) {
        return { supported: false, versions: [] };
      }
      console.error("listVersions failed", { path, err });
      throw new DomainError("Couldn't load version history", 500);
    }
  }

  /** Shared gate for restore/undelete: write permission on the path +
   *  an R2/S3-backed root. */
  private async versionWriteContext(ctx: FilesContext, path: string): Promise<Root> {
    await this.assertCanWrite(ctx);
    const roots = await this.deps.roots.listByOrganization(ctx.organizationId);
    const root = this.deps.roots.resolveRootAndCanonicalPathFromRoots(roots, path)?.root ?? null;
    if (!root) throw new NotFoundError("Path is outside any configured root");
    if (root.provider !== "r2" && root.provider !== "s3") {
      throw new ValidationError("Version history is only available for R2/S3 storage");
    }
    return root;
  }

  async restoreVersion(ctx: FilesContext, path: string, versionId: string): Promise<void> {
    const root = await this.versionWriteContext(ctx, path);
    try {
      await this.deps.versions.restoreVersion(ctx.organizationId, path, versionId, root);
      // Restore creates a new current version whose size/modifiedAt
      // differ from whatever's in search_index. Refresh the row so
      // hits return accurate metadata until the next /reindex.
      // Fire-and-forget: search staleness isn't worth a 500.
      void this.deps.storage.getFileInfo(ctx.organizationId, path, root)
        .then((entry) => this.recordIndexEntry(ctx.organizationId, entry, root))
        .catch((err) => console.warn("post-restore reindex failed:", (err as Error).message));
      void ctx.audit({
        action: AUDIT_ACTIONS.FileRestore,
        targetType: "file",
        targetId: path,
        metadata: { versionId },
      });
    } catch (err) {
      // Don't echo raw SDK error messages — S3ServiceException strings
      // can leak bucket/region/key/headers (Authorization, etc.) into
      // the response. Log server-side, return a generic to the client.
      console.error("file restore failed", { path, versionId, err });
      throw new ValidationError("Restore failed");
    }
  }

  async undeleteVersion(ctx: FilesContext, path: string): Promise<void> {
    const root = await this.versionWriteContext(ctx, path);
    try {
      await this.deps.versions.undeleteFile(ctx.organizationId, path, root);
      // Delete called recordIndexRemoval; undelete is the inverse, so
      // we have to put the row back. Without this the file shows in
      // listings but never matches a search.
      void this.deps.storage.getFileInfo(ctx.organizationId, path, root)
        .then((entry) => this.recordIndexEntry(ctx.organizationId, entry, root))
        .catch((err) => console.warn("post-undelete reindex failed:", (err as Error).message));
      void ctx.audit({
        action: AUDIT_ACTIONS.FileUndelete,
        targetType: "file",
        targetId: path,
        metadata: null,
      });
    } catch (err) {
      // See restore branch above — generic message, log internally.
      console.error("file undelete failed", { path, err });
      throw new ValidationError("Undelete failed");
    }
  }

  // ── Share links on rename/move (FIX-7) and delete (FIX-8) ────────────

  /** Revoke the links of `fromPath` before storage moves it, so no
   *  outcome leaves them live after a successful rename or move and no
   *  failure to revoke leaves a committed one behind (docs/design/
   *  fix-7-share-links-on-rename.md). A lexical no-op (same name, same
   *  folder) holds nothing; a refused or unexpectedly no-op relocation
   *  restores the links whose file is still where it was. */
  private async relocateRevokingLinks(
    ctx: FilesContext,
    root: Root,
    fromPath: string,
    lexicalNoOp: boolean,
    relocate: () => Promise<FileEntry>,
  ): Promise<FileEntry> {
    if (lexicalNoOp) return relocate();
    const hold = await this.holdLinks(ctx, root, fromPath, "relocated");
    if (!hold) return relocate();
    let entry: FileEntry;
    try {
      entry = await relocate();
    } catch (error) {
      await this.releaseLinksStillInPlace(ctx, root, hold);
      throw error;
    }
    if (trimTrailingSlashes(entry.path) === trimTrailingSlashes(fromPath)) {
      await this.releaseLinksStillInPlace(ctx, root, hold);
    } else {
      await this.deps.shares.confirmHold(ctx, hold);
    }
    return entry;
  }

  /** Delete `path`, ending its links the same way (FIX-8, docs/design/
   *  fix-8-delete-revokes-shares.md): revoke before storage, audit with
   *  `reason: "deleted"` once the delete happened, and, if storage threw,
   *  restore only the links whose file survived it (a folder delete can
   *  stop partway). Every delete path — single, bulk, a note deleted from
   *  Notes, the API — reaches storage only through here. */
  private async deleteRevokingLinks(ctx: FilesContext, root: Root, path: string): Promise<void> {
    const hold = await this.holdLinks(ctx, root, path, "deleted");
    if (!hold) return this.deps.storage.deleteEntry(ctx.organizationId, path, root);
    try {
      await this.deps.storage.deleteEntry(ctx.organizationId, path, root);
    } catch (error) {
      await this.releaseLinksStillInPlace(ctx, root, hold);
      throw error;
    }
    await this.deps.shares.confirmHold(ctx, hold);
  }

  /** Step 1 for both: stat the entry and revoke its links. A folder's hold
   *  covers everything under it; a file's covers only itself, since an
   *  object `a` and an object `a/b.txt` can coexist. Only R2/S3 roots can
   *  have public links (share creation refuses the rest), so other roots
   *  hold nothing (null). */
  private async holdLinks(ctx: FilesContext, root: Root, path: string, reason: LinkHoldReason): Promise<LinkHold | null> {
    if (root.provider !== "r2" && root.provider !== "s3") return null;
    const source = await this.deps.storage.getFileInfo(ctx.organizationId, path, root);
    return this.deps.shares.holdLinks(ctx.organizationId, path, source.type === "directory", reason);
  }

  /** Restore a held link only while its file is still at the link's path.
   *  If it is gone (a concurrent change of the same entry succeeded, or a
   *  folder delete removed it before failing), it stays revoked: fail
   *  closed. Links can only be made for files, so a folder there now is
   *  not their file either. */
  private async releaseLinksStillInPlace(ctx: FilesContext, root: Root, hold: LinkHold): Promise<void> {
    if (hold.rows.length === 0) return;
    const paths = [...new Set(hold.rows.map((row) => row.filePath))];
    const present = new Set<string>();
    for (let i = 0; i < paths.length; i += RELEASE_STAT_CONCURRENCY) {
      await Promise.all(paths.slice(i, i + RELEASE_STAT_CONCURRENCY).map(async (filePath) => {
        try {
          const info = await this.deps.storage.getFileInfo(ctx.organizationId, filePath, root);
          if (info.type === "file") present.add(filePath);
        } catch {
          // Gone or unreadable: keep the link revoked.
        }
      }));
    }
    const ids = hold.rows.filter((row) => present.has(row.filePath)).map((row) => row.id);
    if (ids.length > 0) await this.deps.shares.releaseHold(hold, ids);
  }

  // ── Side effects (search index + notes index) ────────────────────────

  /**
   * Best-effort live index update. Resolves the path's root and writes the
   * entry's metadata to the search_index table. Errors logged and swallowed;
   * callers `void` the promise to fire-and-forget — search staleness must
   * not block a successful write.
   */
  private recordIndexEntry(
    organizationId: string,
    entry: { name: string; path: string; type: string; size: number; modifiedAt: number; mimeType: string | null } | null | undefined,
    knownRoot?: Root,
  ): Promise<void> {
    if (!entry || entry.type !== "file") return Promise.resolve();
    return backgroundTasks.run("search.index-entry", async () => {
      const root = knownRoot ?? await this.deps.roots.findRootForPath(organizationId, entry.path);
      if (!root) return;
      await this.deps.indexer.indexEntry(organizationId, root.id, entry);
    }, { retries: 1 });
  }

  private recordIndexRemoval(organizationId: string, path: string): Promise<void> {
    return backgroundTasks.run("search.remove-entry", async () => {
      await this.deps.indexer.removeFile(organizationId, path);
    }, { retries: 1 });
  }

  /**
   * Walks `subtreePath` via the storage port's listDirectory (which is
   * provider-dispatched) and indexes every descendant file as
   * metadata-only. Used after a directory move/copy — the route handler
   * only returns the top-level entry, so descendants would otherwise
   * vanish from search until the next /reindex.
   *
   * Fire-and-forget: the caller `void`s the promise so the write op returns
   * immediately. Errors are swallowed (search staleness must not surface as a
   * 500 to the user).
   */
  private recordIndexSubtree(
    organizationId: string,
    subtreePath: string,
    knownRoot?: Root,
  ): Promise<void> {
    return backgroundTasks.run("search.index-subtree", async () => {
      const root = knownRoot ?? await this.deps.roots.findRootForPath(organizationId, subtreePath);
      if (!root) return;
      await this.deps.indexer.indexSubtree(
        organizationId,
        root.id,
        subtreePath,
        (path, options) => this.deps.storage.listDirectory(organizationId, path, options, root),
      );
    });
  }

  private invalidateNotesForPath(
    organizationId: string,
    path: string,
    knownRoot?: Root,
  ): Promise<void> {
    if (!this.deps.notesIndex) return Promise.resolve();
    const notesIndex = this.deps.notesIndex;
    return backgroundTasks.run("notes.invalidate", async () => {
      const root = knownRoot ?? await this.deps.roots.findRootForPath(organizationId, path);
      if (root) notesIndex.invalidate(organizationId, root.id);
    });
  }
}
