"use client";

import { useEffect, useCallback, useMemo } from "react";
import { useAppSession } from "@/lib/auth-client";
import { isInShellChrome } from "@/lib/keyboard";
import { canEditFiles, canManageRoots, effectiveWorkspaceRole } from "@/lib/permissions";
import { ExplorerLayout } from "@/components/explorer/explorer-layout";
import { ContentArea } from "@/components/explorer/content-area";
import { useExplorerLocationSync } from "@/components/explorer/use-explorer-location";
import { Button } from "@/components/ui/button";
import { NewEntryDialog } from "@/components/explorer/dialogs/new-entry-dialog";
import { RenameDialog } from "@/components/explorer/dialogs/rename-dialog";
import { DeleteDialog } from "@/components/explorer/dialogs/delete-dialog";
import { UploadDialog } from "@/components/explorer/dialogs/upload-dialog";
import { DetailsDialog } from "@/components/explorer/dialogs/details-dialog";
import { VersionsDialog } from "@/components/explorer/dialogs/versions-dialog";
import { RestoreDeletedDialog } from "@/components/explorer/dialogs/restore-deleted-dialog";
import { SharePublishDialog, isPublishableNote } from "@/components/share/share-publish-dialog";
import { FolderActionDialog } from "@/components/explorer/dialogs/folder-action-dialog";
import { AttachToNoteDialog } from "@/components/explorer/dialogs/attach-to-note-dialog";
import { AccessDialog } from "@/components/access-dialog";
import { useExplorerStore, type ExplorerDialog } from "@/lib/store";
import { useClipboardTransfer } from "@/components/explorer/use-clipboard-transfer";
import { useRecordOpenedItem } from "@/components/home/use-recent-items";
import { useShallow } from "zustand/react/shallow";
import type { AttachFileRef } from "@/lib/notes/attach";
import { useFiles } from "@/lib/hooks";

/** The dialogs that change files: open only while the effective workspace
 *  role may edit (docs/design/role-resolved-least-privilege.md). */
const EDIT_DIALOGS: ReadonlySet<ExplorerDialog> = new Set<ExplorerDialog>([
  "newFolder", "newFile", "upload", "rename", "delete", "moveTo", "copyTo", "attachToNote", "restoreDeleted",
]);

/** Explorer. The workspace shell around it resolves the session first and
 *  supplies the sidebar, the search palette and the page's `<main>`
 *  (docs/design/ui-refresh.md § 4.1). */
export default function ExplorerPage() {
  const role = effectiveWorkspaceRole(useAppSession());
  // The URL is the source of the folder shown (§ 4.2).
  const location = useExplorerLocationSync();
  // The folder the URL names is the one shown (or there is no volume).
  const located = location.status === "ready" || location.status === "empty";
  const {
    currentPath,
    currentRootId,
    selectedPaths,
    visiblePaths,
    clipboard,
    setClipboard,
    setSelectedPaths,
    clearSelection,
    dialog,
    setDialog,
    sortField,
    sortOrder,
  } = useExplorerStore(useShallow((state) => ({
    currentPath: state.currentPath,
    currentRootId: state.currentRootId,
    selectedPaths: state.selectedPaths,
    visiblePaths: state.visiblePaths,
    clipboard: state.clipboard,
    setClipboard: state.setClipboard,
    setSelectedPaths: state.setSelectedPaths,
    clearSelection: state.clearSelection,
    dialog: state.dialog,
    setDialog: state.setDialog,
    sortField: state.sortField,
    sortOrder: state.sortOrder,
  })));

  // The open folder joins Home's "Jump back in" (docs/design/ui-refresh.md § 5.1).
  useRecordOpenedItem(currentPath, "folder", currentRootId);
  const { pasteInto, isPending: pastePending } = useClipboardTransfer();
  const { data: listing } = useFiles(currentPath, currentRootId, sortField, sortOrder);

  const canEdit = canEditFiles(role);
  const canManageAccess = canManageRoots(role);
  // A dialog the effective role no longer allows (the role went unresolved,
  // or a demotion) is not shown in this render and is dropped from the
  // store, so its submit is unreachable and regaining the role does not
  // reopen it.
  const dialogAllowed = dialog === "access" ? canManageAccess : !EDIT_DIALOGS.has(dialog) || canEdit;
  const shownDialog = dialogAllowed ? dialog : null;
  useEffect(() => {
    if (!dialogAllowed) setDialog(null);
  }, [dialogAllowed, setDialog]);

  // Folders cannot be attached — drop any directory rows from multi-select.
  // Keep mimeType/size so extension-less images/PDFs still embed via MIME.
  const attachFiles: AttachFileRef[] = useMemo(
    () =>
      selectedPaths
        .map((path) => listing?.find((e) => e.path === path))
        .filter((e): e is NonNullable<typeof e> => !!e && e.type !== "directory")
        .map((e) => ({
          path: e.path,
          name: e.name,
          mimeType: e.mimeType,
          size: e.size,
        })),
    [selectedPaths, listing],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // The shell's sidebar is not the file list: no shortcut fires from it (§ 4.4).
      if (isInShellChrome(e.target)) return;
      // Nor from a dialog (its Escape closes only it), nor once something
      // else consumed the key (a tooltip's or a menu's Escape).
      if (e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("dialog")) return;
      // No shortcut acts on a folder the URL has moved away from.
      if (!located) return;

      // Esc clears selection — available to every role, even viewers,
      // because selecting is a read-only operation.
      if (e.key === "Escape" && selectedPaths.length > 0) {
        clearSelection();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && visiblePaths.length > 0) {
        e.preventDefault();
        setSelectedPaths(visiblePaths);
        return;
      }

      if (!canEdit) return;

      if (e.key === "F2" && selectedPaths.length === 1) {
        setDialog("rename");
      } else if (e.key === "Delete" && selectedPaths.length > 0) {
        setDialog("delete");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && selectedPaths.length > 0) {
        e.preventDefault();
        setClipboard("copy", selectedPaths);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x" && selectedPaths.length > 0) {
        e.preventDefault();
        setClipboard("cut", selectedPaths);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v" && clipboard.operation && currentPath && !pastePending) {
        e.preventDefault();
        void pasteInto(currentPath);
      }
    },
    [located, canEdit, selectedPaths, visiblePaths, clipboard, currentPath, pastePending, setClipboard, setSelectedPaths, clearSelection, pasteInto, setDialog]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  const closeDialog = () => setDialog(null);

  return (
    <ExplorerLayout located={located}>
      <div className="flex h-full">
        {location.status === "ready" || location.status === "empty" ? (
          // The folder, with its preview panel beside it.
          <ContentArea />
        ) : location.status === "lapsed" || location.status === "denied" ? (
          <div className="flex flex-1 items-center justify-center p-8 text-center">
            <p role="status" className="text-sm text-text-secondary">
              {location.status === "lapsed"
                ? "Files are unavailable until this workspace's billing is resolved."
                : "You no longer have access to this workspace's files."}
            </p>
          </div>
        ) : location.status === "error" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <p role="alert" className="text-sm text-text-secondary">Couldn&apos;t load your storage volumes.</p>
            <Button variant="secondary" size="sm" onClick={location.retry}>Retry</Button>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-sm text-text-muted">
            <p role="status">Loading…</p>
          </div>
        )}
      </div>
      {located && currentPath && (
        <>
          <NewEntryDialog
            open={shownDialog === "newFolder"}
            onClose={closeDialog}
            parentPath={currentPath}
            type="directory"
          />
          <NewEntryDialog
            open={shownDialog === "newFile"}
            onClose={closeDialog}
            parentPath={currentPath}
            type="file"
          />
          <UploadDialog open={shownDialog === "upload"} onClose={closeDialog} targetDir={currentPath} />
          <RestoreDeletedDialog open={shownDialog === "restoreDeleted"} onClose={closeDialog} folderPath={currentPath} />
        </>
      )}
      {located && selectedPaths.length === 1 && (
        <>
          <RenameDialog open={shownDialog === "rename"} onClose={closeDialog} filePath={selectedPaths[0]} />
          <DetailsDialog open={dialog === "details"} onClose={closeDialog} filePath={selectedPaths[0]} />
          <VersionsDialog open={dialog === "versions"} onClose={closeDialog} filePath={selectedPaths[0] ?? null} />
          <SharePublishDialog
            open={dialog === "share"}
            onClose={closeDialog}
            path={selectedPaths[0] ?? null}
            note={isPublishableNote(selectedPaths[0])}
          />
          {canManageAccess && (
            <AccessDialog
              open={shownDialog === "access"}
              onClose={closeDialog}
              path={selectedPaths[0] ?? null}
              label={selectedPaths[0]?.slice(selectedPaths[0].lastIndexOf("/") + 1) ?? null}
            />
          )}
        </>
      )}
      {/* Mounted while the folder is shown, not only while something is
          selected: a full delete empties the selection, and the dialog
          still closes and hands focus to the entry in the deleted ones'
          place. */}
      {located && (
        <DeleteDialog open={shownDialog === "delete" && selectedPaths.length > 0} onClose={closeDialog} paths={selectedPaths} />
      )}
      {located && selectedPaths.length > 0 && (
        <>
          <FolderActionDialog open={shownDialog === "moveTo"} onClose={closeDialog} action="move" paths={selectedPaths} />
          <FolderActionDialog open={shownDialog === "copyTo"} onClose={closeDialog} action="copy" paths={selectedPaths} />
        </>
      )}
      {located && shownDialog === "attachToNote" && attachFiles.length > 0 && (
        <AttachToNoteDialog open onClose={closeDialog} files={attachFiles} />
      )}
    </ExplorerLayout>
  );
}
