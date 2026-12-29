"use client";

import { memo, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { DirectoryTable, FILE_COLUMNS } from "./directory-table";
import { FileIcon } from "./file-icon";
import { useExplorerStore } from "@/lib/store";
import { friendlyKind } from "@/lib/file-kind";
import { formatDateTime, formatSize } from "@/lib/format";
import { entryClasses, entryNameClasses } from "./entry-styles";
import { useEntryContextMenu } from "./use-entry-context-menu";
import { SelectionCheckbox } from "./selection-checkbox";
import { useExplorerDragDrop } from "./use-drag-drop";
import { useOwnLinksByPath, type OwnLinks } from "./use-own-links-by-path";
import { openOnEnter } from "./entry-keys";
import type { ExplorerOpenOptions, FileEntry } from "./types";

type SortField = "name" | "size" | "modified" | "type";

/** "1 link", "2 links", "Published", "1 link · Published". */
function ownLinksLabel(own: OwnLinks | undefined): string {
  if (!own) return "";
  const parts: string[] = [];
  if (own.links > 0) parts.push(`${own.links} link${own.links === 1 ? "" : "s"}`);
  if (own.published) parts.push("Published");
  return parts.join(" · ");
}

const DetailsRow = memo(function DetailsRow({
  entry,
  allPaths,
  onOpen,
  showShared,
  shared,
}: {
  entry: FileEntry;
  allPaths: string[];
  onOpen: (entry: FileEntry, options?: ExplorerOpenOptions) => void;
  showShared: boolean;
  shared: string;
}) {
  const selected = useExplorerStore((state) => state.selectedPaths.includes(entry.path));
  const { toggleSelection, selectRange } = useExplorerStore(useShallow((state) => ({
    toggleSelection: state.toggleSelection,
    selectRange: state.selectRange,
  })));
  const { onContextMenu, onKeyDown: onMenuKeyDown, menu } = useEntryContextMenu(entry, onOpen);
  const dragDrop = useExplorerDragDrop(entry.type === "directory" ? entry.path : null);
  const secondary = selected ? "" : "text-text-secondary";

  return (
    <>
      <tr
        data-entry-path={entry.path}
        data-selected={selected ? "true" : undefined}
        onClick={(e) => {
          if (e.shiftKey) {
            selectRange(entry.path, allPaths);
          } else {
            toggleSelection(entry.path, e.ctrlKey || e.metaKey);
          }
        }}
        onDoubleClick={() => onOpen(entry)}
        onContextMenu={onContextMenu}
        onKeyDown={onMenuKeyDown}
        draggable={dragDrop.canDrag}
        onDragStart={(event) => dragDrop.onEntryDragStart(event, entry.path)}
        {...(entry.type === "directory" ? dragDrop.dropHandlers : {})}
        className={entryClasses("details", selected, dragDrop.dragOver)}
      >
        <td className="w-10 py-1 pl-4 pr-1 max-md:pl-2">
          <SelectionCheckbox
            checked={selected}
            label={`Select ${entry.name}`}
            onChange={() => toggleSelection(entry.path, true)}
          />
        </td>
        <td className="max-w-0 px-2 py-1">
          {/* The name is the row's keyboard stop: Enter opens the entry, and
              Space or a click selects it, as a click on the row does. */}
          <button
            type="button"
            data-entry-name=""
            onKeyDown={(event) => openOnEnter(event, () => onOpen(entry))}
            className={entryNameClasses.details}
          >
            <FileIcon
              type={entry.type}
              mimeType={entry.mimeType}
              size={16}
              className={selected ? "text-text-on-selected" : undefined}
            />
            <span className={`truncate ${selected ? "" : "text-text-primary"}`}>{entry.name}</span>
          </button>
        </td>
        <td className={`whitespace-nowrap px-2 py-1 max-md:hidden ${secondary}`}>{friendlyKind(entry)}</td>
        <td className={`whitespace-nowrap px-2 py-1 text-right ${secondary}`}>
          {entry.type === "file" ? formatSize(entry.size) : "—"}
        </td>
        <td className={`whitespace-nowrap px-2 py-1 max-md:hidden ${secondary}`}>{formatDateTime(entry.modifiedAt)}</td>
        {showShared && <td className={`whitespace-nowrap py-1 pl-2 pr-4 max-sm:hidden ${secondary}`}>{shared}</td>}
      </tr>
      {menu && (
        <tr>
          <td colSpan={showShared ? 6 : 5} className="p-0">
            {menu}
          </td>
        </tr>
      )}
    </>
  );
});

/**
 * The Table view (docs/design/ui-refresh.md § 5.2): Name, Kind (a readable
 * label, `friendlyKind`), Size, Modified, and a Shared column with the
 * user's own active links when they have any. Each column header sorts by
 * its field; below 768 px only Name and Size remain.
 */
export function ContentDetails({ files, onOpen }: { files: FileEntry[]; onOpen: (entry: FileEntry, options?: ExplorerOpenOptions) => void }) {
  const { sortField, setSortField, sortOrder, setSortOrder } = useExplorerStore(useShallow((state) => ({
    sortField: state.sortField,
    setSortField: state.setSortField,
    sortOrder: state.sortOrder,
    setSortOrder: state.setSortOrder,
  })));
  const allPaths = useMemo(() => files.map((file) => file.path), [files]);
  const ownLinks = useOwnLinksByPath();

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    else { setSortField(field); setSortOrder("asc"); }
  };

  return (
    <DirectoryTable
      columns={FILE_COLUMNS}
      sortField={sortField}
      sortOrder={sortOrder}
      onSort={handleSort}
      trailing={ownLinks.show && <th className="w-36 py-1.5 pl-2 pr-4 font-medium max-sm:hidden">Shared</th>}
    >
      {files.map((entry) => (
        <DetailsRow
          key={entry.path}
          entry={entry}
          allPaths={allPaths}
          onOpen={onOpen}
          showShared={ownLinks.show}
          shared={ownLinksLabel(ownLinks.byPath.get(entry.path))}
        />
      ))}
    </DirectoryTable>
  );
}
