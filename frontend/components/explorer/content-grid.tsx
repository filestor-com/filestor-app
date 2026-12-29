"use client";

import { memo, useCallback, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { FileIcon } from "./file-icon";
import { useExplorerStore } from "@/lib/store";
import { entryClasses, entryNameClasses, GRID_LAYOUT, GRID_PREVIEW } from "./entry-styles";
import { useEntryContextMenu } from "./use-entry-context-menu";
import { SelectionCheckbox } from "./selection-checkbox";
import { useExplorerDragDrop } from "./use-drag-drop";
import { useGalleryThumbnails } from "./use-gallery-thumbnails";
import { useNearViewport } from "./use-near-viewport";
import { openOnEnter } from "./entry-keys";
import type { ExplorerOpenOptions, FileEntry } from "./types";

const GridItem = memo(function GridItem({
  entry,
  allPaths,
  onOpen,
  thumbnail,
  track,
}: {
  entry: FileEntry;
  allPaths: string[];
  onOpen: (entry: FileEntry, options?: ExplorerOpenOptions) => void;
  /** The image's object URL, once its thumbnail is loaded. */
  thumbnail: string | undefined;
  /** Reports the card's element for the near-viewport check. */
  track: (path: string, element: Element | null) => void;
}) {
  // React can detach and replay refs on mount. Keep the callback stable
  // for this card across visibility updates and unrelated renders.
  const register = useCallback((element: Element | null) => track(entry.path, element), [entry.path, track]);
  const selected = useExplorerStore((state) => state.selectedPaths.includes(entry.path));
  const { toggleSelection, selectRange } = useExplorerStore(useShallow((state) => ({
    toggleSelection: state.toggleSelection,
    selectRange: state.selectRange,
  })));
  const { onContextMenu, onKeyDown: onMenuKeyDown, menu } = useEntryContextMenu(entry, onOpen);
  const dragDrop = useExplorerDragDrop(entry.type === "directory" ? entry.path : null);
  // A thumbnail the browser cannot decode falls back to the icon.
  const [broken, setBroken] = useState<string | null>(null);
  const image = thumbnail && thumbnail !== broken ? thumbnail : null;

  return (
    <>
      <div
        ref={register}
        data-entry-path={entry.path}
        data-selected={selected ? "true" : undefined}
        onContextMenu={onContextMenu}
        onKeyDown={onMenuKeyDown}
        draggable={dragDrop.canDrag}
        onDragStart={(event) => dragDrop.onEntryDragStart(event, entry.path)}
        {...(entry.type === "directory" ? dragDrop.dropHandlers : {})}
        className={entryClasses("grid", selected, dragDrop.dragOver)}
      >
        <SelectionCheckbox
          checked={selected}
          label={`Select ${entry.name}`}
          onChange={() => toggleSelection(entry.path, true)}
          className="absolute left-1.5 top-1.5 z-10"
        />
        <button
          type="button"
          onClick={(e) => {
            if (e.shiftKey) {
              selectRange(entry.path, allPaths);
            } else {
              toggleSelection(entry.path, e.ctrlKey || e.metaKey);
            }
          }}
          onDoubleClick={() => onOpen(entry)}
          data-entry-name=""
          onKeyDown={(event) => openOnEnter(event, () => onOpen(entry))}
          className={entryNameClasses.grid}
        >
          <span className={GRID_PREVIEW}>
            {image ? (
              // The name is the card's text, so the image itself is decorative.
              <img src={image} alt="" className="h-full w-full object-cover" onError={() => setBroken(image)} />
            ) : (
              <FileIcon
                type={entry.type}
                mimeType={entry.mimeType}
                size={40}
                className={selected ? "text-text-on-selected" : undefined}
              />
            )}
          </span>
          <span className={`w-full truncate text-center text-meta ${selected ? "" : "text-text-primary"}`}>{entry.name}</span>
        </button>
      </div>
      {menu}
    </>
  );
});

/**
 * The Gallery view (docs/design/ui-refresh.md § 5.2): cards with icons,
 * and thumbnails for small PNG, JPEG and WebP images as they come near the
 * viewport (Appendix A, Thumbnails; `useGalleryThumbnails` owns the
 * fetching, limits and object-URL lifecycle).
 */
export function ContentGrid({ files, onOpen }: { files: FileEntry[]; onOpen: (entry: FileEntry, options?: ExplorerOpenOptions) => void }) {
  const allPaths = useMemo(() => files.map((file) => file.path), [files]);
  const container = useRef<HTMLDivElement | null>(null);
  const { near, track } = useNearViewport(container);
  const thumbnails = useGalleryThumbnails(files, near);
  return (
    <div ref={container} className={GRID_LAYOUT}>
      {files.map((entry) => (
        <GridItem
          key={entry.path}
          entry={entry}
          allPaths={allPaths}
          onOpen={onOpen}
          thumbnail={thumbnails.get(entry.path)}
          track={track}
        />
      ))}
    </div>
  );
}
