import type { RootService } from "./root.service";
import type { DirectoryPage, FileEntry, ListOptions, Root } from "../types";
import type { R2StorageService } from "./r2-storage.service";
import type { AgentStorageService } from "./agent-storage.service";
import type { AgentTunnelService } from "./agent-tunnel.service";

/** Thrown when the storage backend that owns a path can't perform the
 *  requested operation — e.g. move/copy on an agent-backed root, or a
 *  cross-backend move between buckets and agents. Route handlers map this
 *  to a 4xx instead of letting Elysia surface a generic 500. */
export class StorageOperationNotSupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageOperationNotSupportedError";
  }
}

/** Thrown for a path that names none of the supported storage schemes.
 *  `FilesService` refuses a path no root owns with 403 before any storage
 *  call, so this is the dispatcher's defense in depth; it maps to 400
 *  `{ error }` in services/errors.ts instead of a plain-text 500. */
export class UnsupportedStoragePathError extends Error {
  constructor(path: string) {
    super(`Unsupported storage path: ${path} (must start with r2://, s3://, or agent://)`);
    this.name = "UnsupportedStoragePathError";
  }
}

/** Routes file operations to the storage backend that owns the path. After
 *  the local-disk removal in migration 0015 there are only two backends:
 *
 *   - paths starting with `r2://` or `s3://` → {@link R2StorageService}
 *   - paths starting with `agent://`         → {@link AgentStorageService}
 *
 *  Anything else throws {@link UnsupportedStoragePathError} (400) so a
 *  bug in a route handler surfaces with an obvious message rather than
 *  attempting filesystem operations against an attacker-controlled string. */
export class FileSystemService {
  private r2Storage: R2StorageService;
  private agentStorage: AgentStorageService;

  constructor(
    private rootService: RootService,
    private agentTunnel: AgentTunnelService,
    // Storage adapters are injected by the composition root so tests
    // substitute stubs instead of swapping private fields via cast —
    // no fallback construction here; an omitted adapter is a
    // compile-time error, not a silently real backend.
    r2StorageService: R2StorageService,
    agentStorageService: AgentStorageService,
  ) {
    this.r2Storage = r2StorageService;
    this.agentStorage = agentStorageService;
  }

  private isObjectStoragePath(path: string): boolean {
    return path.startsWith("r2://") || path.startsWith("s3://");
  }

  private isAgentPath(path: string): boolean {
    return path.startsWith("agent://");
  }

  /** Throws if the path isn't one of the supported schemes. Callers can
   *  rely on the return type narrowing — after `assertSupportedPath` the
   *  path is guaranteed to be routable. */
  private assertSupportedPath(path: string): void {
    if (!this.isObjectStoragePath(path) && !this.isAgentPath(path)) {
      throw new UnsupportedStoragePathError(path);
    }
  }

  async listDirectory(
    organizationId: string,
    dirPath: string,
    options: ListOptions,
    knownRoot?: Root,
  ): Promise<FileEntry[]> {
    this.assertSupportedPath(dirPath);
    if (this.isAgentPath(dirPath)) {
      return this.agentStorage.listDirectory(organizationId, dirPath, options, knownRoot);
    }
    return this.r2Storage.listDirectory(organizationId, dirPath, options, knownRoot);
  }

  async listDirectoryPage(
    organizationId: string,
    dirPath: string,
    options: ListOptions,
    cursor: string | null,
    limit: number,
    knownRoot?: Root,
  ): Promise<DirectoryPage> {
    this.assertSupportedPath(dirPath);
    if (this.isAgentPath(dirPath)) {
      return this.agentStorage.listDirectoryPage(organizationId, dirPath, options, cursor, limit, knownRoot);
    }
    return this.r2Storage.listDirectoryPage(organizationId, dirPath, options, cursor, limit, knownRoot);
  }

  async getFileInfo(organizationId: string, filePath: string, knownRoot?: Root): Promise<FileEntry> {
    this.assertSupportedPath(filePath);
    if (this.isAgentPath(filePath)) {
      return this.agentStorage.getFileInfo(organizationId, filePath, knownRoot);
    }
    return this.r2Storage.getFileInfo(organizationId, filePath, knownRoot);
  }

  async readFile(organizationId: string, filePath: string, knownRoot?: Root): Promise<ReadableStream> {
    this.assertSupportedPath(filePath);
    if (this.isAgentPath(filePath)) {
      return this.agentStorage.readFile(organizationId, filePath, knownRoot);
    }
    return this.r2Storage.readFile(organizationId, filePath, knownRoot);
  }

  /**
   * Returns a URL the browser can use to fetch this file directly from the
   * storage provider, or null if no such handoff is available. R2/S3 use
   * presigned URLs; agent roots use a Cloudflare-Tunnel handoff iff the
   * admin has configured one.
   */
  async getDownloadUrl(
    organizationId: string,
    filePath: string,
    downloadFilename: string,
    knownRoot?: Root,
  ): Promise<string | null> {
    this.assertSupportedPath(filePath);
    if (this.isObjectStoragePath(filePath)) {
      return knownRoot
        ? this.r2Storage.getDownloadUrl(organizationId, filePath, downloadFilename, 300, knownRoot)
        : this.r2Storage.getDownloadUrl(organizationId, filePath, downloadFilename);
    }
    try {
      const { root, absolutePath, rootPath } = await this.agentStorage.resolveContext(
        organizationId,
        filePath,
        knownRoot,
      );
      return this.agentTunnel.signDownloadUrl(root.agentId!, organizationId, rootPath, absolutePath);
    } catch {
      return null;
    }
  }

  async getPreview(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<{ type: "text" | "image" | "metadata"; content: string | null }> {
    this.assertSupportedPath(filePath);
    if (this.isAgentPath(filePath)) {
      return this.agentStorage.getPreview(organizationId, filePath, knownRoot);
    }
    return this.r2Storage.getPreview(organizationId, filePath, knownRoot);
  }

  async createEntry(
    organizationId: string,
    parentPath: string,
    name: string,
    type: "file" | "directory",
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    this.assertSupportedPath(parentPath);
    if (this.isAgentPath(parentPath)) {
      return this.agentStorage.createEntry(
        organizationId,
        parentPath,
        name,
        type,
        knownRoot,
        options,
      );
    }
    return this.r2Storage.createEntry(
      organizationId,
      parentPath,
      name,
      type,
      knownRoot,
      options,
    );
  }

  async rename(
    organizationId: string,
    filePath: string,
    newName: string,
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    this.assertSupportedPath(filePath);
    if (this.isAgentPath(filePath)) {
      // The agent's exclusive flag guards writes only. Rename can replace
      // an existing target, even after a successful existence check.
      if (options?.exclusive) {
        throw new StorageOperationNotSupportedError("Exclusive rename is not supported on agent-backed roots");
      }
      return this.agentStorage.rename(organizationId, filePath, newName, knownRoot);
    }
    return this.r2Storage.rename(organizationId, filePath, newName, knownRoot, options);
  }

  async deleteEntry(organizationId: string, filePath: string, knownRoot?: Root): Promise<void> {
    this.assertSupportedPath(filePath);
    if (this.isAgentPath(filePath)) {
      await this.agentStorage.deleteEntry(organizationId, filePath, knownRoot);
      return;
    }
    await this.r2Storage.deleteEntry(organizationId, filePath, knownRoot);
  }

  async move(
    organizationId: string,
    sourcePath: string,
    targetDir: string,
    sourceRoot?: Root,
    targetRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    this.assertSupportedPath(sourcePath);
    this.assertSupportedPath(targetDir);
    // Cross-backend moves never made sense (different stores, different
    // atomicity). Reject so callers can't accidentally bridge buckets
    // and agents.
    if (this.isObjectStoragePath(sourcePath) !== this.isObjectStoragePath(targetDir)) {
      throw new StorageOperationNotSupportedError(
        "Move between object storage and agent storage is not supported",
      );
    }
    if (this.isAgentPath(sourcePath)) {
      // AgentStorageService doesn't expose move (would need WebSocket RPC
      // verbs we haven't built yet). Pre-removal of local storage, the
      // FileSystemService never dispatched move to the agent either.
      throw new StorageOperationNotSupportedError(
        "Move is not yet supported on agent-backed roots",
      );
    }
    await this.assertSameObjectStorageRoot(
      organizationId,
      sourcePath,
      targetDir,
      sourceRoot,
      targetRoot,
      "Move",
    );
    return this.r2Storage.move(organizationId, sourcePath, targetDir, sourceRoot, targetRoot, options);
  }

  async copy(
    organizationId: string,
    sourcePath: string,
    targetDir: string,
    sourceRoot?: Root,
    targetRoot?: Root,
  ): Promise<FileEntry> {
    this.assertSupportedPath(sourcePath);
    this.assertSupportedPath(targetDir);
    if (this.isObjectStoragePath(sourcePath) !== this.isObjectStoragePath(targetDir)) {
      throw new StorageOperationNotSupportedError(
        "Copy between object storage and agent storage is not supported",
      );
    }
    if (this.isAgentPath(sourcePath)) {
      throw new StorageOperationNotSupportedError(
        "Copy is not yet supported on agent-backed roots",
      );
    }
    // R2/S3 CopyObject is same-root only. Surface that as the structured
    // 400 the attach fallback expects — a plain Error becomes a generic 500
    // and skips download+upload.
    await this.assertSameObjectStorageRoot(
      organizationId,
      sourcePath,
      targetDir,
      sourceRoot,
      targetRoot,
      "Copy",
    );
    return this.r2Storage.copy(organizationId, sourcePath, targetDir, sourceRoot, targetRoot);
  }

  /** Reject cross-root object-storage move/copy before R2 throws a plain Error. */
  private async assertSameObjectStorageRoot(
    organizationId: string,
    sourcePath: string,
    targetDir: string,
    sourceRoot: Root | undefined,
    targetRoot: Root | undefined,
    op: "Copy" | "Move",
  ): Promise<void> {
    const src = sourceRoot ?? (await this.rootService.findRootForPath(organizationId, sourcePath));
    const dst = targetRoot ?? (await this.rootService.findRootForPath(organizationId, targetDir));
    if (src && dst && src.id !== dst.id) {
      throw new StorageOperationNotSupportedError(
        `${op} between different object-storage roots is not supported`,
      );
    }
  }

  async saveUpload(
    organizationId: string,
    targetDir: string,
    fileName: string,
    content: Uint8Array,
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    this.assertSupportedPath(targetDir);
    if (this.isAgentPath(targetDir)) {
      return this.agentStorage.saveUpload(
        organizationId,
        targetDir,
        fileName,
        content,
        knownRoot,
        options,
      );
    }
    return this.r2Storage.saveUpload(
      organizationId,
      targetDir,
      fileName,
      content,
      knownRoot,
      options,
    );
  }

  async overwriteFile(
    organizationId: string,
    filePath: string,
    content: Uint8Array,
    knownRoot?: Root,
  ): Promise<FileEntry> {
    this.assertSupportedPath(filePath);
    if (this.isAgentPath(filePath)) {
      return this.agentStorage.overwriteFile(organizationId, filePath, content, knownRoot);
    }
    return this.r2Storage.overwriteFile(organizationId, filePath, content, knownRoot);
  }
}
