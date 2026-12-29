// Builds a folder/file tree from a vault's note rel-paths. Pure + testable.
import type { NoteIndexEntry } from "./types";

export interface TreeFile {
  type: "file";
  name: string;
  path: string;
  relPath: string;
  title: string;
}

export interface TreeFolder {
  type: "folder";
  name: string;
  relPath: string;
  children: TreeNode[];
}

export type TreeNode = TreeFile | TreeFolder;

function sortNodes(nodes: TreeNode[]): void {
  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    const an = a.type === "folder" ? a.name : a.title;
    const bn = b.type === "folder" ? b.name : b.title;
    return an.localeCompare(bn, undefined, { sensitivity: "base" });
  });
  for (const node of nodes) {
    if (node.type === "folder") sortNodes(node.children);
  }
}

/**
 * Builds the vault tree from notes and (optionally) an explicit folder list.
 * `folders` carries root-relative directory paths — including EMPTY ones the
 * notes alone can't reveal — so the sidebar renders Obsidian-style empty
 * folders. Folders implied by note paths and by the explicit list are merged
 * (deduped by path), and intermediate segments are created as needed.
 */
export function buildNoteTree(notes: NoteIndexEntry[], folders: string[] = []): TreeNode[] {
  const root: TreeFolder = { type: "folder", name: "", relPath: "", children: [] };

  // Walk/create the folder chain for the given path segments, returning the
  // deepest TreeFolder. An empty segment list resolves to root. Takes parsed
  // segments (not a string) so note paths don't get join-then-resplit.
  const ensureFolder = (parts: string[]): TreeFolder => {
    let folder = root;
    for (const segment of parts) {
      const childRel = folder.relPath ? `${folder.relPath}/${segment}` : segment;
      let child = folder.children.find(
        (n): n is TreeFolder => n.type === "folder" && n.name === segment,
      );
      if (!child) {
        child = { type: "folder", name: segment, relPath: childRel, children: [] };
        folder.children.push(child);
      }
      folder = child;
    }
    return folder;
  };

  // Seed explicit folders first so empty ones exist even without any notes.
  for (const rel of folders) ensureFolder(rel.split("/").filter(Boolean));

  for (const note of notes) {
    const parts = note.relPath.split("/").filter(Boolean);
    const parent = ensureFolder(parts.slice(0, -1));
    parent.children.push({
      type: "file",
      name: note.name,
      path: note.path,
      relPath: note.relPath,
      title: note.title,
    });
  }

  sortNodes(root.children);
  return root.children;
}
