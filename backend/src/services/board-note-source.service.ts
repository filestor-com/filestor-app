// The note source for Copy into Board, over the existing authorized file
// service (docs/design/board-legacy-notes.md § Copy contract): it resolves
// the root by ID in the active workspace, rebuilds the canonical path,
// rejects a path that resolves to another root, reads at most the byte limit
// within the caller's deadline, and never holds a database lock.
import { hasDotDotSegment, joinStoragePath, relativeToRoot } from "@filestor/shared/paths";
import type { FileEntry, Root } from "../types";
import type { BoardNoteSource, BoardNoteSourceRead } from "./board-note-copy-ports";
import { ForbiddenError, NotFoundError } from "./errors";
import type { FileContentResult, FilesContext } from "./files.service";
import type { RequestContext } from "./request-context";

export interface BoardNoteSourceDeps {
  roots: { findById(id: string, organizationId?: string): Promise<Root | null> };
  files: {
    resolveReadableRoot(ctx: FilesContext, path: string): Promise<Root>;
    getInfo(ctx: FilesContext, path: string): Promise<FileEntry>;
    openContent(ctx: FilesContext, path: string, options: { inline: boolean }): Promise<FileContentResult>;
  };
  acl: { groupsCoveringPath(root: Root, canonicalPath: string): Promise<string[]> };
}

class DeadlineError extends Error {}

/** Settles with `work`, or rejects as soon as `signal` aborts. A result that
 *  arrives after the deadline is handed to `discard` (a late stream is
 *  cancelled), so the preview answers at its deadline whatever storage does. */
function withinDeadline<T>(work: Promise<T>, signal: AbortSignal, discard?: (late: T) => void): Promise<T> {
  if (signal.aborted) {
    work.then((late) => discard?.(late), () => {});
    return Promise.reject(new DeadlineError());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new DeadlineError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    work.then((value) => {
      signal.removeEventListener("abort", onAbort);
      if (settled) { discard?.(value); return; }
      settled = true;
      resolve(value);
    }, (error) => {
      signal.removeEventListener("abort", onAbort);
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

async function readBounded(stream: ReadableStream<Uint8Array>, maxBytes: number, signal: AbortSignal): Promise<Uint8Array | "too_large" | "aborted"> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    for (;;) {
      if (signal.aborted) return "aborted";
      const { value, done } = await reader.read();
      if (signal.aborted) return "aborted";
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => {});
        return "too_large";
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export class FilesBoardNoteSource implements BoardNoteSource {
  constructor(private readonly deps: BoardNoteSourceDeps) {}

  async read(ctx: RequestContext, rootId: string, relativePath: string, maxBytes: number, signal: AbortSignal): Promise<BoardNoteSourceRead> {
    const root = await this.deps.roots.findById(rootId, ctx.organizationId);
    if (!root || root.organizationId !== ctx.organizationId) return { kind: "not_found" };
    const trimmed = relativePath.replace(/^\/+/, "");
    if (!trimmed || hasDotDotSegment(trimmed)) return { kind: "not_found" };
    const fullPath = joinStoragePath(root.path, trimmed);
    const canonical = relativeToRoot(root.path, fullPath);
    if (!canonical) return { kind: "not_found" };
    // Reads only: billing gates writes, which the copy command checks itself.
    const filesCtx: FilesContext = { ...ctx, billingAuthorized: false };
    const cancel = (late: FileContentResult) => { if (late.kind === "stream") void late.stream.cancel().catch(() => {}); };
    try {
      // The deadline covers every storage step, not only the body.
      const resolved = await withinDeadline(this.deps.files.resolveReadableRoot(filesCtx, fullPath), signal);
      if (resolved.id !== root.id) return { kind: "not_found" };
      // Size from metadata first: an oversized note is never downloaded.
      const info = await withinDeadline(this.deps.files.getInfo(filesCtx, fullPath), signal);
      if (typeof info.size === "number" && info.size > maxBytes) return { kind: "too_large" };
      const content = await withinDeadline(this.deps.files.openContent(filesCtx, fullPath, { inline: true }), signal, cancel);
      if (content.kind !== "stream") return { kind: "unavailable" };
      if (typeof content.info.size === "number" && content.info.size > maxBytes) {
        void content.stream.cancel().catch(() => {});
        return { kind: "too_large" };
      }
      const bytes = await readBounded(content.stream, maxBytes, signal);
      if (bytes === "too_large") return { kind: "too_large" };
      if (bytes === "aborted") return { kind: "unavailable" };
      const coveringGroupIds = root.readMode === "restricted" ? await this.deps.acl.groupsCoveringPath(root, fullPath) : [];
      return { kind: "ok", rootId: root.id, path: canonical, bytes, readMode: root.readMode === "restricted" ? "restricted" : "open", coveringGroupIds };
    } catch (error) {
      if (error instanceof DeadlineError) return { kind: "unavailable" };
      if (error instanceof ForbiddenError || error instanceof NotFoundError) return { kind: "not_found" };
      if (signal.aborted) return { kind: "unavailable" };
      const code = (error as { code?: string }).code;
      if (code === "ENOENT" || code === "NoSuchKey") return { kind: "not_found" };
      return { kind: "unavailable" };
    }
  }
}
