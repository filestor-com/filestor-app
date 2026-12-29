// Pure helpers for moving a note/folder within a vault. No React, fully
// testable. The destination picker is derived from the already-fetched vault
// tree, so a move never needs an extra folder-listing API call.
import { buildNoteTree, type TreeNode } from "./tree";
import type { NoteIndexEntry } from "./types";

/** Parent directory of a storage path (everything before the last "/"). */
export function parentDir(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? path : path.slice(0, i);
}

/** Final path segment (note/folder name) of a storage path. */
export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Path the source will occupy once moved INTO `targetDir` (keeps its name). */
export function computeMovedPath(sourcePath: string, targetDir: string): string {
  return `${targetDir}/${basename(sourcePath)}`;
}

/**
 * Whether `sourcePath` can be moved into `targetDir`. Rejects:
 *  - an empty target,
 *  - moving an entry into itself,
 *  - moving a folder into its own descendant (would orphan the subtree),
 *  - a no-op move into the folder the entry already lives in.
 */
export function canMoveInto(sourcePath: string, targetDir: string): boolean {
  if (!targetDir) return false;
  if (targetDir === sourcePath) return false;
  if (targetDir.startsWith(`${sourcePath}/`)) return false;
  if (parentDir(sourcePath) === targetDir) return false;
  return true;
}

/**
 * Whether something already lives at `fullPath` in the vault — a note, an
 * empty/known folder, or a non-empty folder implied by a deeper note. Used to
 * warn about a potential conflict before the server checks the destination.
 * `folders` are root-relative; `notes[].path` are full storage paths.
 */
export function entryExistsAt(
  fullPath: string,
  notes: NoteIndexEntry[],
  folders: string[],
  rootPath: string,
): boolean {
  if (notes.some((n) => n.path === fullPath)) return true;
  if (folders.some((rel) => `${rootPath}/${rel}` === fullPath)) return true;
  return notes.some((n) => n.path.startsWith(`${fullPath}/`));
}

export interface DestFolder {
  /** Full storage path of the folder — the move `targetDir`. */
  fullPath: string;
  /** Display name (folder basename; the root row uses the supplied label). */
  name: string;
  /** Nesting depth for indentation (the vault root is 0). */
  depth: number;
}

/**
 * Flat, depth-ordered list of every folder a move can target, starting with the
 * vault root. Built from the in-memory note/folder tree (same source the
 * sidebar renders) — no API call. `rootLabel` names the root row.
 */
export function destinationFolders(
  rootPath: string,
  rootLabel: string,
  notes: NoteIndexEntry[],
  folders: string[] = [],
): DestFolder[] {
  const out: DestFolder[] = [{ fullPath: rootPath, name: rootLabel, depth: 0 }];
  const walk = (nodes: TreeNode[], depth: number) => {
    for (const node of nodes) {
      if (node.type !== "folder") continue;
      out.push({ fullPath: `${rootPath}/${node.relPath}`, name: node.name, depth });
      walk(node.children, depth + 1);
    }
  };
  walk(buildNoteTree(notes, folders), 1);
  return out;
}
