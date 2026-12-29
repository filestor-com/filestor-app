"use client";

import { useEffect, useState } from "react";
import { ArrowRightLeft, Copy, CopyPlus, Download, Link2, NotebookPen, Scissors, Trash2, X } from "lucide-react";
import { contentUrl } from "@/lib/api";
import { useExplorerStore } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { FileEntry } from "./types";
import { SELECTION_BAR } from "./entry-styles";
import { useBulkDelete } from "./use-bulk-delete";
import { focusAfterRemoval, type Removal } from "./entry-focus";
import { useShareEntry } from "@/components/share/use-share-entry";
import { useShallow } from "zustand/react/shallow";

/**
 * The selection bar (docs/design/ui-refresh.md § 5.2): "N selected", then
 * Download, Copy, Cut, Move to, Copy to, Delete, Share (one file) and Attach
 * to note, and Clear (also Esc). It sits at the top of the folder's
 * scrolling region while one or more entries are selected.
 *
 * The ViewModel owns deletion, partial failures and cache refresh. This
 * component renders selection actions and the confirmation dialog, and
 * after a delete hands focus to the entry that took the deleted ones' place.
 *
 * `canEdit` is the effective workspace role's edit permission
 * (docs/design/role-resolved-least-privilege.md). Without it the bar offers
 * only Download and Clear, plus Share on a viewer's own links (§ 5.2), and an
 * open delete confirmation closes.
 */
export function BulkSelectionToolbar({ entries = [], canEdit }: { entries?: FileEntry[]; canEdit: boolean }) {
  const { selectedPaths, clearSelection, setClipboard, setDialog } = useExplorerStore(useShallow((state) => ({
    selectedPaths: state.selectedPaths,
    clearSelection: state.clearSelection,
    setClipboard: state.setClipboard,
    setDialog: state.setDialog,
  })));
  const [confirming, setConfirming] = useState(false);
  /** The confirmed delete, for the focus once its dialog closes. */
  const [removal, setRemoval] = useState<Removal | null>(null);
  const { deleting, errors, clearErrors, deletePaths } = useBulkDelete(selectedPaths, {
    onFullSuccess: () => setConfirming(false),
    onDeleted: (deleted) => setRemoval((current) => current && { ...current, removed: deleted }),
  });
  const selectedEntries = entries.filter((entry) => selectedPaths.includes(entry.path));
  const allFiles = selectedEntries.length === selectedPaths.length && selectedEntries.every((entry) => entry.type === "file");
  // Share (§ 5.2): one selected file — for editors, or for someone who can't
  // write but has their own active links on it (to end them).
  const singleFile = selectedEntries.length === 1 && selectedPaths.length === 1 && selectedEntries[0].type === "file"
    ? selectedEntries[0].path
    : null;
  const { canShare: canShareFile } = useShareEntry(singleFile);
  const canShare = singleFile !== null && canShareFile;
  // A delete already sent keeps its dialog until it finishes, to report the
  // outcome; a question not yet answered closes with the permission.
  useEffect(() => {
    if (!canEdit && !deleting) setConfirming(false);
  }, [canEdit, deleting]);

  const count = selectedPaths.length;
  const dialog = (
    <Dialog
      open={confirming && (canEdit || deleting)}
      onClose={() => {
        if (!deleting) {
          setConfirming(false);
          clearErrors();
        }
      }}
      restoreFocus
      onAfterClose={() => {
        // The bar left with the selection: focus goes to the entry that
        // follows the deleted ones, else the one before, else the folder.
        if (removal) focusAfterRemoval(removal);
        setRemoval(null);
      }}
      title={`Delete ${count} item${count === 1 ? "" : "s"}?`}
    >
      <div className="flex flex-col gap-4">
        {errors.length === 0 ? (
          <p className="text-sm text-text-secondary">
            This action cannot be undone. The selected files and folders will be permanently removed from your workspace.
          </p>
        ) : (
          <div className="rounded-[var(--radius-input)] border border-danger bg-danger/10 px-3 py-2 text-sm text-text-primary">
            <p className="font-medium">
              {errors.length} item{errors.length === 1 ? "" : "s"} couldn't be deleted:
            </p>
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs">
              {errors.slice(0, 10).map((e) => (
                <li key={e.path}>
                  <span className="font-mono">{e.path}</span> — {e.error}
                </li>
              ))}
              {errors.length > 10 && (
                <li className="text-text-muted">…and {errors.length - 10} more</li>
              )}
            </ul>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            onClick={() => {
              setConfirming(false);
              clearErrors();
            }}
            disabled={deleting}
          >
            {errors.length > 0 ? "Close" : "Cancel"}
          </Button>
          {errors.length === 0 && (
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                // The folder's order now, before a refetch drops the rows.
                setRemoval({ order: [...useExplorerStore.getState().visiblePaths], removed: [] });
                void deletePaths();
              }}
              disabled={deleting}
            >
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );

  const handleDownloadSelected = () => {
    if (!allFiles) return;
    for (const path of selectedEntries.map((entry) => entry.path)) {
      const a = document.createElement("a");
      a.href = contentUrl(path);
      a.download = path.split("/").pop() ?? path;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  };

  // The question outlives the bar: a full delete empties the selection, and
  // the dialog still has to close and hand focus on — in the same place in
  // the tree, so it is not remounted on the way.
  if (count === 0 && !confirming && !removal) return null;

  return (
    <>
      {count > 0 && (
        <div
          role="toolbar"
          aria-label="Selection"
          className={`top-0 ${SELECTION_BAR}`}
        >
          <span className="mr-1 text-control font-medium text-text-primary" aria-live="polite">
            {count} selected
          </span>
          <Button variant="ghost" size="sm" onClick={handleDownloadSelected} disabled={!allFiles}>
            <Download size={14} aria-hidden="true" /> Download
          </Button>
          {canEdit && (
            <>
              <Button variant="ghost" size="sm" onClick={() => setClipboard("copy", selectedPaths)}>
                <Copy size={14} aria-hidden="true" /> Copy
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setClipboard("cut", selectedPaths)}>
                <Scissors size={14} aria-hidden="true" /> Cut
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDialog("moveTo")}>
                <ArrowRightLeft size={14} aria-hidden="true" /> Move to
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDialog("copyTo")}>
                <CopyPlus size={14} aria-hidden="true" /> Copy to
              </Button>
              <Button variant="danger" size="sm" onClick={() => setConfirming(true)}>
                <Trash2 size={14} aria-hidden="true" /> Delete
              </Button>
            </>
          )}
          {canShare && (
            <Button variant="ghost" size="sm" onClick={() => setDialog("share")}>
              <Link2 size={14} aria-hidden="true" /> Share
            </Button>
          )}
          {canEdit && (
            // Files only: a folder can't be attached.
            <Button variant="ghost" size="sm" onClick={() => setDialog("attachToNote")} disabled={!allFiles}>
              <NotebookPen size={14} aria-hidden="true" /> Attach to note
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="ghost" size="sm" onClick={clearSelection} aria-keyshortcuts="Escape" title="Clear selection (Esc)">
            <X size={14} aria-hidden="true" /> Clear
          </Button>
        </div>
      )}
      {dialog}
    </>
  );
}
