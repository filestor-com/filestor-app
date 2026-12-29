import { posix } from "path";
import type { DirectoryPage, FileEntry, ListOptions, Root } from "../types";
import type { RootResolver } from "./root-resolver";
import type { AgentConnection, AgentResponse } from "./agent-ports";
import { assertSafeFileName } from "../security";
import { mimeTypeForName as sharedMimeTypeForName } from "./mime-types";
import { sortFileEntries } from "@filestor/shared/sorting";
import { hasDotDotSegment, isReservedRelativePath } from "@filestor/shared/paths";
import { DirectoryTooLargeError, NotFoundError } from "./errors";

// The Filestor agent never populates `mimeType` in its list/stat responses, so
// without this fallback every agent-rooted file shows up with mimeType: null —
// which makes the explorer's preview-vs-download heuristic always pick download.
const AGENT_MIME_BY_EXT: Record<string, string> = {
  ".jsx": "text/javascript",
  ".tsx": "text/typescript",
  ".py": "text/x-python",
  ".sh": "text/x-shellscript",
  ".go": "text/x-go",
  ".rs": "text/x-rust",
  ".java": "text/x-java",
  ".c": "text/x-c",
  ".cpp": "text/x-c++",
  ".h": "text/x-c",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".doc": "application/msword",
  ".xls": "application/vnd.ms-excel",
  ".ppt": "application/vnd.ms-powerpoint",
};

function mimeTypeForName(name: string): string | null {
  return sharedMimeTypeForName(name, AGENT_MIME_BY_EXT);
}

/** Canonicalize an absolute POSIX path so two equivalent-but-spelled-
 *  differently inputs (`/srv/foo/./bar`, `/srv/foo//bar`, `/srv/foo/bar/`)
 *  reduce to the same string. Used on BOTH sides of the containment
 *  check — request path AND stored `agentRootPath` — because legacy
 *  rows in the DB may not have been canonicalized at create time. */
export function canonicalAgentPath(p: string): string {
  let n = posix.normalize(p);
  // posix.normalize preserves a trailing slash; strip it so a stored
  // `/srv/foo/` and a request `/srv/foo` compare equal. Root `/` is
  // preserved as-is.
  if (n.length > 1 && n.endsWith("/")) n = n.slice(0, -1);
  return n;
}

/** True when `absolutePath` is the agent root itself or a descendant of it.
 *  Both inputs must already be canonicalized via {@link canonicalAgentPath}.
 *  Special-cases a root of `/`: the naive `rootPath + "/"` boundary would be
 *  `"//"`, which no legitimate child path starts with, so every file under a
 *  `/`-rooted agent would be wrongly rejected. */
export function isWithinAgentRoot(absolutePath: string, rootPath: string): boolean {
  if (absolutePath === rootPath) return true;
  const boundary = rootPath === "/" ? "/" : `${rootPath}/`;
  return absolutePath.startsWith(boundary);
}

export type AgentContext = {
  root: Root;
  /** Absolute path on the agent's host (e.g. /home/alice/Documents/foo.txt). */
  absolutePath: string;
  /** The root's canonical absolute path on the agent's host. Sent with every
   *  RPC so the agent confines the operation to this root (SEC-14). */
  rootPath: string;
};

const BODY_STREAM_CHUNK_BYTES = 64 * 1024;
/** A consumer that pulls nothing for this long is treated as stalled. */
const BODY_STREAM_STALL_MS = 60_000;

/**
 * Stream an agent read body in chunks, pulled only on demand
 * (highWaterMark 0), and release its read-budget lease (SEC-08) when the
 * stream ends: after the last chunk is taken, on cancel, or when the
 * consumer stalls (no pull for `stallMs`), which errors the stream.
 *
 * The lease is released only after the stream has dropped its reference to
 * the body, and each chunk is a copy rather than a view, so no chunk a
 * consumer still holds can keep the whole body alive. The budget therefore
 * never stops counting bytes that are still reachable — a stalled client
 * cannot get its reservation back while keeping the body in memory.
 */
export function leasedBodyStream(
  bytes: Uint8Array,
  release: () => void,
  stallMs = BODY_STREAM_STALL_MS,
): ReadableStream<Uint8Array> {
  let body: Uint8Array | null = bytes;
  let offset = 0;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = undefined;
    if (body === null) return;
    body = null; // drop the reference BEFORE returning the budget
    release();
  };
  const armStall = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (body === null) return;
      finish();
      controller.error(new Error("Download stalled"));
    }, stallMs);
    (stallTimer as { unref?: () => void }).unref?.();
  };
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        armStall(controller);
      },
      pull(controller) {
        if (body === null) return;
        const end = Math.min(offset + BODY_STREAM_CHUNK_BYTES, body.byteLength);
        if (end > offset) controller.enqueue(body.slice(offset, end));
        offset = end;
        if (offset >= body.byteLength) {
          finish();
          controller.close();
          return;
        }
        armStall(controller);
      },
      cancel() {
        finish();
      },
    },
    { highWaterMark: 0 },
  );
}

/** The collision error the storage adapters share; services/errors.ts maps
 *  it to 409 by name (R2/S3 tag theirs the same way). */
function alreadyExistsError(message: string): Error {
  const err = new Error(message);
  err.name = "ObjectAlreadyExistsError";
  return err;
}

/**
 * The error a caller sees for a failed agent reply (MED-666). The agent
 * classifies failures with a closed `code`: `not_found` becomes a 404 like
 * a miss on an object-storage root, `exists` a 409. The agent's own error
 * text is OS detail (syscall names, host-relative paths), so it never
 * reaches a response: it is logged, and anything unclassified becomes a
 * plain error with a fixed message.
 */
/** The most entries one agent listing may carry (FIX-78,
 *  docs/design/fix-78-agent-bounded-listing.md); the agent's
 *  maxListEntries. Each page re-reads the whole folder and sorts it here, so
 *  this bounds every page's work and response. */
export const AGENT_LIST_MAX_ENTRIES = 10_000;

function agentFailure(
  resp: AgentResponse,
  { agentId, op, path, exists }: { agentId: string; op: string; path: string; exists?: string },
): Error {
  if (resp.code === "not_found") return new NotFoundError(`Entry does not exist: ${path}`);
  if (resp.code === "exists") return alreadyExistsError(exists ?? `Entry already exists: ${posix.basename(path)}`);
  if (resp.code === "too_large" && op === "list") return new DirectoryTooLargeError(AGENT_LIST_MAX_ENTRIES);
  if (resp.error) {
    console.warn(`[agent-storage] agent ${agentId} ${op} failed: ${JSON.stringify(resp.error)}`);
  }
  return new Error(`Agent ${op} failed`);
}

export class AgentStorageService {
  constructor(
    private rootService: RootResolver,
    private connection: AgentConnection,
  ) {}

  private assertSafeName(name: string): void {
    assertSafeFileName(name);
  }

  async resolveContext(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<AgentContext> {
    const root = knownRoot ?? await this.rootService.findRootForPath(organizationId, filePath);
    if (!root || root.provider !== "agent" || !root.agentId || !root.agentRootPath) {
      throw new Error("Agent root not found for path");
    }
    if (root.organizationId !== organizationId) throw new Error("Agent root not found for path");
    // logical path: agent://<agentId><agentRootPath>[/...]
    const prefix = `agent://${root.agentId}`;
    if (!filePath.startsWith(prefix)) {
      throw new Error("Path does not match its agent");
    }
    let absolutePath = filePath.slice(prefix.length);
    if (!absolutePath.startsWith("/")) absolutePath = `/${absolutePath}`;
    // Defense-in-depth: reject any '..' segments in the requested path. The
    // agent re-validates server-side against its --allowed-roots flag, but we
    // want to fail fast and consistently here too.
    if (hasDotDotSegment(absolutePath)) {
      throw new Error("Path must not contain '..' segments");
    }
    // Canonicalize both sides of the comparison: the request path AND
    // the stored root path. Legacy rows created before `createAgentRoot`
    // started canonicalizing may carry `.` segments or trailing slashes
    // that don't match the canonicalized request path. Doing it here is
    // defense-in-depth; new creations go through `canonicalAgentPath` at
    // creation time too.
    absolutePath = canonicalAgentPath(absolutePath);
    const rootPath = canonicalAgentPath(root.agentRootPath);
    // Confirm the requested path stays inside the configured agent root.
    if (!isWithinAgentRoot(absolutePath, rootPath)) {
      throw new Error("Path is outside the configured agent root");
    }
    // Defense in depth: the root's reserved `.filestor/` directory, checked
    // after canonicalization so "./" and "//" spellings cannot reach it.
    const relative = absolutePath === rootPath ? "" : absolutePath.slice(rootPath.endsWith("/") ? rootPath.length : rootPath.length + 1);
    if (isReservedRelativePath(relative)) throw new Error("Path is reserved");
    return { root, absolutePath, rootPath };
  }

  private logicalPath(root: Root, absolutePath: string): string {
    return `agent://${root.agentId}${absolutePath}`;
  }

  private toFileEntry(root: Root, parent: string, e: NonNullable<AgentResponse["entries"]>[number]): FileEntry {
    const absChild = parent === "/" ? `/${e.name}` : `${parent}/${e.name}`;
    return {
      name: e.name,
      path: this.logicalPath(root, absChild),
      type: e.type,
      size: e.size,
      modifiedAt: e.mtime,
      // Prefer whatever the agent reported; otherwise infer from extension
      // so the frontend's preview-vs-download heuristic has something to
      // work with. Directories carry no mime.
      mimeType: e.type === "directory" ? null : (e.mimeType ?? mimeTypeForName(e.name)),
      permissions: "rw-------",
    };
  }

  async listDirectory(
    organizationId: string,
    dirPath: string,
    options: ListOptions,
    knownRoot?: Root,
  ): Promise<FileEntry[]> {
    const { root, absolutePath, rootPath } = await this.resolveContext(organizationId, dirPath, knownRoot);
    const resp = await this.connection.call(root.agentId!, { op: "list", root: rootPath, path: absolutePath });
    if (!resp.ok) throw agentFailure(resp, { agentId: root.agentId!, op: "list", path: dirPath });
    // An agent from before FIX-78 sends the whole folder; hold it to the cap.
    if ((resp.entries?.length ?? 0) > AGENT_LIST_MAX_ENTRIES) throw new DirectoryTooLargeError(AGENT_LIST_MAX_ENTRIES);
    const entries = (resp.entries ?? []).map((e) => this.toFileEntry(root, absolutePath, e));
    return sortFileEntries(entries, options);
  }

  async listDirectoryPage(
    organizationId: string,
    dirPath: string,
    options: ListOptions,
    cursor: string | null,
    limit: number,
    knownRoot?: Root,
  ): Promise<DirectoryPage> {
    // The agent RPC returns one complete directory response, held to
    // AGENT_LIST_MAX_ENTRIES on both sides (FIX-78), so each page's work is
    // bounded; a future cursor-aware agent protocol can replace this
    // implementation without changing the HTTP/client contract.
    const entries = await this.listDirectory(organizationId, dirPath, options, knownRoot);
    const rawOffset = cursor?.startsWith("offset:") ? Number(cursor.slice(7)) : 0;
    const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const pageEntries = entries.slice(offset, offset + limit);
    return {
      entries: pageEntries,
      nextCursor: offset + pageEntries.length < entries.length ? `offset:${offset + pageEntries.length}` : null,
    };
  }

  async getFileInfo(organizationId: string, filePath: string, knownRoot?: Root): Promise<FileEntry> {
    const context = await this.resolveContext(organizationId, filePath, knownRoot);
    return this.getFileInfoForContext(context);
  }

  private async getFileInfoForContext({ root, absolutePath, rootPath }: AgentContext): Promise<FileEntry> {
    const resp = await this.connection.call(root.agentId!, { op: "stat", root: rootPath, path: absolutePath });
    if (!resp.ok || !resp.entry) {
      throw agentFailure(resp, { agentId: root.agentId!, op: "stat", path: this.logicalPath(root, absolutePath) });
    }
    return {
      name: resp.entry.name,
      path: this.logicalPath(root, absolutePath),
      type: resp.entry.type,
      size: resp.entry.size,
      modifiedAt: resp.entry.mtime,
      mimeType: resp.entry.type === "directory" ? null : (resp.entry.mimeType ?? mimeTypeForName(resp.entry.name)),
      permissions: "rw-------",
    };
  }

  async readFile(organizationId: string, filePath: string, knownRoot?: Root): Promise<ReadableStream> {
    const context = await this.resolveContext(organizationId, filePath, knownRoot);
    return this.readFileForContext(context);
  }

  private async readFileForContext({ root, absolutePath, rootPath }: AgentContext): Promise<ReadableStream> {
    const resp = await this.connection.call(root.agentId!, { op: "read", root: rootPath, path: absolutePath }, { timeoutMs: 60_000 });
    if (!resp.ok || !resp.binary) {
      resp.release?.();
      throw agentFailure(resp, { agentId: root.agentId!, op: "read", path: this.logicalPath(root, absolutePath) });
    }
    return leasedBodyStream(resp.binary, resp.release ?? (() => {}));
  }

  async getPreview(
    organizationId: string,
    filePath: string,
    knownRoot?: Root,
  ): Promise<{ type: "text" | "image" | "metadata"; content: string | null }> {
    const context = await this.resolveContext(organizationId, filePath, knownRoot);
    const info = await this.getFileInfoForContext(context);
    if (info.mimeType?.startsWith("image/")) return { type: "image", content: null };
    if (info.mimeType?.startsWith("text/")) {
      const stream = await this.readFileForContext(context);
      const reader = stream.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (total < 10_240) {
          const { value, done } = await reader.read();
          if (done) break;
          chunks.push(value);
          total += value.byteLength;
        }
      } finally {
        // Releases the body's read-budget lease without draining the rest.
        await reader.cancel();
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      return { type: "text", content: new TextDecoder().decode(merged.slice(0, 10_240)) };
    }
    return { type: "metadata", content: null };
  }

  async createEntry(
    organizationId: string,
    parentPath: string,
    name: string,
    type: "file" | "directory",
    knownRoot?: Root,
    _options?: { exclusive?: boolean },
  ): Promise<FileEntry> {
    this.assertSafeName(name);
    const context = await this.resolveContext(organizationId, parentPath, knownRoot);
    const { root, absolutePath, rootPath } = context;
    const childAbs = absolutePath === "/" ? `/${name}` : `${absolutePath}/${name}`;
    const op = type === "directory" ? "mkdir" : "write";
    const resp = await this.connection.call(root.agentId!, { op, root: rootPath, path: childAbs });
    if (!resp.ok) {
      // Empty-file create is O_EXCL and mkdir refuses an existing path, so
      // a collision is `exists` (409); a missing parent is `not_found`.
      throw agentFailure(resp, {
        agentId: root.agentId!,
        op: "create",
        path: parentPath,
        exists: `${type === "directory" ? "Directory" : "File"} already exists: ${name}`,
      });
    }
    return this.getFileInfoForContext({ ...context, absolutePath: childAbs });
  }

  async rename(organizationId: string, filePath: string, newName: string, knownRoot?: Root): Promise<FileEntry> {
    this.assertSafeName(newName);
    const context = await this.resolveContext(organizationId, filePath, knownRoot);
    const { root, absolutePath, rootPath } = context;
    const parent = posix.dirname(absolutePath);
    const newAbs = parent === "/" ? `/${newName}` : `${parent}/${newName}`;
    const resp = await this.connection.call(root.agentId!, { op: "rename", root: rootPath, path: absolutePath, to: newAbs });
    if (!resp.ok) {
      throw agentFailure(resp, {
        agentId: root.agentId!,
        op: "rename",
        path: filePath,
        exists: `Entry already exists: ${newName}`,
      });
    }
    return this.getFileInfoForContext({ ...context, absolutePath: newAbs });
  }

  async deleteEntry(organizationId: string, filePath: string, knownRoot?: Root): Promise<void> {
    const { root, absolutePath, rootPath } = await this.resolveContext(organizationId, filePath, knownRoot);
    const resp = await this.connection.call(root.agentId!, { op: "delete", root: rootPath, path: absolutePath });
    if (!resp.ok) throw agentFailure(resp, { agentId: root.agentId!, op: "delete", path: filePath });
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
    const context = await this.resolveContext(organizationId, targetDir, knownRoot);
    const { root, absolutePath, rootPath } = context;
    const childAbs = absolutePath === "/" ? `/${fileName}` : `${absolutePath}/${fileName}`;
    const resp = content.byteLength === 0
      ? await this.writeEmpty({ ...context, absolutePath: childAbs }, { replace: !options?.exclusive })
      : await this.connection.call(
          root.agentId!,
          {
            op: "write",
            root: rootPath,
            path: childAbs,
            length: content.byteLength,
            ...(options?.exclusive ? { exclusive: true } : {}),
          },
          { body: content, timeoutMs: 60_000 },
        );
    if (!resp.ok) {
      // `exists` only comes from an exclusive write; a missing target
      // directory is `not_found`.
      throw agentFailure(resp, {
        agentId: root.agentId!,
        op: "upload",
        path: targetDir,
        exists: `File already exists: ${fileName}`,
      });
    }
    return this.getFileInfoForContext({ ...context, absolutePath: childAbs });
  }

  async overwriteFile(
    organizationId: string,
    filePath: string,
    content: Uint8Array,
    knownRoot?: Root,
  ): Promise<FileEntry> {
    const context = await this.resolveContext(organizationId, filePath, knownRoot);
    const { root, absolutePath, rootPath } = context;
    const resp = content.byteLength === 0
      ? await this.writeEmpty(context, { replace: true })
      : await this.connection.call(
          root.agentId!,
          { op: "write", root: rootPath, path: absolutePath, length: content.byteLength },
          { body: content, timeoutMs: 60_000 },
        );
    if (!resp.ok) throw agentFailure(resp, { agentId: root.agentId!, op: "save", path: filePath });
    return this.getFileInfoForContext(context);
  }

  /** Write a 0-byte file. The agent protocol reads a body only when
   *  `length > 0`; a body-less `write` is its "New file" op (O_EXCL create).
   *  Replacing sends `truncate`, which the agent applies in place — the
   *  file keeps its mode/ownership and a directory is refused, never
   *  removed. */
  private writeEmpty({ root, absolutePath, rootPath }: AgentContext, { replace }: { replace: boolean }) {
    return this.connection.call(root.agentId!, {
      op: "write",
      root: rootPath,
      path: absolutePath,
      ...(replace ? { truncate: true } : {}),
    });
  }

}
