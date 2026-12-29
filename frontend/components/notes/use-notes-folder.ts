"use client";

import type { StorageRoot } from "@/lib/api";
import { useMemo } from "react";
import { buildNoteTree, type TreeNode } from "@/lib/notes/tree";
import { notesHref } from "@/lib/notes/location";
import type { DirectoryEntry } from "@/components/explorer/use-linked-directory";
import type { NotesGraphResponse } from "@/lib/notes/types";

/** Resolve URL segments only through the readable index. A missing folder
 *  must never fall back to the vault or expose an unchecked path. */
export function useNotesFolder(root: StorageRoot, folder: string, flat: boolean, index?: NotesGraphResponse) {
  const { id: rootId, path } = root;
  return useMemo(() => {
    if (!index || index.rootId !== rootId) return null;
    let rows = buildNoteTree(index.notes, index.folders);
    const ancestors: { name: string; href: string }[] = [];
    const rel = folder ? folder.split("/") : [];
    let directory = "";
    for (const segment of rel) {
      const entry = rows.find((node) => node.type === "folder" && node.name === segment);
      if (!entry || entry.type !== "folder") return null;
      directory = entry.relPath;
      ancestors.push({ name: entry.name, href: notesHref(rootId, { folder: entry.relPath, flat }) });
      rows = entry.children;
    }

    const items: TreeNode[] = [];
    function collect(nodes: TreeNode[]) {
      for (const node of nodes) {
        if (flat && node.type === "folder") collect(node.children);
        else items.push(node);
      }
    }
    collect(rows);
    const metadata = new Map(index.notes.map((note) => [note.path, note]));
    return {
      parentPath: directory ? `${path.endsWith("/") ? path : path + "/"}${directory}` : path,
      ancestors,
      items: items.map((node): DirectoryEntry => {
        if (node.type === "folder") {
          return { name: node.name, type: "Folder", href: notesHref(rootId, { folder: node.relPath }) };
        }
        const note = metadata.get(node.path);
        return {
          name: node.title,
          type: "Note",
          href: notesHref(rootId, { path: node.path }),
          detail: flat ? node.relPath.slice(folder ? folder.length + 1 : 0) : undefined,
          size: note?.size,
          modified: note?.modifiedAt,
        };
      }),
      truncated: index.truncated,
    };
  }, [rootId, path, folder, flat, index]);
}
