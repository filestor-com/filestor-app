"use client";

import { useMemo, type ReactNode } from "react";
import { Calendar, Copy, Download, KanbanSquare, PenLine } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/styles";
import { noteCrumbs, type NoteSaveStatus } from "@/lib/notes/note-header";
import type { StorageRoot } from "@/lib/api";
import { SidePanelToggle } from "./note-header";

export type TypedNoteKind = "board" | "drawing" | "calendar";

/** The sidebar's kind icons (`sidebar-notes.tsx`). */
const KIND_ICON = { board: KanbanSquare, drawing: PenLine, calendar: Calendar } as const;

export interface NoteKindHeaderProps {
  kind: TypedNoteKind;
  /** The note's title: the page's `<h1>`. */
  title: string;
  /** The note's path, for the breadcrumb. */
  path: string;
  /** The vault the note is in; null while unknown (no breadcrumb then). */
  vault: Pick<StorageRoot, "id" | "name" | "path"> | null;
  saveStatus: NoteSaveStatus;
  /** Take out a draft the note can no longer save (a downgrade, or access
   *  lost while open): Copy unsaved text, or for a drawing Download unsaved
   *  drawing. Null when there is none. */
  unsaved: { mode: "copy" | "download"; onTake: () => void } | null;
  /** The meta line ("2 columns · 5 cards"). */
  meta?: ReactNode;
  /** The view's own controls (drawing tools, month navigation). */
  toolbar?: ReactNode;
  /** The note tabs' side-panel toggle (§ 5.3); null where there is none. */
  sidePanel?: { open: boolean; onToggle: () => void } | null;
  /** The note's own commands beside the save state (a board note's Copy
   *  into Board). */
  commands?: ReactNode;
}

/**
 * The header of a board, drawing or event calendar note
 * (docs/design/ui-refresh.md § 4.3, § 5.4), on the shared `PageHeader` as
 * the Note page's is: the breadcrumb (vault › folders › note) with the save
 * state, the unsaved draft's way out and the side-panel toggle. The last
 * crumb holds the kind icon and heading where focus lands after navigation
 * (§ 6). The meta line and toolbar follow. Values come from the note's view and
 * its ViewModel.
 */
export function NoteKindHeader({
  kind, title, path, vault, saveStatus, unsaved, meta, toolbar, sidePanel = null, commands,
}: NoteKindHeaderProps) {
  const crumbs = useMemo(() => (vault ? noteCrumbs(vault, path) : []), [vault, path]);
  const Icon = KIND_ICON[kind];
  return (
    <PageHeader
      className="shrink-0 border-b border-border-subtle bg-bg-primary px-6 pb-3 pt-4 max-md:px-4"
      crumbs={crumbs}
      actions={
        <>
          {/* Always rendered, so a change of state is announced (§ 6). */}
          <span
            role="status"
            className={cx("text-meta", saveStatus.tone === "danger" ? "text-danger" : "text-text-muted")}
          >
            {saveStatus.label}
          </span>
          {unsaved && (
            <Button variant="secondary" size="sm" onClick={unsaved.onTake}>
              {unsaved.mode === "copy" ? (
                <>
                  <Copy size={14} aria-hidden="true" />
                  Copy unsaved text
                </>
              ) : (
                <>
                  <Download size={14} aria-hidden="true" />
                  Download unsaved drawing
                </>
              )}
            </Button>
          )}
          {commands}
          {sidePanel && <SidePanelToggle open={sidePanel.open} onToggle={sidePanel.onToggle} />}
        </>
      }
      icon={<Icon size={22} />}
      title={title}
      meta={meta}
      toolbar={toolbar}
    />
  );
}
