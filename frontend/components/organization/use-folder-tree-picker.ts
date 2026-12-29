"use client";

import { useEffect, useState } from "react";
import type { StorageRoot } from "@/lib/api";
import { useFileActions } from "@/lib/hooks";

export interface TreeNode {
  /** Full logical path (with the root's scheme prefix) — used to fetch children. */
  fullPath: string;
  /** Relative-to-root path (what gets stored in the ACL). */
  relativePath: string;
  name: string;
}

export function useFolderTreePicker(root: StorageRoot) {
  const fileActions = useFileActions();
  // Map fullPath → { loading, children?, error? }. Children are only present
  // once a folder has been expanded at least once.
  const [nodeState, setNodeState] = useState<Record<string, { loading: boolean; children?: TreeNode[]; error?: string }>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Load the root's immediate children on mount.
  useEffect(() => {
    void fetchChildren(root.path, "");
    setExpanded((prev) => ({ ...prev, [root.path]: true }));
    // We only want this to run when `root.id` changes, not when state setters do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root.id]);

  async function fetchChildren(fullPath: string, _relativePrefix: string): Promise<void> {
    setNodeState((prev) => ({ ...prev, [fullPath]: { loading: true, children: prev[fullPath]?.children } }));
    try {
      const entries: Array<{ name: string; path: string; type: string }> = await fileActions.list(
        fullPath,
        "name",
        "asc",
      );
      const folders = entries.filter((e) => e.type === "directory");
      const children: TreeNode[] = folders.map((e) => {
        const relativePath = stripRootPrefix(e.path, root.path);
        return { fullPath: e.path, relativePath, name: e.name };
      });
      setNodeState((prev) => ({ ...prev, [fullPath]: { loading: false, children } }));
    } catch (err) {
      setNodeState((prev) => ({
        ...prev,
        [fullPath]: {
          loading: false,
          children: prev[fullPath]?.children,
          error: (err as Error).message ?? "Failed to list folders",
        },
      }));
    }
  }

  async function toggleExpand(node: TreeNode): Promise<void> {
    const isOpen = expanded[node.fullPath];
    setExpanded((prev) => ({ ...prev, [node.fullPath]: !isOpen }));
    if (!isOpen && !nodeState[node.fullPath]?.children) {
      await fetchChildren(node.fullPath, node.relativePath);
    }
  }

  return { nodeState, expanded, toggleExpand };
}

/**
 * Returns the part of `fullPath` that comes after the root's logical path
 * prefix, stripped of leading slashes — the format stored in `group_acl.path`.
 */
function stripRootPrefix(fullPath: string, rootPath: string): string {
  if (fullPath === rootPath) return "";
  const prefix = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
  if (fullPath.startsWith(prefix)) {
    return fullPath.slice(prefix.length);
  }
  // Defensive: shouldn't happen for entries returned by listing the root.
  return fullPath;
}
