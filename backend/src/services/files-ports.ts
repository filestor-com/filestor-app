// Narrow ports for FilesService. Each is a structural slice of an
// existing concrete service (FileSystemService, RootService, AclService,
// SearchIndexer, R2StorageService, NotesIndexService) so production
// wiring passes the real objects and tests substitute fakes — same
// pattern as root-ports.ts / acl-ports.ts.
import type {
  DirectoryPage,
  FileEntry,
  FileVersion,
  ListOptions,
  Root,
} from "../types";
import type { ReadableScopes } from "./acl.service";
import type { RequestContext } from "./request-context";
import type { LinkHold, LinkHoldReason } from "./shares.service";

/** Storage dispatch surface. FileSystemService satisfies this
 *  structurally; controllers also hold it directly for transport-bound
 *  reads (streaming bodies, presigned redirects). */
export interface FilesStoragePort {
  listDirectory(
    organizationId: string,
    dirPath: string,
    options?: ListOptions,
    knownRoot?: Root,
  ): Promise<FileEntry[]>;
  listDirectoryPage(
    organizationId: string,
    dirPath: string,
    options: ListOptions,
    cursor: string | null,
    limit: number,
    knownRoot?: Root,
  ): Promise<DirectoryPage>;
  getFileInfo(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<FileEntry>;
  readFile(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<ReadableStream>;
  getDownloadUrl(
    organizationId: string,
    filePath: string,
    downloadFilename?: string,
    knownRoot?: Root,
  ): Promise<string | null>;
  getPreview(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<{ type: "text" | "image" | "metadata"; content: string | null }>;
  createEntry(
    organizationId: string,
    parentPath: string,
    name: string,
    type: "file" | "directory",
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry>;
  rename(
    organizationId: string,
    filePath: string,
    newName: string,
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry>;
  move(
    organizationId: string,
    sourcePath: string,
    targetDir: string,
    sourceRoot?: Root,
    targetRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry>;
  copy(
    organizationId: string,
    sourcePath: string,
    targetDir: string,
    sourceRoot?: Root,
    targetRoot?: Root,
  ): Promise<FileEntry>;
  deleteEntry(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<void>;
  saveUpload(
    organizationId: string,
    targetDir: string,
    fileName: string,
    content: Uint8Array,
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry>;
  overwriteFile(
    organizationId: string,
    filePath: string,
    content: Uint8Array,
    knownRoot?: Root,
  ): Promise<FileEntry>;
}

export interface FilesRootsPort {
  listByOrganization(organizationId: string): Promise<Root[]>;
  resolveRootAndCanonicalPathFromRoots(
    roots: Root[],
    targetPath: string,
  ): { root: Root; canonicalPath: string } | null;
  findRootForPath(organizationId: string, targetPath: string): Promise<Root | null>;
}

export interface FilesAclPort {
  canReadPath(
    organizationId: string,
    userId: string,
    roleName: string,
    requestedPath: string,
    knownRoots?: Root[],
  ): Promise<boolean>;
  getReadableScopes(
    organizationId: string,
    userId: string,
    roleName: string,
    knownRoots?: Root[],
  ): Promise<ReadableScopes>;
}

export interface FilesIndexPort {
  indexEntry(
    organizationId: string,
    rootId: string,
    entry: {
      name: string;
      path: string;
      type: string;
      size: number;
      modifiedAt: number;
      mimeType: string | null;
    },
  ): Promise<void>;
  indexSubtree(
    organizationId: string,
    rootId: string,
    subtreePath: string,
    listDirectory: (path: string, options: ListOptions) => Promise<FileEntry[]>,
  ): Promise<void>;
  removeFile(organizationId: string, filePath: string): Promise<void>;
}

export interface FilesNotesPort {
  invalidate(organizationId: string, rootId: string): void;
  updateCachedNote(
    organizationId: string,
    root: Root,
    entry: { path: string; name: string; size: number; modifiedAt: number },
    content: string,
  ): void;
}

/** Ends the public links of a renamed, moved (FIX-7) or deleted (FIX-8)
 *  path — satisfied by SharesService (docs/design/fix-7-share-links-on-
 *  rename.md, docs/design/fix-8-delete-revokes-shares.md). The links are
 *  revoked before storage is touched, then audited when the change
 *  happened, or restored, where their file is still in place, when it was
 *  refused or a no-op. */
export interface FilesSharesPort {
  holdLinks(organizationId: string, path: string, descendants: boolean, reason: LinkHoldReason): Promise<LinkHold>;
  confirmHold(ctx: RequestContext, hold: LinkHold): Promise<void>;
  releaseHold(hold: LinkHold, ids: readonly string[]): Promise<void>;
}

/** R2/S3-native versioning — satisfied by R2StorageService. Kept off the
 *  storage port because agent-backed roots can't serve it; callers gate
 *  on `root.provider` first. */
export interface FilesVersioningPort {
  listVersions(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<FileVersion[]>;
  restoreVersion(
    organizationId: string,
    filePath: string,
    versionId: string,
    knownRoot?: Root,
  ): Promise<void>;
  undeleteFile(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<void>;
}

/** Conversion adapter used only after file read authorization succeeds. */
export interface FilesPdfConversionPort {
  convertToPdf(organizationId: string, path: string, root: Root): Promise<string>;
}
