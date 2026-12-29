// Attach Explorer files into a note: relative-path rules, Markdown insert
// shapes, cross-root copy, and the Explorer→Notes sessionStorage handoff.
// Kept dependency-light so unit tests don't need React / CodeMirror.

import { relativeStoragePath, relativeToRoot } from "@filestor/shared/paths";
import { ApiError } from "@/lib/api-error";
import { assetMarkdown, isImageFile, isPdfFile } from "./assets";
import { buildWikiLinkInsert } from "./path";

export { relativeStoragePath };

/** Backend calls the attach helpers need, injected by the caller so this
 *  module stays React- and api-free for unit tests. `lib/hooks.ts` binds
 *  the real `api` surface; tests pass mocks with the same shape. */
export interface AttachWire {
  files: {
    copy(body: { sourcePath: string; targetDir: string }): Promise<{ path: string; name: string }>;
    list(path: string): Promise<Array<{ name: string }>>;
    content(path: string, opts?: { inline?: boolean }): Promise<Response>;
    upload(
      dir: string,
      file: File,
      opts?: { exclusive?: boolean },
    ): Promise<{ path: string; name: string }>;
    create(body: {
      parentPath: string;
      name: string;
      type: "file" | "directory";
    }): Promise<unknown>;
  };
  auth: {
    config(): Promise<{ maxUploadBytes?: number | null }>;
  };
}

const MD_EXT = /\.(md|markdown)$/i;

/**
 * Soft client-side refuse for cross-root / snapshot copies.
 * Default matches `getMaxUploadBytes()` (25 MiB). Prefer
 * {@link resolveAttachCopyWarnBytes} so deployments that raise
 * `MAX_UPLOAD_BYTES` are not falsely blocked.
 */
export const ATTACH_COPY_WARN_BYTES = 25 * 1024 * 1024;

/**
 * Hard protocol cap for agent WebSocket binary payloads
 * (`MAX_BINARY_PAYLOAD` / `maxReadBytes` in the agent registry). Attach
 * fallbacks that involve an agent root transfer the body through this path,
 * so the soft refuse must not exceed it even when `MAX_UPLOAD_BYTES` is higher.
 */
export const ATTACH_AGENT_PROTOCOL_MAX_BYTES = 32 * 1024 * 1024;

let cachedMaxUploadBytes: number | null = null;

/** True when any path is agent-backed (`agent://…`). */
export function pathInvolvesAgent(...paths: Array<string | null | undefined>): boolean {
  return paths.some((p) => typeof p === "string" && p.startsWith("agent://"));
}

/**
 * Resolve the live soft refuse for attach copies.
 * When any involved path is agent-backed, clamp to
 * {@link ATTACH_AGENT_PROTOCOL_MAX_BYTES}.
 */
export async function resolveAttachCopyWarnBytes(
  wire: AttachWire,
  opts?: {
    paths?: Array<string | null | undefined>;
  },
): Promise<number> {
  let base: number;
  if (cachedMaxUploadBytes != null) {
    base = cachedMaxUploadBytes;
  } else {
    base = ATTACH_COPY_WARN_BYTES;
    try {
      const cfg = await wire.auth.config();
      if (typeof cfg.maxUploadBytes === "number" && cfg.maxUploadBytes > 0) {
        cachedMaxUploadBytes = Math.floor(cfg.maxUploadBytes);
        base = cachedMaxUploadBytes;
      }
    } catch {
      /* use default */
    }
  }
  if (opts?.paths && pathInvolvesAgent(...opts.paths)) {
    return Math.min(base, ATTACH_AGENT_PROTOCOL_MAX_BYTES);
  }
  return base;
}

/** Test helper — reset the cached upload cap. */
export function __resetAttachCopyWarnBytesCache(): void {
  cachedMaxUploadBytes = null;
}

export const PENDING_NOTE_ATTACH_KEY = "filestor-pending-note-attach";

export type AttachFileRef = {
  path: string;
  name: string;
  mimeType?: string | null;
  size?: number;
  /** Copy already completed for this note; retry insertion without copying again. */
  copiedAttachment?: {
    notePath: string;
    path: string;
    name: string;
    embed: boolean;
    label?: string;
  };
};

export type PendingNoteAttach = {
  notePath: string;
  noteRootId: string;
  noteTitle?: string;
  files: AttachFileRef[];
  /** When true, force copy into `<noteDir>/attachments` even on same root. */
  copyIntoAttachments?: boolean;
};

export function isMarkdownFileName(name: string): boolean {
  return MD_EXT.test(name);
}

/** True when `filePath` lives under the same Filestor vault root as the note. */
export function isSameVaultRoot(noteRootPath: string, filePath: string): boolean {
  return relativeToRoot(noteRootPath, filePath) !== null;
}

/**
 * Collision-safe name: `report.pdf` → `report (1).pdf`, `report (2).pdf`, …
 * Matches the design (and server `api.files.copy` collision rename).
 */
export function uniqueAttachName(name: string, existing: Set<string>): string {
  if (!existing.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const hasExt = dot > 0 && dot < name.length - 1;
  const stem = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot) : "";
  for (let n = 1; n < 1000; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${stem} (${Date.now()})${ext}`;
}

export type AttachInsertPlan =
  | { kind: "skip"; reason: "self" }
  | {
      kind: "wikilink";
      markdown: string;
      needsCopy: false;
      summary: "wikilink";
    }
  | {
      kind: "asset";
      markdown: string;
      needsCopy: false;
      embed: boolean;
      relPath: string;
      summary: "reference";
    }
  | {
      kind: "copy";
      needsCopy: true;
      embed: boolean;
      /** Destination filename (collision-renamed after copy). */
      name: string;
      sourcePath: string;
      summary: "copy";
      /** Optional display label from editor selection (link text, not filename). */
      label?: string;
    };

/**
 * Decide how to insert one Explorer file into the active note.
 *
 * - Same vault + Markdown → `[[wikilink]]` (vault-relative, no copy)
 * - Same vault + image/PDF → `![]()` note-relative; other → `[]()`
 * - Other vault, or `forceCopy` → plan a copy into `<noteDir>/attachments`
 */
export function planAttachInsert(opts: {
  notePath: string;
  noteDir: string;
  noteRootPath: string;
  file: AttachFileRef;
  forceCopy?: boolean;
  /** Optional single-line selection used as the link/wikilink label. */
  selectionLabel?: string | null;
}): AttachInsertPlan {
  const { notePath, noteDir, noteRootPath, file, forceCopy = false, selectionLabel } = opts;
  if (file.path === notePath) return { kind: "skip", reason: "self" };

  const sameRoot = isSameVaultRoot(noteRootPath, file.path);
  const mustCopy = forceCopy || !sameRoot;

  if (mustCopy) {
    const embed = isImageFile({ type: file.mimeType ?? undefined, name: file.name })
      || isPdfFile({ type: file.mimeType ?? undefined, name: file.name });
    const label = selectionLabel && isSafeAlias(selectionLabel) ? selectionLabel : undefined;
    return {
      kind: "copy",
      needsCopy: true,
      embed,
      name: file.name,
      sourcePath: file.path,
      summary: "copy",
      ...(label ? { label } : {}),
    };
  }

  if (isMarkdownFileName(file.name)) {
    const relPath = relativeToRoot(noteRootPath, file.path) ?? file.name;
    const title = (selectionLabel && isSafeAlias(selectionLabel)
      ? selectionLabel
      : file.name.replace(MD_EXT, "")) || null;
    const inner = buildWikiLinkInsert(relPath, title);
    return {
      kind: "wikilink",
      markdown: `[[${inner}]]`,
      needsCopy: false,
      summary: "wikilink",
    };
  }

  const relPath = relativeStoragePath(noteDir, file.path);
  if (relPath === null || relPath === ".") {
    // Same authority failed somehow — fall back to copy.
    const embed = isImageFile({ type: file.mimeType ?? undefined, name: file.name })
      || isPdfFile({ type: file.mimeType ?? undefined, name: file.name });
    const label = selectionLabel && isSafeAlias(selectionLabel) ? selectionLabel : undefined;
    return {
      kind: "copy",
      needsCopy: true,
      embed,
      name: file.name,
      sourcePath: file.path,
      summary: "copy",
      ...(label ? { label } : {}),
    };
  }

  const embed = isImageFile({ type: file.mimeType ?? undefined, name: file.name })
    || isPdfFile({ type: file.mimeType ?? undefined, name: file.name });
  const label = selectionLabel && isSafeAlias(selectionLabel) ? selectionLabel : file.name;
  return {
    kind: "asset",
    markdown: assetMarkdown(label, relPath, embed),
    needsCopy: false,
    embed,
    relPath,
    summary: "reference",
  };
}

function isSafeAlias(value: string): boolean {
  return value.length > 0 && !/[[\]\n]/.test(value) && !value.includes("\r");
}

/**
 * Copy `sourcePath` into `<noteDir>/attachments`, returning the new entry.
 * Prefers server-side `api.files.copy` (same-root R2/S3). Falls back to
 * download + upload for cross-root / agent cases the copy API rejects.
 */
export async function copyIntoNoteAttachments(
  wire: AttachWire,
  noteDir: string,
  sourcePath: string,
  preferredName: string,
): Promise<{ path: string; name: string }> {
  const dir = joinNoteChild(noteDir, "attachments");

  try {
    const entry = await wire.files.copy({ sourcePath, targetDir: dir });
    return { path: entry.path, name: entry.name };
  } catch (err) {
    // Cross-root and agent-backed copies are rejected by the filesystem
    // service; fall through to a client-side download + upload. Re-throw
    // unrelated failures (409/429/5xx, network) so we don't create duplicates.
    if (!isUnsupportedCopyError(err)) throw err;
  }

  // Agent WriteFile does not create parents. Create attachments/ first
  // (tolerate exists).
  await ensureAttachmentsDirectory(wire, noteDir);

  const existing = new Set<string>();
  try {
    const listed = await wire.files.list(dir);
    for (const e of listed) existing.add(e.name);
  } catch (err) {
    // Still missing after create → treat as empty. Any other list failure must
    // abort: treating it as empty risks overwriting when collision detection
    // couldn't run.
    if (!isMissingDirectoryError(err)) throw err;
  }

  const res = await wire.files.content(sourcePath, { inline: true });
  if (!res.ok) throw new ApiError(`Could not read ${preferredName}`, null, res.status);
  const blob = await res.blob();

  // Agent WebSocket payloads cannot exceed the protocol binary cap.
  if (
    pathInvolvesAgent(noteDir, sourcePath)
    && blob.size > ATTACH_AGENT_PROTOCOL_MAX_BYTES
  ) {
    throw new ApiError(
      `${preferredName} exceeds the ${Math.round(ATTACH_AGENT_PROTOCOL_MAX_BYTES / (1024 * 1024))} MB agent transfer limit`,
      null,
      413,
    );
  }

  // Exclusive upload + rename retry so two tabs that shared a directory
  // snapshot cannot clobber each other (R2 PutObject IfNoneMatch / agent stat).
  let name = uniqueAttachName(preferredName, existing);
  for (let attempt = 0; attempt < 8; attempt++) {
    const file = new File([blob], name, { type: blob.type || undefined });
    try {
      const uploaded = await wire.files.upload(dir, file, { exclusive: true });
      return { path: uploaded.path, name: uploaded.name };
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      existing.add(name);
      name = uniqueAttachName(preferredName, existing);
    }
  }
  throw new ApiError(`Could not reserve a unique name for ${preferredName}`, null, 409);
}

/** Create `<noteDir>/attachments`, ignoring already-exists failures. */
async function ensureAttachmentsDirectory(wire: AttachWire, noteDir: string): Promise<void> {
  try {
    await wire.files.create({ parentPath: noteDir, name: "attachments", type: "directory" });
  } catch (err) {
    if (isAlreadyExistsError(err)) return;
    // R2 directory markers are optional; a failed create is fine when list
    // still works. Hard auth failures should abort before upload.
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) throw err;
  }
}

function isAlreadyExistsError(err: unknown): boolean {
  if (err instanceof ApiError && (err.status === 409 || err.status === 400)) {
    return /already exists|file exists|EEXIST/i.test(err.message);
  }
  const msg = err instanceof Error ? err.message : "";
  return /already exists|file exists|EEXIST/i.test(msg);
}

function isMissingDirectoryError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : "";
  // Unrelated path/root failures must not skip collision detection.
  if (/agent root not found|root not found for path/i.test(msg)) return false;
  // Every root answers a missing directory with 404 (agent roots since
  // MED-666, which also stopped echoing the agent's ENOENT text).
  return err instanceof ApiError && err.status === 404;
}

/** True when server copy is unavailable for this source/target pair. */
function isUnsupportedCopyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : "";
  if (/not (yet )?supported|only supports|between object storage|different object-storage roots/i.test(msg)) {
    return true;
  }
  return err instanceof ApiError && (err.status === 400 || err.status === 403);
}

/** Build the final Markdown line after a successful copy into attachments/. */
export function markdownForCopiedAttachment(
  noteDir: string,
  copied: { path: string; name: string },
  embed: boolean,
  label?: string | null,
): string {
  const prefix = noteDir.endsWith("/") ? noteDir : `${noteDir}/`;
  const rel = copied.path.startsWith(prefix)
    ? copied.path.slice(prefix.length)
    : `attachments/${copied.name}`;
  const display = label && isSafeAlias(label) ? label : copied.name;
  return assetMarkdown(display, rel, embed);
}

/** Persist the Explorer→Notes handoff. Returns false when storage is unavailable. */
export function writePendingNoteAttach(payload: PendingNoteAttach): boolean {
  try {
    sessionStorage.setItem(PENDING_NOTE_ATTACH_KEY, JSON.stringify(payload));
    return true;
  } catch {
    // Private browsing / storage policies / quota.
    return false;
  }
}

export function clearPendingNoteAttach(): void {
  try {
    sessionStorage.removeItem(PENDING_NOTE_ATTACH_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Read the Explorer→Notes handoff without removing it. Invalid / corrupt
 * payloads are cleared so a bad write cannot poison later mounts.
 */
export function peekPendingNoteAttach(): PendingNoteAttach | null {
  try {
    const raw = sessionStorage.getItem(PENDING_NOTE_ATTACH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingNoteAttach;
    if (!parsed?.notePath || !parsed?.noteRootId || !Array.isArray(parsed.files)) {
      clearPendingNoteAttach();
      return null;
    }
    return parsed;
  } catch {
    clearPendingNoteAttach();
    return null;
  }
}

/** Consume-once read of the Explorer→Notes handoff payload. */
export function consumePendingNoteAttach(): PendingNoteAttach | null {
  const parsed = peekPendingNoteAttach();
  if (parsed) clearPendingNoteAttach();
  return parsed;
}

/** Root path prefix that always ends with `/` (handles `agent://id/` mounts). */
export function rootPathPrefix(rootPath: string): string {
  return rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
}

/**
 * Join a note directory with a child segment without doubling slashes on
 * slash-terminated vault roots (`agent://id/` + `attachments`).
 */
export function joinNoteChild(noteDir: string, child: string): string {
  if (!noteDir) return child;
  if (noteDir.endsWith("/")) return `${noteDir}${child}`;
  return `${noteDir}/${child}`;
}

/**
 * When a note sits directly under a slash-terminated root, return the
 * configured root path (preserving the trailing slash) so create/list
 * resolve against `agent://id/` rather than the non-root `agent://id`.
 */
export function noteDirectoryForPath(notePath: string, rootPath: string | null | undefined): string {
  const slash = notePath.lastIndexOf("/");
  const parent = slash > 0 ? notePath.slice(0, slash) : rootPath ?? "";
  if (!rootPath) return parent;
  const trimmed = rootPath.endsWith("/") ? rootPath.slice(0, -1) : rootPath;
  if (parent === trimmed || parent === rootPath) return rootPath;
  return parent;
}

/** Join a vault root with a root-relative folder path without doubling slashes. */
export function joinRootRelative(rootPath: string, folderRel: string): string {
  if (!folderRel) return rootPath;
  return `${rootPathPrefix(rootPath)}${folderRel}`;
}

/**
 * Root-relative path of `fullPath` under `rootPath`, or `null` when outside.
 * Tolerates slash-terminated roots (`agent://id/`).
 */
export function relativeUnderRoot(fullPath: string, rootPath: string): string | null {
  if (fullPath === rootPath) return "";
  const prefix = rootPathPrefix(rootPath);
  if (fullPath.startsWith(prefix)) return fullPath.slice(prefix.length);
  // `rootPath` may be slash-terminated while `fullPath` is not (or vice versa).
  const trimmed = rootPath.endsWith("/") ? rootPath.slice(0, -1) : rootPath;
  if (fullPath === trimmed) return "";
  return null;
}

/** Footer helper text for the Attach picker. */
export function attachFooterSummary(opts: {
  sameRoot: boolean;
  forceCopy: boolean;
  fileCount: number;
}): string {
  if (opts.fileCount === 0) return "Select one or more files to attach.";
  if (opts.forceCopy || !opts.sameRoot) {
    return opts.sameRoot
      ? "Will copy into this note’s attachments folder, then insert a relative link."
      : "Will copy into this note’s attachments folder (other vault). Reference across vaults isn’t supported.";
  }
  return "Will insert a note-relative link, no copy. Same vault as this note.";
}
