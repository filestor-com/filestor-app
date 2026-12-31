"use client";

import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleDot, Copy, Layers3, Lock, SquareKanban, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/styles";
import { copyToClipboard } from "@/lib/clipboard";
import { entryRange, toggleEntry, type ExplorerSelection } from "@/lib/explorer-selection";
import { formatDateTime, formatSize } from "@/lib/format";
import { useExplorerStore, type SortOrder } from "@/lib/store";
import { DirectoryTable, type DirectoryColumn } from "./directory-table";
import { entryClasses, entryNameClasses, GRID_LAYOUT, GRID_PREVIEW, LIST_LAYOUT, SELECTION_BAR } from "./entry-styles";
import { FileIcon } from "./file-icon";
import { SelectionCheckbox } from "./selection-checkbox";
import type { DirectoryEntry, DirectoryField } from "./use-linked-directory";

const EMPTY: ExplorerSelection = { selectedPaths: [], selectionAnchor: null };

function SelectionBar({ paths, clear }: { paths: string[]; clear: () => void }) {
  const [message, setMessage] = useState("");
  const copy = async () => {
    const urls = paths.map((path) => new URL(path, window.location.origin).href);
    const copied = await copyToClipboard(urls.join("\n"));
    setMessage(copied ? "Copied" : "Couldn’t copy links");
  };
  return (
    <div role="toolbar" aria-label="Selection" className={cx("bottom-0", SELECTION_BAR)}>
      <span className="mr-1 text-control font-medium text-text-primary" aria-live="polite">{paths.length} selected</span>
      <Button variant="ghost" size="sm" onClick={copy}><Copy size={14} /> Copy links</Button>
      <Button variant="ghost" size="sm" onClick={clear}><X size={14} /> Clear</Button>
      <span role="status" className="text-control">{message}</span>
    </div>
  );
}

function AccessBadge({ access }: Pick<DirectoryEntry, "access">) {
  return access === "Restricted" ? <Badge><Lock size={12} aria-hidden="true" /> Restricted</Badge> : null;
}

export function DirectoryEntries({ label, rows, columns, sortField, sortOrder, onSort }: {
  label: string;
  rows: readonly DirectoryEntry[];
  columns: readonly DirectoryColumn<DirectoryField>[];
  sortField: DirectoryField;
  sortOrder: SortOrder;
  onSort: (field: DirectoryField) => void;
}) {
  const router = useRouter();
  const mode = useExplorerStore((state) => state.viewMode);
  const [selection, setSelection] = useState(EMPTY);
  const touch = useRef(false);
  const paths = useMemo(() => rows.map((row) => row.href), [rows]);
  const selected = useMemo(() => new Set(selection.selectedPaths), [selection]);
  const visible = paths.filter((path) => selected.has(path));
  const clear = () => setSelection(EMPTY);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") clear();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      setSelection({ selectedPaths: paths, selectionAnchor: paths[0] });
    }
  };

  const render = (row: DirectoryEntry) => {
    const { href, name, type, key, detail, access, archived } = row;
    const checked = selected.has(href);
    const grid = mode === "grid";
    const table = mode === "details";
    const toggle = () => setSelection(toggleEntry(selection, href, true));
    const select = (event: MouseEvent) => {
      event.preventDefault();
      setSelection(event.shiftKey ? entryRange(selection, href, paths)
        : toggleEntry(selection, href, event.ctrlKey || event.metaKey));
    };
    const open = () => router.push(href);
    const props = {
      className: entryClasses(mode, checked),
      "data-selected": checked ? "true" : undefined,
      onDoubleClick: open,
      onClick: select,
    };
    const checkbox = (
      <SelectionCheckbox checked={checked} label={`Select ${name}${detail ? " " + detail : ""}`} onChange={toggle}
        className={grid ? "absolute left-1.5 top-1.5 z-10" : undefined} />
    );
    const DatabaseIcon = type === "Board" ? SquareKanban : type === "Issue database" ? CircleDot : type === "Agent Context" ? Layers3 : null;
    const icon = DatabaseIcon
      ? <DatabaseIcon size={grid ? 40 : 16} className="shrink-0" aria-hidden="true" />
      : <FileIcon type={type === "Folder" ? "directory" : "file"} mimeType="text/markdown" size={grid ? 40 : 16}
          className={cx("shrink-0", checked && "text-text-on-selected")} />;
    const link = (
      <Link
        href={href}
        prefetch={false}
        className={entryNameClasses[mode]}
        aria-label={[name, detail, key, access === "Restricted" && access, archived && "Archived"].filter(Boolean).join(" ")}
        onPointerDown={(event) => { touch.current = event.pointerType === "touch"; }}
        onClick={(event) => {
          // Next handles keyboard/assistive activation and taps. Mouse selection
          // must prevent the link's own navigation before it reaches the row.
          event.stopPropagation();
          if (event.detail && !touch.current) select(event);
        }}
        onKeyDown={(event) => {
          if (event.key === " ") { event.preventDefault(); toggle(); }
        }}
      >
        {grid ? <span className={GRID_PREVIEW}>{icon}</span> : icon}
        <span className={cx("min-w-0", grid ? "w-full text-center text-meta" : "text-sm", !checked && "text-text-primary")}>
          <span className="block truncate">{name}</span>
          {detail && <span className="block truncate text-meta opacity-80">{detail}</span>}
          {key && !table && <span className="block truncate text-meta">{key}</span>}
          {access === "Restricted" && <span className={table ? "md:hidden" : undefined}><AccessBadge access={access} /></span>}
          {archived && <Badge>Archived</Badge>}
        </span>
      </Link>
    );
    if (!table) return <li key={href} {...props}>{checkbox}{link}</li>;
    const secondary = checked ? "" : "text-text-secondary";
    return (
      <tr key={href} {...props}>
        <td className="w-10 py-1 pl-4 pr-1 max-md:pl-2">{checkbox}</td>
        <td className="max-w-0 px-2 py-1">{link}</td>
        {type === "Agent Context" ? <td className={cx("truncate px-2 py-1 max-md:hidden", secondary)}>{type}</td> : DatabaseIcon ? (
          <>
            <td className={cx("truncate px-2 py-1", secondary)}>{key}</td>
            <td className={cx("px-2 py-1 max-md:hidden", secondary)}>
              {access === "Restricted" ? <AccessBadge access={access} /> : access}
            </td>
          </>
        ) : (
          <>
            <td className={cx("px-2 py-1 max-md:hidden", secondary)}>{type}</td>
            <td className={cx("whitespace-nowrap px-2 py-1 text-right", secondary)}>{row.size == null ? "—" : formatSize(row.size)}</td>
          </>
        )}
        {type !== "Agent Context" && <td className={cx("whitespace-nowrap px-2 py-1 max-md:hidden", secondary)}>{formatDateTime(row.modified)}</td>}
      </tr>
    );
  };

  return (
    <div role="region" aria-label={label} onKeyDown={onKeyDown}>
      {mode === "details" ? (
        <DirectoryTable label={label} columns={columns} sortField={sortField} sortOrder={sortOrder} onSort={onSort}>
          {rows.map(render)}
        </DirectoryTable>
      ) : (
        <ul className={mode === "grid" ? GRID_LAYOUT : LIST_LAYOUT}>{rows.map(render)}</ul>
      )}
      {visible.length > 0 && <SelectionBar key={JSON.stringify(visible)} paths={visible} clear={clear} />}
    </div>
  );
}
