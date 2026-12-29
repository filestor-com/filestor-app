"use client";

import { ChevronDown, ChevronRight, Folder, FolderOpen, Loader2 } from "lucide-react";
import type { StorageRoot } from "@/lib/api";
import { useFolderTreePicker, type TreeNode } from "./use-folder-tree-picker";

interface FolderTreePickerProps {
  root: StorageRoot;
  /** Currently-selected path RELATIVE to the root (`""` = whole root). */
  value: string;
  onChange: (relativePath: string) => void;
}

/**
 * Tree-style folder picker for a single storage root. Lazily lists children
 * of each expanded folder via `GET /api/files`. Returns a path relative to
 * the root so it can be stored directly in `group_acl.path`.
 */
export function FolderTreePicker({ root, value, onChange }: FolderTreePickerProps) {
  const { nodeState, expanded, toggleExpand } = useFolderTreePicker(root);

  function renderNode(node: TreeNode, depth: number): React.ReactElement {
    const isOpen = !!expanded[node.fullPath];
    const meta = nodeState[node.fullPath];
    const isSelected = value === node.relativePath;
    const hasChildren = (meta?.children?.length ?? 0) > 0;
    return (
      <div key={node.fullPath}>
        <div
          className={`flex items-center gap-1.5 rounded px-1 py-0.5 text-xs ${
            isSelected ? "bg-blue-50 text-blue-900" : "text-text-primary hover:bg-bg-hover"
          }`}
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
        >
          <button
            type="button"
            onClick={() => { void toggleExpand(node); }}
            aria-label={isOpen ? `Collapse ${node.name}` : `Expand ${node.name}`}
            className="flex h-4 w-4 items-center justify-center text-text-muted hover:text-text-primary"
          >
            {meta?.loading && !meta.children
              ? <Loader2 size={10} className="animate-spin" />
              : isOpen ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
          </button>
          <button
            type="button"
            onClick={() => onChange(node.relativePath)}
            className="flex flex-1 items-center gap-1.5 truncate text-left"
          >
            {isOpen ? <FolderOpen size={12} /> : <Folder size={12} />}
            <span className="truncate">{node.name}</span>
          </button>
        </div>
        {isOpen && (
          <>
            {meta?.loading && !meta.children && (
              <div
                className="px-1 py-0.5 text-xs text-text-muted"
                style={{ paddingLeft: `${(depth + 1) * 14 + 6}px` }}
              >
                Loading…
              </div>
            )}
            {meta?.error && !hasChildren && (
              <div
                className="px-1 py-0.5 text-xs text-danger"
                style={{ paddingLeft: `${(depth + 1) * 14 + 6}px` }}
              >
                {meta.error}
              </div>
            )}
            {hasChildren && meta?.children?.length === 0 && (
              <div
                className="px-1 py-0.5 text-xs text-text-muted"
                style={{ paddingLeft: `${(depth + 1) * 14 + 6}px` }}
              >
                (no sub-folders)
              </div>
            )}
            {meta?.children?.map((c) => renderNode(c, depth + 1))}
          </>
        )}
      </div>
    );
  }

  const rootMeta = nodeState[root.path];
  const rootChildren = rootMeta?.children;

  return (
    <div className="max-h-72 overflow-auto rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary p-2">
      {/* Whole-root sentinel */}
      <button
        type="button"
        onClick={() => onChange("")}
        className={`flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-xs ${
          value === "" ? "bg-blue-50 text-blue-900" : "text-text-primary hover:bg-bg-hover"
        }`}
      >
        <FolderOpen size={12} />
        <span className="truncate font-medium">{root.name}</span>
        <span className="ml-1 text-text-muted">· whole root</span>
      </button>

      {rootMeta?.loading && !rootChildren && (
        <div className="mt-1 px-1.5 py-1 text-xs text-text-muted">Loading folders…</div>
      )}
      {rootMeta?.error && !rootChildren && (
        <div className="mt-1 px-1.5 py-1 text-xs text-danger">{rootMeta.error}</div>
      )}
      {rootChildren?.length === 0 && (
        <div className="mt-1 px-1.5 py-1 text-xs text-text-muted">(no sub-folders)</div>
      )}
      {rootChildren?.map((c) => renderNode(c, 1))}
    </div>
  );
}
