// Wikilink → vault path resolution (Obsidian "shortest path when possible").
import type { NoteIndexEntry } from "./types";

export interface ResolveMaps {
  /** lowercased rel-path without extension → canonical path. */
  byRelPath: Map<string, string>;
  /** lowercased basename without extension → canonical paths (sorted). */
  byBasename: Map<string, string[]>;
  /** canonical path → rel-path (for same-folder disambiguation). */
  relByPath: Map<string, string>;
}

export type ResolveResult =
  | { status: "resolved"; path: string }
  | { status: "missing"; target: string };

const MD_EXT_RE = /\.(?:md|markdown)$/i;

function stripExt(s: string): string {
  return s.replace(MD_EXT_RE, "");
}

function dirOf(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx === -1 ? "" : relPath.slice(0, idx);
}

/** Normalize a wikilink target for matching: trim, drop leading "./",
 *  collapse "\" to "/", strip a trailing .md/.markdown, lowercase. */
export function normalizeTarget(target: string): string {
  return stripExt(
    target.trim().replace(/\\/g, "/").replace(/^\.\//, ""),
  ).toLowerCase();
}

export function buildResolveMaps(notes: NoteIndexEntry[]): ResolveMaps {
  const byRelPath = new Map<string, string>();
  const byBasename = new Map<string, string[]>();
  const relByPath = new Map<string, string>();
  for (const note of notes) {
    const relNoExt = stripExt(note.relPath).toLowerCase();
    byRelPath.set(relNoExt, note.path);
    relByPath.set(note.path, note.relPath);
    const base = stripExt(note.name).toLowerCase();
    const list = byBasename.get(base) ?? [];
    list.push(note.path);
    byBasename.set(base, list);
  }
  for (const list of byBasename.values()) list.sort();
  return { byRelPath, byBasename, relByPath };
}

/**
 * Resolve a wikilink `target` against the vault.
 * - targets containing "/" match by rel-path
 * - bare targets match by basename; ties prefer the same folder as the
 *   source note, else the first (sorted) candidate
 */
export function resolveWikiLink(
  target: string,
  fromRelPath: string,
  maps: ResolveMaps,
): ResolveResult {
  const norm = normalizeTarget(target);
  if (!norm) return { status: "missing", target };

  if (norm.includes("/")) {
    const hit = maps.byRelPath.get(norm);
    return hit ? { status: "resolved", path: hit } : { status: "missing", target };
  }

  const candidates = maps.byBasename.get(norm);
  if (!candidates || candidates.length === 0) {
    return { status: "missing", target };
  }
  if (candidates.length === 1) {
    return { status: "resolved", path: candidates[0] };
  }
  const fromDir = dirOf(fromRelPath);
  const sameFolder = candidates.find((p) => dirOf(maps.relByPath.get(p) ?? "") === fromDir);
  return { status: "resolved", path: sameFolder ?? candidates[0] };
}
