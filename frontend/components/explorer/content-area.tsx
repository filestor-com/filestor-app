"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Database } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useFiles } from "@/lib/hooks";
import { useExplorerStore } from "@/lib/store";
import { ContentGrid } from "./content-grid";
import { MoveConflicts } from "./move-conflicts";
import { ContentList } from "./content-list";
import { ContentDetails } from "./content-details";
import { BulkSelectionToolbar } from "./bulk-selection-toolbar";
import { PreviewPanel } from "./preview-panel";
import { DroppedUploadFailures } from "./upload-failures";
import { FileViewerDialog, isViewable } from "./dialogs/file-viewer-dialog";
import { useBackgroundContextMenu } from "./use-background-context-menu";
import { useExplorerDragDrop } from "./use-drag-drop";
import { useExplorerNavigation } from "./use-explorer-location";
import { useRecentItemRecorder } from "@/components/home/use-recent-items";
import { contentUrl } from "@/lib/api";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, canManageRoots, effectiveWorkspaceRole } from "@/lib/permissions";
import { ADD_STORAGE_SETTINGS_PATH } from "@/lib/settings-sections";
import type { ExplorerOpenOptions, FileEntry } from "./types";
import { useShallow } from "zustand/react/shallow";

export function ContentArea() {
  const {
    currentPath,
    viewMode,
    sortField,
    sortOrder,
    selectedPaths,
    transferFailures,
    transferFailureSource,
    notice,
    previewOpen,
    currentRootId,
    setVisiblePaths,
    clearTransferFailures,
    setNotice,
  } = useExplorerStore(useShallow((state) => ({
    currentPath: state.currentPath,
    viewMode: state.viewMode,
    sortField: state.sortField,
    sortOrder: state.sortOrder,
    selectedPaths: state.selectedPaths,
    transferFailures: state.transferFailures,
    transferFailureSource: state.transferFailureSource,
    notice: state.notice,
    previewOpen: state.previewOpen,
    currentRootId: state.currentRootId,
    setVisiblePaths: state.setVisiblePaths,
    clearTransferFailures: state.clearTransferFailures,
    setNotice: state.setNotice,
  })));
  const { data: files, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } = useFiles(currentPath, currentRootId, sortField, sortOrder);
  const role = effectiveWorkspaceRole(useAppSession());
  const canEdit = canEditFiles(role);
  const [viewerFile, setViewerFile] = useState<{ path: string; name: string; mimeType: string | null; initialEditing: boolean } | null>(null);
  const backgroundMenu = useBackgroundContextMenu();
  const dragDrop = useExplorerDragDrop(currentPath);
  const entries = useMemo<FileEntry[]>(() => files ?? [], [files]);
  const recordOpened = useRecentItemRecorder();

  const { open: openFolder } = useExplorerNavigation();
  const handleOpen = useCallback((entry: FileEntry, options: ExplorerOpenOptions = {}) => {
    // An opened file joins Home's "Jump back in"; a folder does once it is
    // the current folder (the Explorer page records that).
    if (entry.type !== "directory") recordOpened(entry.path, "file", currentRootId);
    if (entry.type === "directory") {
      // Into the folder through its URL (§ 4.2).
      openFolder(entry.path, currentRootId);
    } else if (isViewable(entry.mimeType) || options.edit) {
      const editMimeType = entry.name.toLowerCase().endsWith(".md") || entry.name.toLowerCase().endsWith(".markdown")
        ? "text/markdown"
        : "text/plain";
      setViewerFile({
        path: entry.path,
        name: entry.name,
        mimeType: options.edit && !isViewable(entry.mimeType) ? editMimeType : entry.mimeType,
        initialEditing: Boolean(options.edit),
      });
    } else {
      window.open(contentUrl(entry.path), "_blank");
    }
  }, [openFolder, currentRootId, recordOpened]);

  useEffect(() => {
    setVisiblePaths(currentPath && !isLoading ? entries.map((entry) => entry.path) : []);
    return () => setVisiblePaths([]);
  }, [currentPath, entries, isLoading, setVisiblePaths]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isInteractiveShortcutTarget(event.target)) return;
      if (event.key !== "Enter" || selectedPaths.length !== 1) return;
      const entry = entries.find((candidate) => candidate.path === selectedPaths[0]);
      if (entry) handleOpen(entry);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [entries, handleOpen, selectedPaths]);

  if (!currentPath) {
    // Empty-state copy depends on the user's role. Only admins/owners
    // can actually create roots, so the "Add storage volume" CTA would
    // be a dead-end for viewers and editors — show them a "no storage
    // yet, ask an admin" message instead.
    const canAddStorage = canManageRoots(role);
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-bg-hover text-text-muted">
          <Database size={22} />
        </div>
        {canAddStorage ? (
          <>
            <div className="flex flex-col gap-1">
              <p className="text-base font-medium text-text-primary">Add storage volume</p>
              <p className="text-sm text-text-secondary">
                Connect a Cloudflare R2 bucket, S3 bucket, or your local drives to start browsing files.
              </p>
            </div>
            <Link href={ADD_STORAGE_SETTINGS_PATH} className={buttonClasses({ variant: "primary", size: "md" })}>
              Add storage volume
            </Link>
          </>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="text-base font-medium text-text-primary">No storage volumes yet</p>
            <p className="text-sm text-text-secondary">
              Your workspace doesn't have any storage volumes connected. Ask an admin or owner to add one.
            </p>
          </div>
        )}
      </div>
    );
  }

  if (isLoading) {
    return <div className="flex flex-1 items-center justify-center text-sm text-text-muted" onContextMenu={backgroundMenu.onContextMenu}>Loading...{backgroundMenu.menu}</div>;
  }

  const list = (
    <div
      role="region"
      aria-label="Folder contents"
      // The Gallery watches its cards against this scrolling region, and
      // focus falls back to it when a delete took the focused entry.
      data-folder-scroll=""
      tabIndex={-1}
      className={`flex-1 overflow-auto outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${dragDrop.dragOver ? "bg-accent/5" : ""}`}
      onContextMenu={backgroundMenu.onContextMenu}
      onKeyDown={backgroundMenu.onKeyDown}
      {...dragDrop.dropHandlers}
    >
      <BulkSelectionToolbar entries={entries} canEdit={canEdit} />
      {viewMode === "grid" && <ContentGrid files={entries} onOpen={handleOpen} />}
      {viewMode === "list" && <ContentList files={entries} onOpen={handleOpen} />}
      {viewMode === "details" && <ContentDetails files={entries} onOpen={handleOpen} />}
      {hasNextPage && (
        <div className="flex justify-center p-3">
          <Button
            variant="secondary"
            disabled={isFetchingNextPage}
            onClick={() => { void fetchNextPage(); }}
          >
            {isFetchingNextPage ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
      {backgroundMenu.menu}
      {viewerFile && (
        <FileViewerDialog
          open={true}
          onClose={() => setViewerFile(null)}
          filePath={viewerFile.path}
          fileName={viewerFile.name}
          mimeType={viewerFile.mimeType}
          canEdit={canEdit}
          initialEditing={viewerFile.initialEditing}
        />
      )}
    </div>
  );

  // A refusal notice and the transfer-failure alert sit above the scrolling
  // list, so they show even when the folder is scrolled down to where the
  // action was chosen. The wrapper is always there, so a banner coming or
  // going never remounts the list (or resets its scroll position). The
  // preview panel sits beside it and opens entries the way the list does.
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {notice && (
          <ErrorBanner className="m-3 mb-0 shrink-0" onDismiss={() => setNotice(null)}>{notice}</ErrorBanner>
        )}
        {transferFailures.length > 0 && (
          <ErrorBanner className="m-3 mb-0 shrink-0" onDismiss={clearTransferFailures}>
            {transferFailureSource === "upload" ? (
              <DroppedUploadFailures failures={transferFailures} />
            ) : (
              <>
                {transferFailures.length} item{transferFailures.length === 1 ? "" : "s"} failed. {transferFailureRetryGuidance(transferFailureSource)}
                <MoveConflicts failures={transferFailures} />
              </>
            )}
          </ErrorBanner>
        )}
        {list}
      </div>
      {previewOpen && <PreviewPanel entries={entries} onOpen={handleOpen} />}
    </div>
  );
}

function transferFailureRetryGuidance(source: "clipboard" | "drag" | null | undefined): string {
  if (source === "clipboard") return "Failed clipboard paths remain available to retry.";
  if (source === "drag") return "Drag the failed items again to retry.";
  return "Retry the failed operation.";
}

function isInteractiveShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("input, textarea, select, button, a, [role='button'], [contenteditable='true'], dialog"));
}
