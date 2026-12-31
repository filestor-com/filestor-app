import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetBucketCorsCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  S3Client,
  type CORSRule,
  type ListObjectsV2Output,
} from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { contentDisposition } from "../utils/content-disposition";
import { extname, posix } from "path";
import type { DirectoryPage, FileEntry, FileVersion, ListOptions, Root } from "../types";
import { sortFileEntries } from "@filestor/shared/sorting";
import type { RootResolver } from "./root-resolver";
import { StorageOperationNotSupportedError } from "./filesystem.service";
import { assertSafeFileName, InvalidFileNameError } from "../security";
import type { EgressResponse, ObjectStorageEgressPort } from "./object-storage-ports";
import {
  isCanonicalObjectStoragePath,
  isNoSuchCorsConfiguration,
  isNotImplementedError,
  VersioningNotSupportedError,
} from "./object-storage";
import { mimeTypeForName as sharedMimeTypeForName } from "./mime-types";
import { isReservedRelativePath, OBJECT_KEY_MAX_BYTES, relativeToRoot } from "@filestor/shared/paths";
import { BOARD_OBJECT_MAX_BYTES, type BoardObjectRead, type BoardObjectWrite } from "./board-store-ports";

const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Keys the board store may use: one board's database (S1d) and its image
 *  objects (S1h-2). */
const BOARD_OBJECT_KEY_RE = new RegExp(`^\\.filestor/boards/${UUID_PART}/(board\\.sqlite\\.gz|assets/${UUID_PART})$`);
const BOARD_ID_RE = new RegExp(`^${UUID_PART}$`);

/** Reads a stream into memory, cancelling it as soon as it passes `limit`. */
async function readBounded(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new Error("Board object is too large");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function httpStatusOf(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
}
import { DomainError, ForbiddenError, IncompleteFolderDeletionError, IntoItselfError, NotFoundError, R2FolderSpellingError } from "./errors";

/** Wall-clock cap on the unauthenticated CORS preflight probe. */
const CORS_PROBE_TIMEOUT_MS = 10_000;

const OBJECT_STORAGE_MIME_BY_EXT: Record<string, string> = {
  ".webp": "image/webp",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".doc": "application/msword",
  ".xls": "application/vnd.ms-excel",
  ".ppt": "application/vnd.ms-powerpoint",
};

type R2Context = {
  root: Root;
  key: string;
  client: S3Client;
};

type ResolvedFileInfo = {
  entry: FileEntry;
  /** The provider's stored Content-Type header, before extension fallback. */
  storedMimeType: string | null;
};

type ListedObject = { Size?: number; LastModified?: Date };

type FolderObject = ListedObject & { Key?: string; ETag?: string };
type CopiedPage = { count: number; digest: string };

// Keep one receipt per page rather than retaining every key in a large tree.
// JSON framing preserves key boundaries even for opaque names with delimiters.
function pageDigest(objects: FolderObject[]): string {
  const hash = createHash("sha256");
  for (const { Key, ETag, Size, LastModified } of objects) {
    hash.update(JSON.stringify([Key, ETag, Size, LastModified]));
  }
  return hash.digest("hex");
}

// A delimiter listing must describe direct children of the requested folder.
// Some R2 responses include aliases or the parent itself as a CommonPrefix.
// Refuse the page before turning any such row into a selectable Explorer path.
function checkR2Listing(root: Root, prefix: string, page: ListObjectsV2Output): void {
  if (root.provider !== "r2") return;
  if (page.Prefix !== undefined && page.Prefix !== prefix) throw new R2FolderSpellingError();
  function checkChild(key: string) {
    const name = key.slice(prefix.length, key.endsWith("/") ? -1 : undefined);
    if (!key.startsWith(prefix) || !name || name === "." || name === ".." || name.includes("/")) {
      throw new R2FolderSpellingError();
    }
  }
  for (const { Prefix } of page.CommonPrefixes ?? []) {
    if (!Prefix?.endsWith("/")) throw new R2FolderSpellingError();
    checkChild(Prefix);
  }
  for (const { Key } of page.Contents ?? []) {
    if (!Key) throw new R2FolderSpellingError();
    if (Key !== prefix) checkChild(Key);
  }
}

function sourceChanged(): DomainError {
  return new DomainError("The source folder changed. Compare both folders before retrying.", 412);
}

function assertEntryKeyLength(key: string): void {
  if (Buffer.byteLength(key) > OBJECT_KEY_MAX_BYTES) {
    throw new InvalidFileNameError(`Object path exceeds ${OBJECT_KEY_MAX_BYTES} UTF-8 bytes. Use a shorter name or parent path.`);
  }
}

function relocationConflict(guidance = ""): Error {
  const error = new Error("A file or folder already exists at the destination." + guidance);
  error.name = "ObjectAlreadyExistsError";
  return error;
}

export class R2StorageService {
  private clients = new Map<string, S3Client>();

  /** `egress` carries every byte this service sends to an object-storage
   *  endpoint (SDK calls and the CORS probe), so each connection is dialed
   *  only to an address proven public at dial time — see
   *  object-storage-ports.ts. Required: no self-wired fallback (MED-38). */
  constructor(
    private rootService: RootResolver,
    private egress: ObjectStorageEgressPort,
  ) {}

  private assertSafeName(name: string): void {
    assertSafeFileName(name);
  }

  private getClient(root: Root): S3Client {
    if (!root.r2AccessKeyId || !root.r2SecretAccessKey) {
      throw new Error("Object-storage root is missing credentials");
    }
    if (root.provider === "r2" && !root.r2Endpoint) {
      throw new Error("R2 root is missing endpoint");
    }
    if (root.provider === "s3" && !root.s3Region) {
      throw new Error("S3 root is missing region");
    }

    // r2SecretAccessKey arrives decrypted (encryptedText customType handles
    // it at the Drizzle layer). If decryption failed because the master key
    // rotated and the previous key wasn't in FILESTOR_DATA_KEY_PREVIOUS,
    // the customType returns the raw ciphertext as-is — the S3 client
    // would then 403 on requests, which is the correct fail-loud behavior.

    const cacheKey = `${root.id}:${root.r2Endpoint ?? ""}:${root.s3Region ?? ""}:${root.r2AccessKeyId}`;
    const existing = this.clients.get(cacheKey);
    if (existing) return existing;

    const client = new S3Client({
      // R2 uses "auto"; S3 uses the real region. Custom endpoint (set on S3
      // roots only for S3-compatible providers like MinIO) is passed through
      // when present, otherwise the SDK derives AWS's standard endpoint.
      region: root.provider === "r2" ? "auto" : root.s3Region!,
      endpoint: root.r2Endpoint ? root.r2Endpoint : undefined,
      credentials: {
        accessKeyId: root.r2AccessKeyId,
        secretAccessKey: root.r2SecretAccessKey,
      },
      // Every SDK connection goes through the pinned, public-only agent:
      // the endpoint hostname is admin-supplied and could be re-pointed at
      // an internal address after root creation (DNS rebinding). Applied to
      // default AWS endpoints too — they resolve publicly anyway, and the
      // region is part of the hostname.
      requestHandler: { httpsAgent: this.egress.httpsAgent },
    });
    this.clients.set(cacheKey, client);
    return client;
  }

  private async getContext(
    organizationId: string,
    targetPath: string,
    knownRoot?: Root,
  ): Promise<R2Context> {
    const root = knownRoot ?? await this.rootService.findRootForPath(organizationId, targetPath);
    // A path outside the caller's org roots is a routine authorization
    // miss (a stale link, another tenant's path) — a 403 like the read
    // path, not a 500 that echoes an internal message.
    if (!root || (root.provider !== "r2" && root.provider !== "s3")) {
      throw new ForbiddenError();
    }
    const relativePath = relativeToRoot(root.path, targetPath);
    if (root.organizationId !== organizationId || relativePath === null) {
      throw new ForbiddenError();
    }
    // Defense in depth: a caller-supplied known root skips the resolver,
    // which already refuses the reserved `.filestor/` directory.
    if (isReservedRelativePath(relativePath)) throw new ForbiddenError();
    if (!root.r2Bucket) throw new Error("Object-storage root is missing bucket");

    const prefix = this.rootPrefix(root);
    const key = [prefix, relativePath].filter(Boolean).join("/");
    return { root, key, client: this.getClient(root) };
  }

  private objectPath(root: Root, key: string): string {
    const prefix = this.rootPrefix(root);
    const relativeKey = prefix && key === prefix
      ? ""
      : prefix && key.startsWith(`${prefix}/`)
        ? key.slice(prefix.length + 1)
        : key;
    return relativeKey ? `${root.path}/${relativeKey}` : root.path;
  }

  private directoryPrefix(key: string): string {
    if (!key) return "";
    return key.endsWith("/") ? key : `${key}/`;
  }

  // R2 can address canonically equivalent spellings as the same object.
  // Compare only. Sending the normalized key would change the stored spelling.
  private transferComparisonKey(root: Root, key: string): string {
    return root.provider === "r2" ? key.normalize("NFC") : key;
  }

  private isInsideSource(root: Root, source: string, targetDir: string): boolean {
    const prefix = this.transferComparisonKey(root, this.directoryPrefix(source));
    return this.transferComparisonKey(root, this.directoryPrefix(targetDir)).startsWith(prefix);
  }

  private rootPrefix(root: Root): string {
    return root.r2Prefix?.replace(/^\/+|\/+$/g, "") ?? "";
  }

  private fileNameFromKey(key: string): string {
    return key.replace(/\/$/, "").split("/").pop() ?? key;
  }

  private mimeTypeForName(name: string): string | null {
    return sharedMimeTypeForName(name, OBJECT_STORAGE_MIME_BY_EXT);
  }

  private fileEntry(root: Root, key: string, object: ListedObject): FileEntry {
    const name = this.fileNameFromKey(key);
    return {
      name,
      path: this.objectPath(root, key),
      type: "file",
      size: object.Size ?? 0,
      modifiedAt: object.LastModified?.getTime() ?? 0,
      mimeType: this.mimeTypeForName(name),
      permissions: "rw-------",
    };
  }

  private copySource(root: Root, key: string, versionId?: string): string {
    const encodedKey = encodeURIComponent(key).replace(/%2F/g, "/");
    const suffix = versionId ? `?versionId=${encodeURIComponent(versionId)}` : "";
    return `/${root.r2Bucket}/${encodedKey}${suffix}`;
  }

  /** Collision rename: `report.pdf` → `report (1).pdf`, `report (2).pdf`, … */
  private copyNameForAttempt(name: string, attempt: number): string {
    if (attempt === 0) return name;
    const suffix = ` (${attempt})`;
    const extension = extname(name);
    if (!extension || extension === name) return `${name}${suffix}`;
    return `${name.slice(0, -extension.length)}${suffix}${extension}`;
  }

  private isNotFound(error: unknown): boolean {
    const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    return err.name === "NotFound" || err.$metadata?.httpStatusCode === 404;
  }

  private isPreconditionFailed(error: unknown): boolean {
    const err = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
    return (
      err.name === "PreconditionFailed"
      || err.Code === "PreconditionFailed"
      || err.Code === "ConditionalRequestConflict"
      || err.$metadata?.httpStatusCode === 412
      || err.$metadata?.httpStatusCode === 409
    );
  }

  private async signUrl(
    root: Root,
    client: S3Client,
    key: string,
    filename: string,
    disposition: "attachment" | "inline",
    expiresInSeconds: number,
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: root.r2Bucket!,
      Key: key,
      ResponseContentDisposition: contentDisposition(filename, disposition, true),
    });
    return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
  }

  private async bodyToString(body: unknown): Promise<string> {
    const sdkBody = body as { transformToString?: () => Promise<string> } | null | undefined;
    return sdkBody?.transformToString
      ? await sdkBody.transformToString()
      : await new Response(body as BodyInit).text();
  }

  async listDirectory(
    organizationId: string,
    dirPath: string,
    options: ListOptions,
    knownRoot?: Root,
  ): Promise<FileEntry[]> {
    const { root, key, client } = await this.getContext(organizationId, dirPath, knownRoot);
    const prefix = this.directoryPrefix(key);
    const entries: FileEntry[] = [];

    let continuationToken: string | undefined;
    do {
      const result = await client.send(new ListObjectsV2Command({
        Bucket: root.r2Bucket!,
        Prefix: prefix,
        Delimiter: "/",
        ContinuationToken: continuationToken,
      }));

      checkR2Listing(root, prefix, result);
      for (const commonPrefix of result.CommonPrefixes ?? []) {
        if (!commonPrefix.Prefix) continue;
        const name = this.fileNameFromKey(commonPrefix.Prefix);
        entries.push({
          name,
          path: this.objectPath(root, commonPrefix.Prefix.replace(/\/$/, "")),
          type: "directory",
          size: 0,
          modifiedAt: 0,
          mimeType: null,
          permissions: "rw-------",
        });
      }

      for (const object of result.Contents ?? []) {
        if (!object.Key || object.Key === prefix || object.Key.endsWith("/")) continue;
        entries.push(this.fileEntry(root, object.Key, object));
      }

      continuationToken = result.NextContinuationToken;
    } while (continuationToken);

    return sortFileEntries(entries, options);
  }

  /** One provider-native page for the explorer's default name ordering.
   * Other orderings need the complete set before they can be sorted, so they
   * use a bounded offset page after the existing exhaustive listing. */
  async listDirectoryPage(
    organizationId: string,
    dirPath: string,
    options: ListOptions,
    cursor: string | null,
    limit: number,
    knownRoot?: Root,
  ): Promise<DirectoryPage> {
    if (options.sort !== "name" || options.order !== "asc") {
      const entries = await this.listDirectory(organizationId, dirPath, options, knownRoot);
      const offset = this.decodeOffsetCursor(cursor);
      const pageEntries = entries.slice(offset, offset + limit);
      return {
        entries: pageEntries,
        nextCursor: offset + pageEntries.length < entries.length ? `offset:${offset + pageEntries.length}` : null,
      };
    }

    const { root, key, client } = await this.getContext(organizationId, dirPath, knownRoot);
    const prefix = this.directoryPrefix(key);
    const result = await client.send(new ListObjectsV2Command({
      Bucket: root.r2Bucket!,
      Prefix: prefix,
      Delimiter: "/",
      ContinuationToken: cursor ?? undefined,
      MaxKeys: limit,
    }));
    checkR2Listing(root, prefix, result);
    const keyedEntries: Array<{ key: string; entry: FileEntry }> = [];
    for (const commonPrefix of result.CommonPrefixes ?? []) {
      if (!commonPrefix.Prefix) continue;
      keyedEntries.push({
        key: commonPrefix.Prefix,
        entry: {
          name: this.fileNameFromKey(commonPrefix.Prefix),
          path: this.objectPath(root, commonPrefix.Prefix.replace(/\/$/, "")),
          type: "directory",
          size: 0,
          modifiedAt: 0,
          mimeType: null,
          permissions: "rw-------",
        },
      });
    }
    for (const object of result.Contents ?? []) {
      if (!object.Key || object.Key === prefix || object.Key.endsWith("/")) continue;
      keyedEntries.push({
        key: object.Key,
        entry: this.fileEntry(root, object.Key, object),
      });
    }
    // S3's cursor is ordered by key. Merge CommonPrefixes and Contents back
    // into its UTF-8 byte ordering instead of applying locale-dependent name
    // ordering independently to each incomplete page.
    keyedEntries.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
    return {
      entries: keyedEntries.map(({ entry }) => entry),
      nextCursor: result.NextContinuationToken ?? null,
    };
  }

  private decodeOffsetCursor(cursor: string | null): number {
    if (!cursor?.startsWith("offset:")) return 0;
    const offset = Number(cursor.slice("offset:".length));
    return Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
  }

  async getFileInfo(organizationId: string, filePath: string, knownRoot?: Root): Promise<FileEntry> {
    const context = await this.getContext(organizationId, filePath, knownRoot);
    return this.getFileInfoForContext(context, filePath);
  }

  private async getFileInfoForContext(
    context: R2Context,
    filePath: string,
  ): Promise<FileEntry> {
    return (await this.resolveFileInfoForContext(context, filePath)).entry;
  }

  private async resolveFileInfoForContext(
    context: R2Context,
    filePath: string,
  ): Promise<ResolvedFileInfo> {
    const { root, key, client } = context;
    if (!key) {
      return { entry: this.directoryEntry(root, key), storedMimeType: null };
    }

    try {
      const head = await client.send(new HeadObjectCommand({ Bucket: root.r2Bucket!, Key: key }));
      const name = this.fileNameFromKey(key);
      const storedMimeType = head.ContentType ?? null;
      return {
        entry: {
          name,
          path: this.objectPath(root, key),
          type: "file",
          size: head.ContentLength ?? 0,
          modifiedAt: head.LastModified?.getTime() ?? 0,
          mimeType: storedMimeType ?? this.mimeTypeForName(name),
          permissions: "rw-------",
        },
        storedMimeType,
      };
    } catch (error) {
      if (!this.isNotFound(error)) throw error;
    }

    if (await this.directoryExists(root, key, true)) {
      return { entry: this.directoryEntry(root, key), storedMimeType: null };
    }
    throw new NotFoundError(`Entry does not exist: ${filePath}`);
  }

  /**
   * Issues a short-lived presigned GET URL for the object. The browser hits
   * R2/S3 directly using this URL, bypassing the backend — saves the backend
   * the full file's bandwidth (relevant on metered hosts like Hetzner).
   *
   * `expiresInSeconds` defaults to 5 minutes — long enough to start a
   * resumable download, short enough that a leaked URL has limited value.
   * `ResponseContentDisposition` is signed into the URL so R2/S3 returns the
   * file with the original filename even though the URL itself is opaque.
   */
  async getDownloadUrl(
    organizationId: string,
    filePath: string,
    downloadFilename: string,
    expiresInSeconds = 300,
    knownRoot?: Root,
  ): Promise<string> {
    const { root, key, client } = await this.getContext(organizationId, filePath, knownRoot);
    if (!key) throw new Error("Cannot download a directory");
    return this.signUrl(root, client, key, downloadFilename, "attachment", expiresInSeconds);
  }

  /**
   * Same as `getDownloadUrl`, but signs against an explicitly-passed
   * root rather than re-resolving the path through `findRootForPath`.
   *
   * Use this when the caller has a stable root id (e.g. a share token
   * row that cached the root at creation time): re-resolving the path
   * against the current root list could pick a different root after
   * overlapping roots are added/removed, silently retargeting the
   * presigned URL at the wrong bucket or prefix. (`resolvePinnedKey` does
   * re-resolve, but only to refuse a reserved `.filestor/` path; the pinned
   * root still decides the bucket and key.)
   */
  async getDownloadUrlForRoot(
    root: Root,
    filePath: string,
    downloadFilename: string,
    expiresInSeconds = 300,
  ): Promise<string> {
    const { client, key } = await this.resolvePinnedKey(root, filePath);
    return this.signUrl(root, client, key, downloadFilename, "attachment", expiresInSeconds);
  }

  /** Like `getDownloadUrlForRoot` but with `inline` content-disposition so
   *  the browser renders the bytes in place (images, PDFs) rather than
   *  forcing a save dialog. Used by the publish-page asset route. Same
   *  root-pinning guarantee. */
  async getInlineUrlForRoot(
    root: Root,
    filePath: string,
    filename: string,
    expiresInSeconds = 300,
  ): Promise<string> {
    const { client, key } = await this.resolvePinnedKey(root, filePath);
    return this.signUrl(root, client, key, filename, "inline", expiresInSeconds);
  }

  /** Stream only from the bucket and prefix pinned when a page was published. */
  async openImageForRoot(root: Root, filePath: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const { client, key } = await this.resolvePinnedKey(root, filePath);
    const result = await client.send(new GetObjectCommand({ Bucket: root.r2Bucket!, Key: key }), { abortSignal: signal });
    if (!result.Body) throw new Error("Missing image body");
    return result.Body.transformToWebStream();
  }

  /** Returns the byte size of an object via HEAD, signed against an
   *  explicitly-passed root. Same pinning guarantee as
   *  `getDownloadUrlForRoot`: callers with a stable root id avoid the
   *  overlapping-roots re-resolution hazard. Returns `null` if the
   *  object doesn't exist (HEAD 404). */
  async headObjectSizeForRoot(root: Root, filePath: string): Promise<number | null> {
    const { client, key } = await this.resolvePinnedKey(root, filePath);
    try {
      const head = await client.send(new HeadObjectCommand({ Bucket: root.r2Bucket!, Key: key }));
      return head.ContentLength ?? null;
    } catch (err) {
      if (this.isNotFound(err)) return null;
      throw err;
    }
  }

  /** Read up to `maxBytes` of an object as UTF-8 text, signed against
   *  an explicitly-passed root. Same root-pinning guarantee as
   *  `getDownloadUrlForRoot` — used by the anonymous publish-page render
   *  route, where re-resolving the note path through the live root list
   *  could retarget to a different file under overlapping roots. Returns
   *  `null` if the object doesn't exist. */
  async readTextForRoot(root: Root, filePath: string, maxBytes: number): Promise<string | null> {
    const { client, key } = await this.resolvePinnedKey(root, filePath);
    try {
      const result = await client.send(new GetObjectCommand({
        Bucket: root.r2Bucket!,
        Key: key,
        Range: `bytes=0-${maxBytes - 1}`,
      }));
      return await this.bodyToString(result.Body);
    } catch (err) {
      if (this.isNotFound(err)) return null;
      throw err;
    }
  }

  /** Shared key-derivation for the *ForRoot methods. Mirrors what
   *  `getContext` computes, but takes an already-resolved root so the
   *  re-resolution hazard documented on `getDownloadUrlForRoot` is
   *  avoided.
   *
   *  Reused by the anonymous public-share download path
   *  (`createPublicShareRoutes` → `getDownloadUrlForRoot` /
   *  `headObjectSizeForRoot`), so the canonicalization gate that
   *  `resolveRootAndCanonicalPath` enforces upstream must ALSO apply
   *  here. Share rows persisted before the audit-2.7 fix could carry
   *  `file_path` strings with `%2e%2e` or other percent-encoded bytes
   *  that the S3 SDK would decode at transport time — letting the
   *  prefix-equality check on `root.path` see different bytes than
   *  the bucket eventually serves. (Audit follow-up to 2.7, surfaced
   *  in the PR #67 code review.) */
  // --- Board's own objects (S1d, docs/design/board-storage-sqlite-r2.md) ---
  // Conditional reads and writes of keys the board store generates under a
  // root's reserved `.filestor/boards/` directory, through the same pinned
  // egress as every tenant bucket. Never a request's path.

  async getBoardObject(root: Root, key: string, ifNoneMatch?: string): Promise<BoardObjectRead> {
    return this.readSnapshotObject(root, this.boardObjectKey(root, key), ifNoneMatch);
  }

  private contextObjectKey(root: Root, databaseId: string) {
    if (root.provider !== "r2" || !root.r2Bucket || !BOARD_ID_RE.test(databaseId)) throw new Error("Invalid Agent Context location");
    const key = `.filestor/agents/${databaseId}/context.sqlite.gz`;
    return { client: this.getClient(root), key: [this.rootPrefix(root), key].filter(Boolean).join("/") };
  }

  async getContextObject(root: Root, databaseId: string, etag?: string) {
    return this.readSnapshotObject(root, this.contextObjectKey(root, databaseId), etag);
  }

  async putContextObject(root: Root, databaseId: string, body: Uint8Array, condition: { ifMatch: string } | { ifNoneMatch: "*" }) {
    return this.writeSnapshotObject(root, this.contextObjectKey(root, databaseId), body, condition);
  }

  async deleteContextObject(root: Root, databaseId: string) {
    const target = this.contextObjectKey(root, databaseId);
    await target.client.send(new DeleteObjectCommand({ Bucket: root.r2Bucket!, Key: target.key }));
  }

  async getIssueDatabaseObject(root: Root, databaseId: string, ifNoneMatch?: string): Promise<BoardObjectRead> {
    return this.readSnapshotObject(root, this.issueObjectKey(root, databaseId), ifNoneMatch);
  }

  private async readSnapshotObject(root: Root, target: { client: S3Client; key: string }, ifNoneMatch?: string): Promise<BoardObjectRead> {
    try {
      const res = await target.client.send(new GetObjectCommand({ Bucket: root.r2Bucket!, Key: target.key, IfNoneMatch: ifNoneMatch }));
      if (typeof res.ContentLength === "number" && res.ContentLength > BOARD_OBJECT_MAX_BYTES) throw new Error("Board object is too large");
      if (!res.ETag) throw new Error("Board object has no ETag");
      // The bucket is the tenant's: count bytes as they arrive and abort past
      // the limit, rather than trusting a declared length or buffering first.
      const body = await readBounded(res.Body!.transformToWebStream(), BOARD_OBJECT_MAX_BYTES);
      return { status: "ok", body, etag: res.ETag };
    } catch (error) {
      const status = httpStatusOf(error);
      if (status === 304) return { status: "not-modified" };
      if (status === 404) return { status: "missing" };
      throw error;
    }
  }

  async putBoardObject(
    root: Root,
    key: string,
    body: Uint8Array,
    condition: { readonly ifMatch: string } | { readonly ifNoneMatch: "*" } | null,
    options: { contentType?: string; signal?: AbortSignal } = {},
  ): Promise<BoardObjectWrite> {
    return this.writeSnapshotObject(root, this.boardObjectKey(root, key), body, condition, options);
  }

  async putIssueDatabaseObject(
    root: Root, databaseId: string, body: Uint8Array, condition: { ifMatch: string } | { ifNoneMatch: "*" },
  ): Promise<BoardObjectWrite> {
    return this.writeSnapshotObject(root, this.issueObjectKey(root, databaseId), body, condition);
  }

  private async writeSnapshotObject(
    root: Root,
    target: { client: S3Client; key: string },
    body: Uint8Array,
    condition: { readonly ifMatch: string } | { readonly ifNoneMatch: "*" } | null,
    options: { contentType?: string; signal?: AbortSignal } = {},
  ): Promise<BoardObjectWrite> {
    if (body.byteLength > BOARD_OBJECT_MAX_BYTES) throw new Error("Board object is too large");
    try {
      const res = await target.client.send(new PutObjectCommand({
        Bucket: root.r2Bucket!,
        Key: target.key,
        Body: body,
        ContentType: options.contentType ?? "application/gzip",
        ...(condition === null ? {} : "ifMatch" in condition ? { IfMatch: condition.ifMatch } : { IfNoneMatch: "*" }),
      }), { abortSignal: options.signal });
      if (!res.ETag) throw new Error("Board object write returned no ETag");
      return { status: "ok", etag: res.ETag };
    } catch (error) {
      if (httpStatusOf(error) === 412) return { status: "precondition-failed" };
      throw error;
    }
  }

  /** A board object's bytes as a stream, or null when it does not exist. */
  async getBoardObjectStream(root: Root, key: string, signal?: AbortSignal): Promise<{ body: ReadableStream<Uint8Array>; byteSize: number | null } | null> {
    const target = this.boardObjectKey(root, key);
    try {
      const res = await target.client.send(new GetObjectCommand({ Bucket: root.r2Bucket!, Key: target.key }), { abortSignal: signal });
      return { body: res.Body!.transformToWebStream(), byteSize: typeof res.ContentLength === "number" ? res.ContentLength : null };
    } catch (error) {
      if (httpStatusOf(error) === 404) return null;
      throw error;
    }
  }

  /** Idempotent: deleting a missing board object succeeds. */
  async deleteBoardObject(root: Root, key: string, signal?: AbortSignal): Promise<void> {
    const target = this.boardObjectKey(root, key);
    await target.client.send(new DeleteObjectCommand({ Bucket: root.r2Bucket!, Key: target.key }), { abortSignal: signal });
  }

  /** One page of the asset IDs stored under a board's directory; with
   *  `assetId`, only that asset when it exists. */
  async listBoardAssets(root: Root, boardId: string, cursor: string | null, signal?: AbortSignal, assetId?: string): Promise<{ assetIds: string[]; nextCursor: string | null }> {
    if (!BOARD_ID_RE.test(boardId)) throw new Error("Not a board ID");
    if (assetId !== undefined && !BOARD_ID_RE.test(assetId)) throw new Error("Not an asset ID");
    if (root.provider !== "r2" && root.provider !== "s3") throw new Error("Board storage needs an r2 or s3 root");
    if (!root.r2Bucket) throw new Error("Object-storage root is missing bucket");
    const base = [this.rootPrefix(root), `.filestor/boards/${boardId}/assets/`].filter(Boolean).join("/");
    const res = await this.getClient(root).send(new ListObjectsV2Command({
      Bucket: root.r2Bucket, Prefix: assetId === undefined ? base : `${base}${assetId}`, ContinuationToken: cursor ?? undefined, MaxKeys: 1000,
    }), { abortSignal: signal });
    const assetIds = (res.Contents ?? []).map((o) => (o.Key ?? "").slice(base.length))
      .filter((id) => BOARD_ID_RE.test(id) && (assetId === undefined || id === assetId));
    return { assetIds, nextCursor: res.IsTruncated ? res.NextContinuationToken ?? null : null };
  }

  async deleteIssueDatabaseObject(root: Root, databaseId: string): Promise<void> {
    const target = this.issueObjectKey(root, databaseId);
    await target.client.send(new DeleteObjectCommand({ Bucket: root.r2Bucket!, Key: target.key }));
  }

  private issueObjectKey(root: Root, databaseId: string): { client: S3Client; key: string } {
    if (root.provider !== "r2" || !root.r2Bucket) throw new Error("Issue storage needs an R2 root");
    if (!BOARD_ID_RE.test(databaseId)) throw new Error("Invalid issue database ID");
    const key = `.filestor/issues/${databaseId}/issues.sqlite.gz`;
    return { client: this.getClient(root), key: [this.rootPrefix(root), key].filter(Boolean).join("/") };
  }

  private boardObjectKey(root: Root, key: string): { client: S3Client; key: string } {
    if (root.provider !== "r2" && root.provider !== "s3") throw new Error("Board storage needs an r2 or s3 root");
    if (!root.r2Bucket) throw new Error("Object-storage root is missing bucket");
    if (!BOARD_OBJECT_KEY_RE.test(key)) throw new Error("Not a board object key");
    const prefix = this.rootPrefix(root);
    return { client: this.getClient(root), key: [prefix, key].filter(Boolean).join("/") };
  }

  /** `resolveKeyForRoot` for a path whose root was pinned earlier (a share
   *  or published page): it also re-resolves the path against the
   *  organization's current roots, which returns no root for a reserved
   *  `.filestor/` path, including a nested root added after the link was
   *  made. The pinned root still decides the bucket and key. */
  private async resolvePinnedKey(root: Root, filePath: string): Promise<{ client: S3Client; key: string }> {
    const resolved = this.resolveKeyForRoot(root, filePath);
    if (!(await this.rootService.findRootForPath(root.organizationId, filePath))) throw new Error("Path is reserved");
    return resolved;
  }

  private resolveKeyForRoot(root: Root, filePath: string): { client: S3Client; key: string } {
    if (root.provider !== "r2" && root.provider !== "s3") {
      throw new Error("Object storage is only available for r2/s3 roots");
    }
    if (!root.r2Bucket) throw new Error("Object-storage root is missing bucket");
    if (!isCanonicalObjectStoragePath(filePath)) {
      throw new Error("Path is not canonical");
    }
    // The path must still belong to this root — guard against a caller
    // accidentally pairing a foreign path with this root (which would
    // produce a key that doesn't exist in the bucket).
    const relativePath = relativeToRoot(root.path, filePath);
    if (relativePath === null) throw new Error("Path is outside the supplied root");
    // Shares, published pages and their images reach storage through here
    // with a stored path; the reserved directory is never one of them.
    if (isReservedRelativePath(relativePath)) throw new Error("Path is reserved");
    const prefix = this.rootPrefix(root);
    const key = [prefix, relativePath].filter(Boolean).join("/");
    if (!key) throw new Error("Cannot operate on a directory");
    return { client: this.getClient(root), key };
  }

  /**
   * Stream of all object keys under the root's prefix, with size + mtime,
   * for full-text indexing. Strips the Delimiter so we descend recursively;
   * pagination follows ContinuationToken until exhausted.
   */
  async *walkObjects(
    organizationId: string,
    rootId: string,
    opts: { includeDirectories?: boolean } = {},
  ): AsyncGenerator<{ path: string; name: string; size: number; modifiedAt: number; mimeType: string | null; type: "file" | "directory" }> {
    const root = await this.rootService.findById(rootId);
    if (!root || root.organizationId !== organizationId) return;
    if (root.provider !== "r2" && root.provider !== "s3") return;
    if (!root.r2Bucket) return;

    const client = this.getClient(root);
    const prefix = this.rootPrefix(root);
    const yieldedDirectories = new Set<string>();
    const directoryKeysFor = (key: string): string[] => {
      const trimmed = key.replace(/\/+$/, "");
      const relativeKey = prefix && trimmed === prefix
        ? ""
        : prefix && trimmed.startsWith(`${prefix}/`)
          ? trimmed.slice(prefix.length + 1)
          : trimmed;
      const parts = relativeKey.split("/").filter(Boolean);
      if (parts.length === 0) return [];
      const directoryParts = key.endsWith("/") ? parts : parts.slice(0, -1);
      const keys: string[] = [];
      let rel = "";
      for (const part of directoryParts) {
        rel = rel ? `${rel}/${part}` : part;
        keys.push([prefix, rel].filter(Boolean).join("/"));
      }
      return keys;
    };
    let continuationToken: string | undefined;
    do {
      const result = await client.send(new ListObjectsV2Command({
        Bucket: root.r2Bucket,
        Prefix: prefix ? `${prefix}/` : undefined,
        ContinuationToken: continuationToken,
      }));
      for (const obj of result.Contents ?? []) {
        if (!obj.Key) continue;
        if (opts.includeDirectories) {
          // R2/S3 "folders" are usually just prefixes in object keys. Buckets
          // imported from another tool often have `folder/file.md` without a
          // zero-byte `folder/` marker, so synthesize every parent prefix as a
          // directory when a caller asks for directories.
          for (const dirKey of directoryKeysFor(obj.Key)) {
            if (yieldedDirectories.has(dirKey)) continue;
            yieldedDirectories.add(dirKey);
            yield {
              path: this.objectPath(root, dirKey),
              name: this.fileNameFromKey(dirKey),
              size: 0,
              modifiedAt: obj.LastModified?.getTime() ?? 0,
              mimeType: null,
              type: "directory",
            };
          }
        }
        // Object storage has no real directories. A trailing slash object is a
        // zero-byte folder marker; directoryKeysFor() already surfaced it, and
        // the default stream keeps markers hidden for the search indexer.
        if (obj.Key.endsWith("/")) {
          continue;
        }
        const name = this.fileNameFromKey(obj.Key);
        yield {
          path: this.objectPath(root, obj.Key),
          name,
          size: obj.Size ?? 0,
          modifiedAt: obj.LastModified?.getTime() ?? 0,
          mimeType: this.mimeTypeForName(name),
          type: "file",
        };
      }
      continuationToken = result.NextContinuationToken;
    } while (continuationToken);
  }

  /**
   * Reads the first `maxBytes` of the object as a UTF-8 string. Used by the
   * search indexer to extract text content without pulling huge objects.
   * Returns null if the object is missing or unreadable.
   */
  async readSnippet(organizationId: string, filePath: string, maxBytes: number): Promise<string | null> {
    try {
      const { root, key, client } = await this.getContext(organizationId, filePath);
      if (!key) return null;
      const result = await client.send(new GetObjectCommand({
        Bucket: root.r2Bucket!,
        Key: key,
        Range: `bytes=0-${maxBytes - 1}`,
      }));
      return await this.bodyToString(result.Body);
    } catch {
      return null;
    }
  }

  async readFile(organizationId: string, filePath: string, knownRoot?: Root): Promise<ReadableStream> {
    const { root, key, client } = await this.getContext(organizationId, filePath, knownRoot);
    if (!key) throw new Error("Cannot read a directory");
    const result = await client.send(new GetObjectCommand({ Bucket: root.r2Bucket!, Key: key }));
    const body = result.Body as unknown as {
      transformToWebStream?: () => ReadableStream;
    };
    if (body?.transformToWebStream) return body.transformToWebStream();
    return new Response(result.Body as BodyInit).body ?? new ReadableStream();
  }

  async getPreview(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<{ type: "text" | "image" | "metadata"; content: string | null }> {
    const context = await this.getContext(organizationId, filePath, knownRoot);
    const info = await this.getFileInfoForContext(context, filePath);
    if (info.type === "directory") return { type: "metadata", content: null };
    if (info.mimeType?.startsWith("image/")) return { type: "image", content: null };
    if (!info.mimeType?.startsWith("text/") && !this.isTextMime(info.mimeType)) {
      return { type: "metadata", content: null };
    }

    const { root, key, client } = context;
    const result = await client.send(new GetObjectCommand({
      Bucket: root.r2Bucket!,
      Key: key,
      Range: "bytes=0-10239",
    }));
    const content = await this.bodyToString(result.Body);
    return { type: "text", content };
  }

  async createEntry(
    organizationId: string,
    parentPath: string,
    name: string,
    type: "file" | "directory",
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    this.assertSafeName(name);
    const context = await this.getContext(organizationId, parentPath, knownRoot);
    const { root, key, client } = context;
    const childKey = [this.directoryPrefix(key).replace(/\/$/, ""), name].filter(Boolean).join("/");
    const objectKey = type === "directory" ? this.directoryPrefix(childKey) : childKey;
    assertEntryKeyLength(objectKey);
    // A conditional PUT cannot see the other entry type. A reusable
    // directory (e.g. a Notes parent) must still refuse a regular file.
    if (type === "directory" && await this.fileExists(root, childKey)) throw relocationConflict();
    const reuse = type === "directory" && root.provider === "r2" && !options?.exclusive;
    if ((reuse || options?.exclusive) && await this.directoryExists(root, childKey, reuse)) {
      if (reuse) return this.directoryEntry(root, childKey);
      throw relocationConflict();
    }
    try {
      await client.send(new PutObjectCommand({
        Bucket: root.r2Bucket!,
        Key: objectKey,
        Body: "",
        ContentType: type === "directory" ? undefined : this.mimeTypeForName(name) ?? undefined,
        ...(reuse || options?.exclusive ? { IfNoneMatch: "*" } : {}),
      }));
    } catch (error) {
      if (reuse && this.isPreconditionFailed(error)) {
        // A competing marker may have a different spelling, even if its
        // conditional write conflicts with ours. Never retry unconditionally.
        if (await this.directoryExists(root, childKey, true)) return this.directoryEntry(root, childKey);
        throw new R2FolderSpellingError();
      }
      if (options?.exclusive && this.isPreconditionFailed(error)) {
        if (type === "directory") throw relocationConflict();
        const err = new Error(`File already exists: ${name}`);
        err.name = "ObjectAlreadyExistsError";
        throw err;
      }
      throw error;
    }
    if (type === "directory") {
      return { ...this.directoryEntry(root, childKey), modifiedAt: Date.now() };
    }
    const childPath = this.objectPath(root, childKey);
    return this.getFileInfoForContext({ root, key: childKey, client }, childPath);
  }

  async rename(
    organizationId: string,
    filePath: string,
    newName: string,
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    this.assertSafeName(newName);
    const context = await this.getContext(organizationId, filePath, knownRoot);
    const { root, key } = context;
    const dir = posix.dirname(key);
    const newKey = [dir === "." ? "" : dir, newName].filter(Boolean).join("/");
    const { entry: sourceInfo, storedMimeType } = await this.resolveFileInfoForContext(context, filePath);
    // Renaming to the current name is a no-op. Copying the key onto itself
    // and then deleting the source would delete the entry (FIX-1).
    if (this.directoryPrefix(newKey) === this.directoryPrefix(key)) return sourceInfo;
    if (sourceInfo.type === "directory") {
      await this.checkRenamedFolderKeys(root, key, newKey);
    } else {
      assertEntryKeyLength(newKey);
    }
    await this.relocateKey(root, key, newKey, sourceInfo, options?.exclusive);
    return this.relocatedEntry(root, newKey, sourceInfo, storedMimeType);
  }

  async deleteEntry(organizationId: string, filePath: string, knownRoot?: Root): Promise<void> {
    const { root, key } = await this.getContext(organizationId, filePath, knownRoot);
    await this.deleteKey(root, key);
  }

  async move(
    organizationId: string,
    sourcePath: string,
    targetDir: string,
    sourceRoot?: Root,
    targetRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    const source = await this.getContext(organizationId, sourcePath, sourceRoot);
    const target = await this.getContext(organizationId, targetDir, targetRoot);
    if (source.root.id !== target.root.id) {
      throw new Error("R2 move only supports paths within the same root");
    }
    const name = this.fileNameFromKey(source.key);
    const targetKey = [this.directoryPrefix(target.key).replace(/\/$/, ""), name].filter(Boolean).join("/");
    if (targetKey === source.key) {
      const logicalSourcePath = this.objectPath(source.root, source.key);
      return this.getFileInfoForContext(source, logicalSourcePath);
    }
    const logicalSourcePath = this.objectPath(source.root, source.key);
    const sourceInfo = await this.getFileInfoForContext(source, logicalSourcePath);
    if (sourceInfo.type === "directory" && this.isInsideSource(source.root, source.key, target.key)) {
      throw new IntoItselfError("move");
    }
    await this.relocateKey(source.root, source.key, targetKey, sourceInfo, options?.exclusive);
    return this.relocatedEntry(source.root, targetKey, sourceInfo);
  }

  async copy(organizationId: string, sourcePath: string, targetDir: string, sourceRoot?: Root, targetRoot?: Root): Promise<FileEntry> {
    const source = await this.getContext(organizationId, sourcePath, sourceRoot);
    const target = await this.getContext(organizationId, targetDir, targetRoot);
    if (source.root.id !== target.root.id) {
      throw new Error("R2 copy only supports paths within the same root");
    }
    const name = this.fileNameFromKey(source.key);
    const targetDirKey = this.directoryPrefix(target.key).replace(/\/$/, "");
    const sourceInfo = await this.getFileInfoForContext(source, sourcePath);

    // File copies: reserve the destination atomically with IfNoneMatch so two
    // concurrent same-basename copies cannot both land on the same key.
    // A folder has no atomic reservation. Choose a free prefix, then
    // condition each copy so a race cannot replace a competing key.
    if (sourceInfo.type === "directory") {
      // A copy inside the source folder would be listed (and copied) again
      // while the copy runs (FIX-10). FilesService refuses it first; this is
      // the adapter's defense in depth.
      if (this.isInsideSource(source.root, source.key, targetDirKey)) {
        throw new IntoItselfError("copy");
      }
      const targetKey = await this.uniqueCopyTargetKey(source.root, targetDirKey, name);
      await this.copyDirectory(source.root, source.key, targetKey, true);
      return this.relocatedEntry(source.root, targetKey, sourceInfo);
    }

    return this.copyFileAtomic(source.root, source.key, targetDirKey, name, sourceInfo);
  }

  async saveUpload(
    organizationId: string,
    targetDir: string,
    fileName: string,
    content: Uint8Array,
    knownRoot?: Root,
    options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    this.assertSafeName(fileName);
    const context = await this.getContext(organizationId, targetDir, knownRoot);
    const { root, key, client } = context;
    const objectKey = [this.directoryPrefix(key).replace(/\/$/, ""), fileName].filter(Boolean).join("/");
    if (options?.exclusive && await this.directoryExists(root, objectKey)) throw relocationConflict();
    try {
      await client.send(new PutObjectCommand({
        Bucket: root.r2Bucket!,
        Key: objectKey,
        Body: content,
        ContentType: this.mimeTypeForName(fileName) ?? undefined,
        // Conditional create so attach's list→upload fallback can't clobber
        // a concurrent writer's object of the same name.
        ...(options?.exclusive ? { IfNoneMatch: "*" } : {}),
      }));
    } catch (error) {
      // Classify only an explicit refusal of the PUT. A later failed
      // metadata read cannot tell us whether storage accepted the bytes.
      const provider = error as { name?: string; Code?: string } | null;
      const code = provider?.Code ?? provider?.name;
      if (httpStatusOf(error) === 507 || code === "InsufficientStorage" || code === "StorageQuotaExceeded" || code === "QuotaExceeded") {
        throw new DomainError("Storage reported a capacity or quota limit. Check available space before retrying.", 507);
      }
      if (options?.exclusive && this.isPreconditionFailed(error)) {
        const err = new Error(`File already exists: ${fileName}`);
        err.name = "ObjectAlreadyExistsError";
        throw err;
      }
      throw error;
    }
    const uploadedPath = this.objectPath(root, objectKey);
    return this.getFileInfoForContext({ root, key: objectKey, client }, uploadedPath);
  }

  async overwriteFile(
    organizationId: string,
    filePath: string,
    content: Uint8Array,
    knownRoot?: Root,
  ): Promise<FileEntry> {
    const context = await this.getContext(organizationId, filePath, knownRoot);
    const { root, key, client } = context;
    const fileName = this.fileNameFromKey(key);
    await client.send(new PutObjectCommand({
      Bucket: root.r2Bucket!,
      Key: key,
      Body: content,
      ContentType: this.mimeTypeForName(fileName) ?? undefined,
    }));
    return this.getFileInfoForContext(context, this.objectPath(root, key));
  }

  private directoryEntry(root: Root, key: string): FileEntry {
    const name = key ? this.fileNameFromKey(key) : root.name;
    return {
      name,
      path: this.objectPath(root, key),
      type: "directory",
      size: 0,
      modifiedAt: 0,
      mimeType: null,
      permissions: "rw-------",
    };
  }

  private relocatedEntry(
    root: Root,
    key: string,
    source: FileEntry,
    storedMimeType?: string | null,
  ): FileEntry {
    const name = this.fileNameFromKey(key);
    return {
      ...source,
      name,
      path: this.objectPath(root, key),
      modifiedAt: source.type === "directory" ? 0 : Date.now(),
      // A missing Content-Type is inferred from the object name. Renaming to a
      // different extension must therefore re-infer it from the destination;
      // an explicit provider header remains authoritative across the copy.
      mimeType: source.type === "file" && storedMimeType !== undefined
        ? storedMimeType ?? this.mimeTypeForName(name)
        : source.mimeType,
    };
  }

  private async relocateKey(root: Root, sourceKey: string, targetKey: string, info: FileEntry, exclusive = false): Promise<void> {
    // Replacement mode must also refuse a copy onto the source itself.
    // The cleanup below would delete the only copy.
    if (this.transferComparisonKey(root, sourceKey) === this.transferComparisonKey(root, targetKey)) {
      throw relocationConflict(" Choose a visibly different name.");
    }
    if (exclusive && await this.entryExists(root, targetKey)) throw relocationConflict();
    if (info.type === "directory") {
      const copied: CopiedPage[] = [];
      await this.copyDirectory(root, sourceKey, targetKey, exclusive, copied);
      return this.removeCopiedDirectory(root, sourceKey, copied);
    }
    if (exclusive) await this.copyRelocationObject(root, sourceKey, targetKey, false);
    else await this.copyReplacing(root, sourceKey, targetKey);
    await this.getClient(root).send(new DeleteObjectCommand({ Bucket: root.r2Bucket!, Key: sourceKey }));
  }

  private async copyReplacing(root: Root, sourceKey: string, targetKey: string): Promise<void> {
    await this.getClient(root).send(new CopyObjectCommand({
      Bucket: root.r2Bucket!,
      CopySource: this.copySource(root, sourceKey),
      Key: targetKey,
    }));
  }

  // Rename and Move have a fixed destination. Never fall back to an
  // unconditional copy or try a suffix. The caller deletes the source only
  // after the whole copy succeeds, including any remaining pages.
  private async copyRelocationObject(root: Root, sourceKey: string, targetKey: string, inFolder: boolean): Promise<void> {
    try {
      await this.sendExclusiveCopyObject(this.getClient(root), root, sourceKey, targetKey);
    } catch (error) {
      const guidance = inFolder ? " Check both folders for partially copied items." : "";
      if (error instanceof Error && error.name === "ObjectAlreadyExistsError") throw relocationConflict(guidance);
      if (this.isConditionalCopyUnsupported(error)) {
        throw new StorageOperationNotSupportedError("This storage provider does not support exclusive copies." + guidance);
      }
      throw error;
    }
  }

  /**
   * Copy a single object into `targetDirKey` with collision-safe names.
   * Reserves the destination atomically:
   * - AWS S3: `IfNoneMatch: "*"` on CopyObject
   * - Cloudflare R2: `cf-copy-destination-if-none-match: *` (R2 ignores
   *   standard destination IfNoneMatch on CopyObject and would otherwise
   *   overwrite silently)
   */
  private async copyFileAtomic(
    root: Root,
    sourceKey: string,
    targetDirKey: string,
    sourceName: string,
    sourceInfo: FileEntry,
  ): Promise<FileEntry> {
    const client = this.getClient(root);
    let conditionalSupported = true;

    for (let attempt = 0; attempt < 1000; attempt++) {
      const targetName = this.copyNameForAttempt(sourceName, attempt);
      const targetKey = [targetDirKey, targetName].filter(Boolean).join("/");

      if (!conditionalSupported) {
        if (await this.entryExists(root, targetKey)) continue;
        await this.copyReplacing(root, sourceKey, targetKey);
        return this.relocatedEntry(root, targetKey, sourceInfo);
      }

      // Conditional writes protect the exact object key, but a folder occupies
      // its key prefix instead. Avoid existing folder collisions; this probe
      // cannot reserve the prefix against concurrent folder or external writes.
      if (await this.directoryExists(root, targetKey)) continue;

      try {
        await this.sendExclusiveCopyObject(client, root, sourceKey, targetKey);
        return this.relocatedEntry(root, targetKey, sourceInfo);
      } catch (error) {
        if (error instanceof Error && error.name === "ObjectAlreadyExistsError") continue;
        if (this.isConditionalCopyUnsupported(error)) {
          // Provider rejects exclusive CopyObject — fall back to the legacy
          // probe+copy loop for remaining attempts.
          conditionalSupported = false;
          attempt -= 1;
          continue;
        }
        throw error;
      }
    }
    throw new Error(`Unable to create a unique copy name for ${sourceName}`);
  }

  /**
   * Conditional CopyObject that fails with ObjectAlreadyExistsError when the
   * destination key already exists. R2 requires the Cloudflare extension
   * header; S3 uses standard IfNoneMatch.
   */
  private async sendExclusiveCopyObject(
    client: S3Client,
    root: Root,
    sourceKey: string,
    targetKey: string,
  ): Promise<void> {
    const useR2DestCondition = root.provider === "r2";
    const command = new CopyObjectCommand({
      Bucket: root.r2Bucket!,
      CopySource: this.copySource(root, sourceKey),
      Key: targetKey,
      // S3 honors destination IfNoneMatch. R2 historically ignores it on
      // CopyObject (use cf-copy-destination-if-none-match instead) — still set
      // it so S3-compatible endpoints that accept both keep working.
      ...(useR2DestCondition ? {} : { IfNoneMatch: "*" }),
    });
    if (useR2DestCondition) {
      // Stash for unit tests that mock client.send (bypasses middleware).
      (command as CopyObjectCommand & { __filestorR2CopyDestIfNoneMatch?: string })
        .__filestorR2CopyDestIfNoneMatch = "*";
      command.middlewareStack.add(
        (next) => async (args) => {
          const request = args.request as { headers?: Record<string, string> };
          if (request.headers) {
            request.headers["cf-copy-destination-if-none-match"] = "*";
          }
          return next(args);
        },
        { step: "build", name: "filestorR2CopyDestIfNoneMatch", priority: "high" },
      );
    }
    try {
      await client.send(command);
    } catch (error) {
      if (this.isPreconditionFailed(error)) {
        const err = new Error(`Object already exists: ${targetKey}`);
        err.name = "ObjectAlreadyExistsError";
        throw err;
      }
      throw error;
    }
  }

  private isConditionalCopyUnsupported(error: unknown): boolean {
    const err = error as { name?: string; Code?: string; message?: string; $metadata?: { httpStatusCode?: number } };
    const blob = `${err.Code ?? ""} ${err.name ?? ""} ${err.message ?? ""}`;
    if (err.$metadata?.httpStatusCode === 501 || /NotImplemented/i.test(blob)) return true;
    // Providers that do not accept exclusive CopyObject typically say so
    // in the error text (or use InvalidArgument/InvalidRequest with that hint).
    return /IfNoneMatch|If-None-Match|cf-copy-destination-if-none-match|conditional (header|request|write|copy)/i.test(blob);
  }

  private async uniqueCopyTargetKey(root: Root, targetDirKey: string, sourceName: string): Promise<string> {
    for (let attempt = 0; attempt < 1000; attempt++) {
      const targetName = this.copyNameForAttempt(sourceName, attempt);
      const targetKey = [targetDirKey, targetName].filter(Boolean).join("/");
      if (!(await this.entryExists(root, targetKey))) return targetKey;
    }
    throw new Error(`Unable to create a unique copy name for ${sourceName}`);
  }

  private async entryExists(root: Root, key: string): Promise<boolean> {
    if (!key) return true;
    return await this.fileExists(root, key) || this.directoryExists(root, key);
  }

  private async fileExists(root: Root, key: string): Promise<boolean> {
    const client = this.getClient(root);
    try {
      await client.send(new HeadObjectCommand({ Bucket: root.r2Bucket!, Key: key }));
      return true;
    } catch (error) {
      if (!this.isNotFound(error)) throw error;
    }

    return false;
  }

  private async directoryExists(root: Root, key: string, requireExact = false): Promise<boolean> {
    const prefix = this.directoryPrefix(key);
    for await (const page of this.folderPages(root, prefix, 1)) {
      // Any match blocks exclusive creation. For reuse and Info the
      // one-key probe must establish the exact spelling of the prefix.
      if (requireExact && root.provider === "r2" && !page.objects[0]?.Key?.startsWith(prefix)) {
        throw new R2FolderSpellingError();
      }
      if (page.keyCount > 0 || page.objects.length > 0) return true;
    }
    return false;
  }

  /** Check the entire current tree before copying even the first marker.
   *  A same-size or shorter prefix cannot push a child over the limit. */
  private async checkRenamedFolderKeys(root: Root, source: string, target: string): Promise<void> {
    const prefix = this.directoryPrefix(source);
    const destination = this.directoryPrefix(target);
    assertEntryKeyLength(destination);
    if (Buffer.byteLength(destination) <= Buffer.byteLength(prefix)) return;
    for await (const { objects } of this.folderPages(root, prefix)) {
      for (const object of objects) {
        if (object.Key) assertEntryKeyLength(destination + object.Key.slice(prefix.length));
      }
    }
  }

  // MaxKeys is an upper bound. A provider can return a short or even empty
  // page with a fresh cursor. A cursor is valid only until the next delete.
  private async *folderPages(root: Root, prefix: string, remaining?: number, invalid = sourceChanged) {
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.getClient(root).send(new ListObjectsV2Command({
        Bucket: root.r2Bucket!, Prefix: prefix, ContinuationToken: cursor, MaxKeys: remaining,
      }));
      cursor = page.NextContinuationToken;
      if ((page.IsTruncated && !cursor) || (cursor && seen.has(cursor))) throw invalid();
      if (cursor) seen.add(cursor);
      const objects = page.Contents ?? [];
      if (remaining !== undefined) {
        if (objects.length > remaining) throw invalid();
        remaining -= objects.length;
      }
      const keyCount = page.KeyCount ?? objects.length;
      if (keyCount || objects.length) yield { objects, keyCount, more: !!cursor };
    } while (cursor && remaining !== 0);
  }

  private async copyDirectory(
    root: Root, sourceKey: string, targetKey: string, exclusive: boolean, copied?: CopiedPage[],
  ): Promise<void> {
    const sourcePrefix = this.directoryPrefix(sourceKey);
    const targetPrefix = this.directoryPrefix(targetKey);
    let found = false;
    for await (const { objects } of this.folderPages(root, sourcePrefix)) {
      if (!objects.length) throw sourceChanged();
      found = true;
      for (const object of objects) {
        if (!object.Key?.startsWith(sourcePrefix)) throw sourceChanged();
        // An opaque suffix can include repeated slashes and folder markers.
        const destination = targetPrefix + object.Key.slice(sourcePrefix.length);
        if (exclusive) await this.copyRelocationObject(root, object.Key, destination, true);
        else await this.copyReplacing(root, object.Key, destination);
      }
      if (copied) copied.push({ count: objects.length, digest: pageDigest(objects) });
    }
    if (!found) throw sourceChanged();
  }

  private async removeCopiedDirectory(root: Root, key: string, copied: CopiedPage[]): Promise<void> {
    const prefix = this.directoryPrefix(key);
    // Each successful deletion advances the start of the prefix. A continuation
    // token from before deletion could skip children on an offset-based store.
    for (const [index, receipt] of copied.entries()) {
      const objects: FolderObject[] = [];
      let truncated = false;
      for await (const page of this.folderPages(root, prefix, receipt.count)) {
        objects.push(...page.objects);
        truncated = page.more;
      }
      if (objects.length !== receipt.count || pageDigest(objects) !== receipt.digest ||
          (index === copied.length - 1 && truncated)) {
        throw sourceChanged();
      }
      await this.deleteBatch(root, objects, true);
    }
    if (await this.directoryExists(root, key)) throw sourceChanged();
  }

  private async deleteBatch(root: Root, objects: FolderObject[], relocating: boolean): Promise<void> {
    const client = this.getClient(root);
    for (let start = 0; start < objects.length; start += 1000) {
      const batch = objects.slice(start, start + 1000).map(({ Key, ETag }) => ({
        Key,
        ...(relocating && root.provider === "s3" && ETag ? { ETag } : {}),
      }));
      const result = await client.send(new DeleteObjectsCommand({
        Bucket: root.r2Bucket!, Delete: { Objects: batch },
      }));
      // HTTP success can still contain a failure per key. The caller must
      // recheck held links even when some of this batch did disappear.
      if (result.Errors?.length) throw new IncompleteFolderDeletionError(relocating);
    }
  }

  private async deleteKey(root: Root, key: string): Promise<void> {
    const client = this.getClient(root);
    const info = await this.getFileInfoForContext({ root, key, client }, this.objectPath(root, key));
    if (info.type !== "directory") {
      await client.send(new DeleteObjectCommand({ Bucket: root.r2Bucket!, Key: key }));
      return;
    }

    const prefix = this.directoryPrefix(key);
    // Ordinary Delete also restarts at the prefix. Require forward progress
    // if a provider reports another page after the last batch.
    let last: Buffer | undefined;
    const incomplete = () => new IncompleteFolderDeletionError(false);
    while (true) {
      const pages = this.folderPages(root, prefix, undefined, incomplete);
      const page = await pages.next();
      if (page.done) return;
      const { objects, more } = page.value;
      if (!objects.length) throw incomplete();
      for (const { Key } of objects) {
        if (!Key?.startsWith(prefix) || (last && Buffer.compare(Buffer.from(Key), last) <= 0)) {
          throw new IncompleteFolderDeletionError(false);
        }
      }
      await this.deleteBatch(root, objects, false);
      if (!more) return;
      const end = objects.at(-1)?.Key;
      if (!end) throw new IncompleteFolderDeletionError(false);
      last = Buffer.from(end);
    }
  }

  private isTextMime(mime: string | null): boolean {
    if (!mime) return false;
    return ["application/json", "application/javascript", "application/xml", "application/yaml"].includes(mime);
  }

  // --- Versioning ------------------------------------------------------
  //
  // S3 supports native object versioning. Once enabled at the
  // bucket level, every PUT creates a new version with its own VersionId
  // and a DELETE becomes a delete marker (not a real removal). Restore =
  // copy an old VersionId to the current key; undelete = remove the
  // delete marker. Bucket-level lifecycle rules can expire non-current
  // versions to cap storage cost — that's an operator concern, configured
  // outside this app for now.

  /** Read the bucket's current versioning status. S3 returns `undefined`
   *  for buckets that have never had versioning enabled. */
  async getVersioningStatus(root: Root): Promise<"Enabled" | "Suspended" | "Disabled"> {
    if (root.provider !== "r2" && root.provider !== "s3") {
      throw new Error("Versioning is only available for r2/s3 roots");
    }
    if (!root.r2Bucket) throw new Error("Object-storage root is missing bucket");
    const client = this.getClient(root);
    let result;
    try {
      result = await client.send(new GetBucketVersioningCommand({ Bucket: root.r2Bucket }));
    } catch (err) {
      if (isNotImplementedError(err)) {
        throw new VersioningNotSupportedError(root.provider);
      }
      throw err;
    }
    // S3's response uses "Enabled" or "Suspended"; absence means never-enabled.
    if (result.Status === "Enabled") return "Enabled";
    if (result.Status === "Suspended") return "Suspended";
    return "Disabled";
  }

  /** Try to enable versioning on a new S3 root. Compatible endpoints
   *  may lack PutBucketVersioning. Warn on other failures without
   *  failing root creation. */
  async setVersioningBestEffort(root: Root): Promise<void> {
    try {
      await this.setVersioning(root, true);
    } catch (err) {
      if (!(err instanceof VersioningNotSupportedError)) {
        console.warn("Could not enable versioning at root creation", {
          rootId: root.id,
          err: (err as Error).message,
        });
      }
    }
  }

  /** Toggle versioning. `enable=false` maps to "Suspended" rather than
   *  truly off — S3 has no way to forget existing versions, only to stop
   *  creating new ones. Existing version history stays intact until a
   *  lifecycle rule expires it.  */
  async setVersioning(root: Root, enable: boolean): Promise<void> {
    if (root.provider !== "r2" && root.provider !== "s3") {
      throw new Error("Versioning is only available for r2/s3 roots");
    }
    if (!root.r2Bucket) throw new Error("Object-storage root is missing bucket");
    const client = this.getClient(root);
    try {
      await client.send(new PutBucketVersioningCommand({
        Bucket: root.r2Bucket,
        VersioningConfiguration: { Status: enable ? "Enabled" : "Suspended" },
      }));
    } catch (err) {
      if (isNotImplementedError(err)) {
        throw new VersioningNotSupportedError(root.provider);
      }
      throw err;
    }
  }

  /** List every version of `filePath` (newest first), including delete
   *  markers. Returns an empty array if the key has no history (e.g.
   *  versioning was never enabled). Caller decides UI state from
   *  `isCurrent` + `isDeleteMarker`. */
  async listVersions(organizationId: string, filePath: string, knownRoot?: Root): Promise<FileVersion[]> {
    const { root, key, client } = await this.getContext(organizationId, filePath, knownRoot);
    if (!key) return [];
    // Filter to exactly this key — `Prefix` would match siblings whose key
    // starts with the same string. There's no exact-key filter, so we
    // scan and post-filter; in practice the response is small enough
    // (S3 versions list paginates at 1000).
    const versions: FileVersion[] = [];
    let keyMarker: string | undefined;
    let versionIdMarker: string | undefined;
    do {
      let result;
      try {
        result = await client.send(new ListObjectVersionsCommand({
          Bucket: root.r2Bucket!,
          Prefix: key,
          KeyMarker: keyMarker,
          VersionIdMarker: versionIdMarker,
        }));
      } catch (err) {
        // R2 returns 501 on ListObjectVersions too (it doesn't implement
        // bucket versioning at all). Translate so the route layer can
        // return `{ supported: false }` instead of a 500.
        if (isNotImplementedError(err)) {
          throw new VersioningNotSupportedError(root.provider as "r2" | "s3");
        }
        throw err;
      }
      for (const v of result.Versions ?? []) {
        if (v.Key !== key || !v.VersionId) continue;
        versions.push({
          versionId: v.VersionId,
          lastModified: v.LastModified?.getTime() ?? 0,
          size: v.Size ?? 0,
          isCurrent: v.IsLatest === true,
          isDeleteMarker: false,
          etag: v.ETag ?? null,
        });
      }
      for (const m of result.DeleteMarkers ?? []) {
        if (m.Key !== key || !m.VersionId) continue;
        versions.push({
          versionId: m.VersionId,
          lastModified: m.LastModified?.getTime() ?? 0,
          size: 0,
          isCurrent: m.IsLatest === true,
          isDeleteMarker: true,
          etag: null,
        });
      }
      keyMarker = result.NextKeyMarker;
      versionIdMarker = result.NextVersionIdMarker;
    } while (keyMarker || versionIdMarker);
    // Sort newest-first; S3 typically returns this order but it's not
    // guaranteed when mixing versions + delete markers across pagination.
    versions.sort((a, b) => b.lastModified - a.lastModified);
    return versions;
  }

  /** Restore an old version to the current key via server-side
   *  CopyObject. Creates a fresh current version that's a copy of the
   *  old one; the original VersionId stays in history.
   *
   *  CopySource format mirrors `copyKey` above: leading slash + bucket +
   *  encoded key, with `%2F` decoded back to `/` so nested keys stay
   *  intact (otherwise S3 rejects the source for any key with a slash). */
  async restoreVersion(
    organizationId: string,
    filePath: string,
    versionId: string,
    knownRoot?: Root,
  ): Promise<void> {
    const { root, key, client } = await this.getContext(organizationId, filePath, knownRoot);
    if (!key) throw new Error("Cannot restore a directory");
    await client.send(new CopyObjectCommand({
      Bucket: root.r2Bucket!,
      Key: key,
      CopySource: this.copySource(root, key, versionId),
    }));
  }

  /** Undelete a path whose current version is a delete marker. Removes
   *  exactly the delete marker that S3 reports as the latest (IsLatest=true),
   *  exposing the previous version as current. Pick by isCurrent rather than
   *  `versions[0]`: S3 timestamps are second-resolution, so a sibling
   *  version with an identical LastModified can sort ahead of the marker
   *  under our timestamp-only sort and a `versions[0]` selection would
   *  produce a false "Nothing to undelete" for a file that IS deleted. */
  async undeleteFile(organizationId: string, filePath: string, knownRoot?: Root): Promise<void> {
    const { root, key, client } = await this.getContext(organizationId, filePath, knownRoot);
    if (!key) throw new Error("Cannot undelete a directory");
    const versions = await this.listVersions(organizationId, filePath, knownRoot);
    const current = versions.find((v) => v.isCurrent);
    if (!current || !current.isDeleteMarker) {
      throw new Error("Nothing to undelete: this path is not currently deleted");
    }
    await client.send(new DeleteObjectCommand({
      Bucket: root.r2Bucket!,
      Key: key,
      VersionId: current.versionId,
    }));
  }

  // --- CORS ------------------------------------------------------------
  //
  // Browser previews (image/video/PDF) load the object via a presigned
  // URL fetched cross-origin. Without a matching CORS rule the browser
  // blocks the response and the preview pane silently fails. We probe
  // GetBucketCors so /storage can render a chip telling the admin
  // whether the bucket is set up correctly for THIS app's origin.

  /** Fetch the bucket's CORS configuration. Returns `null` for the
   *  "no rules configured" case (S3 returns NoSuchCORSConfiguration /
   *  404). Other errors propagate so the route layer can decide. */
  async getCorsRules(root: Root): Promise<CORSRule[] | null> {
    if (root.provider !== "r2" && root.provider !== "s3") {
      throw new Error("CORS is only available for r2/s3 roots");
    }
    if (!root.r2Bucket) throw new Error("Object-storage root is missing bucket");
    const client = this.getClient(root);
    try {
      const result = await client.send(new GetBucketCorsCommand({ Bucket: root.r2Bucket }));
      return result.CORSRules ?? [];
    } catch (err) {
      if (isNoSuchCorsConfiguration(err)) return null;
      throw err;
    }
  }

  /** Decide whether the bucket's CORS rules cover an in-app preview
   *  (origin + GET). S3 CORS supports a single `*` wildcard per origin
   *  that matches any number of characters (e.g., `https://*.example.com`
   *  matches `https://app.example.com`). Returns the matching rule for
   *  tooltip display when present. */
  checkCorsForOrigin(rules: CORSRule[] | null, origin: string): {
    configured: boolean;
    matches: boolean;
    matchedRule: CORSRule | null;
  } {
    if (rules === null || rules.length === 0) {
      return { configured: false, matches: false, matchedRule: null };
    }
    const matched = rules.find((rule) => {
      const origins = rule.AllowedOrigins ?? [];
      const methods = (rule.AllowedMethods ?? []).map((m) => m.toUpperCase());
      const originOk = origins.some((o) => originMatches(o, origin));
      const methodOk = methods.includes("GET");
      return originOk && methodOk;
    });
    return { configured: true, matches: Boolean(matched), matchedRule: matched ?? null };
  }

  /** Browser-truth CORS probe that works without `s3:GetBucketCors`
   *  permission. Sends an unauthenticated OPTIONS preflight to a
   *  sentinel path inside the bucket with the same Origin +
   *  Access-Control-Request-Method headers a real preview would send.
   *  R2/S3 answer the preflight from the bucket's CORS config without
   *  consulting the request signature, so an object-RW-only API token
   *  can still get a meaningful answer.
   *
   *  The probe key doesn't need to exist — preflight responses are
   *  bucket-level. Sentinel name makes it obvious in access logs. */
  async probeCorsAtObjectLevel(root: Root, origin: string): Promise<{
    reachable: boolean;
    matchesAppOrigin: boolean;
    allowOriginHeader: string | null;
    status: number | null;
  }> {
    if (root.provider !== "r2" && root.provider !== "s3") {
      throw new Error("CORS probe is only available for r2/s3 roots");
    }
    if (!root.r2Bucket) throw new Error("Object-storage root is missing bucket");

    const url = buildBucketObjectUrl(root, ".filestor-cors-probe");
    const unreachable = { reachable: false, matchesAppOrigin: false, allowOriginHeader: null, status: null };

    // The probe is an unauthenticated request whose response headers come
    // back to the admin, so it must never reach an internal service. It goes
    // through the same pinned egress as the SDK: the destination is resolved
    // once, at dial time, and refused unless every answer is public — no
    // separate pre-check that a rebinding name could pass and then flip.
    let res: EgressResponse;
    try {
      res = await this.egress.request(url, {
        method: "OPTIONS",
        headers: {
          // Mirror what a browser preflight sends for an <img>/<video>
          // src pointing at a presigned URL.
          "Origin": origin,
          "Access-Control-Request-Method": "GET",
        },
        // A hung endpoint must not pin a request handler indefinitely.
        timeoutMs: CORS_PROBE_TIMEOUT_MS,
      });
    } catch {
      // Blocked destination / network error / DNS / TLS / timeout —
      // distinct from "CORS said no."
      return unreachable;
    }
    const allow = res.header("access-control-allow-origin");
    return {
      reachable: true,
      matchesAppOrigin: allow === "*" || allow === origin,
      allowOriginHeader: allow,
      status: res.status,
    };
  }
}

/** Build the URL a browser would use to GET an object from this root.
 *  R2 + S3-with-custom-endpoint use path-style; default AWS S3 uses
 *  virtual-host. Matches the URL form the S3 SDK's presigner produces
 *  so the OPTIONS preflight gets the same CORS response a real
 *  preview-pane fetch would. */
function buildBucketObjectUrl(root: Root, key: string): string {
  const bucket = root.r2Bucket!;
  const encodedKey = encodeURIComponent(key).replace(/%2F/g, "/");
  if (root.r2Endpoint) {
    const base = root.r2Endpoint.replace(/\/$/, "");
    return `${base}/${encodeURIComponent(bucket)}/${encodedKey}`;
  }
  // AWS S3 default — virtual-host. Region is required at root creation.
  const region = root.s3Region ?? "us-east-1";
  return `https://${bucket}.s3.${region}.amazonaws.com/${encodedKey}`;
}

/** S3 CORS origin matcher. Exact-string match, or a single-glob pattern
 *  where `*` stands in for any run of characters. AWS allows multiple
 *  `*` chars per origin in practice but documents a single wildcard;
 *  this impl supports any number, which is a strict superset. */
function originMatches(rule: string, origin: string): boolean {
  if (rule === origin) return true;
  if (!rule.includes("*")) return false;
  const pattern = "^" + rule
    .split("*")
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*") + "$";
  return new RegExp(pattern).test(origin);
}


