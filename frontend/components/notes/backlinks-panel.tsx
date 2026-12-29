"use client";

import { useMemo } from "react";
import { backlinksFor, type NoteGraph } from "@/lib/notes/graph";
import { cx, focusRing } from "@/components/ui/styles";

export interface BacklinksPanelProps {
  activeTabPath: string | null;
  graph: NoteGraph | null;
  onOpenPath: (path: string) => void;
}

export function BacklinksPanel({ activeTabPath, graph, onOpenPath }: BacklinksPanelProps) {
  const titleByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of graph?.nodes ?? []) map.set(node.path, node.title);
    return map;
  }, [graph]);

  const backlinks = useMemo(
    () => (activeTabPath && graph ? backlinksFor(activeTabPath, graph) : []),
    [activeTabPath, graph],
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto p-2">
        {!activeTabPath ? (
          <div className="px-1 text-sm text-text-muted">Open a note.</div>
        ) : backlinks.length === 0 ? (
          <div className="px-1 text-sm text-text-muted">No backlinks.</div>
        ) : (
          backlinks.map((path) => (
            <button
              key={path}
              type="button"
              onClick={() => onOpenPath(path)}
              className={cx(
                "block w-full truncate rounded px-2 py-1 text-left text-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary max-md:min-h-11",
                focusRing,
                "focus-visible:outline-offset-[-2px]",
              )}
            >
              {titleByPath.get(path) ?? path}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
