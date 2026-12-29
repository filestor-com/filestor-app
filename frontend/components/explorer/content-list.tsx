"use client";

import { memo, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { FileIcon } from "./file-icon";
import { useExplorerStore } from "@/lib/store";
import { useEntryContextMenu } from "./use-entry-context-menu";
import { SelectionCheckbox } from "./selection-checkbox";
import { useExplorerDragDrop } from "./use-drag-drop";
import { openOnEnter } from "./entry-keys";
import { entryClasses, entryNameClasses, LIST_LAYOUT } from "./entry-styles";
import type { ExplorerOpenOptions, FileEntry } from "./types";

const ListItem = memo(function ListItem({
  entry,
  allPaths,
  onOpen,
}: {
  entry: FileEntry;
  allPaths: string[];
  onOpen: (entry: FileEntry, options?: ExplorerOpenOptions) => void;
}) {
  const selected = useExplorerStore((state) => state.selectedPaths.includes(entry.path));
  const { toggleSelection, selectRange } = useExplorerStore(useShallow((state) => ({
    toggleSelection: state.toggleSelection,
    selectRange: state.selectRange,
  })));
  const { onContextMenu, onKeyDown: onMenuKeyDown, menu } = useEntryContextMenu(entry, onOpen);
  const dragDrop = useExplorerDragDrop(entry.type === "directory" ? entry.path : null);

  return (
    <>
      <div
        data-entry-path={entry.path}
        data-selected={selected ? "true" : undefined}
        onContextMenu={onContextMenu}
        onKeyDown={onMenuKeyDown}
        draggable={dragDrop.canDrag}
        onDragStart={(event) => dragDrop.onEntryDragStart(event, entry.path)}
        {...(entry.type === "directory" ? dragDrop.dropHandlers : {})}
        className={entryClasses("list", selected, dragDrop.dragOver)}
      >
        <SelectionCheckbox
          checked={selected}
          label={`Select ${entry.name}`}
          onChange={() => toggleSelection(entry.path, true)}
        />
        <button
          onClick={(e) => {
            // Modifier semantics match Finder/Explorer:
            //   - Plain click → single-select
            //   - Cmd/Ctrl-click → toggle this entry in/out of selection
            //   - Shift-click → select range from anchor (last single-click) to this
            if (e.shiftKey) {
              selectRange(entry.path, allPaths);
            } else {
              toggleSelection(entry.path, e.ctrlKey || e.metaKey);
            }
          }}
          onDoubleClick={() => onOpen(entry)}
          data-entry-name=""
          onKeyDown={(event) => openOnEnter(event, () => onOpen(entry))}
          className={entryNameClasses.list}
        >
          <FileIcon
            type={entry.type}
            mimeType={entry.mimeType}
            size={16}
            className={selected ? "text-text-on-selected" : undefined}
          />
          <span className={`truncate text-sm ${selected ? "" : "text-text-primary"}`}>{entry.name}</span>
        </button>
      </div>
      {menu}
    </>
  );
});

export function ContentList({ files, onOpen }: { files: FileEntry[]; onOpen: (entry: FileEntry, options?: ExplorerOpenOptions) => void }) {
  const allPaths = useMemo(() => files.map((file) => file.path), [files]);
  return (
    <div className={LIST_LAYOUT}>
      {files.map((entry) => (
        <ListItem key={entry.path} entry={entry} allPaths={allPaths} onOpen={onOpen} />
      ))}
    </div>
  );
}
