"use client";

import { useState, type DragEvent } from "react";
import { useAppSession } from "@/lib/auth-client";
import { useTransferEntries, useUploadFiles } from "@/lib/hooks";
import { canEditFiles, effectiveWorkspaceRole } from "@/lib/permissions";
import { useExplorerStore } from "@/lib/store";
import { identityTicket } from "@/lib/identity-epoch";
import { useShallow } from "zustand/react/shallow";

const EXPLORER_PATHS_MIME = "application/x-filestor-paths";

export function useExplorerDragDrop(targetDir: string | null) {
  const [dragOver, setDragOver] = useState(false);
  // Writes wait for the live workspace role: Better Auth's base role can read
  // `admin` for someone who is not one here (MED-765).
  const canEdit = canEditFiles(effectiveWorkspaceRole(useAppSession()));
  const { setSelectedPaths, setTransferFailures } = useExplorerStore(useShallow((state) => ({
    setSelectedPaths: state.setSelectedPaths,
    setTransferFailures: state.setTransferFailures,
  })));
  const transferEntries = useTransferEntries();
  const uploadFiles = useUploadFiles();

  function onEntryDragStart(event: DragEvent<HTMLElement>, entryPath: string): void {
    if (!canEdit) return;
    const selectedPaths = useExplorerStore.getState().selectedPaths;
    const paths = selectedPaths.includes(entryPath) ? selectedPaths : [entryPath];
    if (!selectedPaths.includes(entryPath)) setSelectedPaths(paths);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(EXPLORER_PATHS_MIME, JSON.stringify(paths));
    event.dataTransfer.setData("text/plain", paths.join("\n"));
  }

  function canAccept(event: DragEvent<HTMLElement>): boolean {
    if (!canEdit || !targetDir) return false;
    return event.dataTransfer.types.includes(EXPLORER_PATHS_MIME) || event.dataTransfer.types.includes("Files");
  }

  function onDragOver(event: DragEvent<HTMLElement>): void {
    if (!canAccept(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = event.dataTransfer.types.includes("Files") ? "copy" : "move";
    setDragOver(true);
  }

  function onDragLeave(event: DragEvent<HTMLElement>): void {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragOver(false);
  }

  function onDrop(event: DragEvent<HTMLElement>): void {
    if (!canAccept(event) || !targetDir) return;
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);

    // A drop's outcome belongs to the identity it was made under.
    const ticket = identityTicket();
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) {
      void uploadFiles.mutateAsync({ targetDir, files })
        .then((failures) => { if (ticket.current()) setTransferFailures(failures, "upload"); });
      return;
    }

    const paths = parseDraggedPaths(event.dataTransfer.getData(EXPLORER_PATHS_MIME));
    const movable = paths.filter((path) => !(
        path === targetDir ||
        targetDir.startsWith(`${path}/`) ||
        parentPath(path) === targetDir
      ));
    if (movable.length > 0) {
      void transferEntries.mutateAsync({ operation: "cut", paths: movable, targetDir })
        .then((result) => { if (ticket.current()) setTransferFailures(result.failures, "drag"); });
    }
  }

  return {
    canDrag: canEdit,
    dragOver,
    onEntryDragStart,
    dropHandlers: {
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}

function parentPath(path: string): string | null {
  const index = path.lastIndexOf("/");
  if (index <= 0) return null;
  return path.slice(0, index);
}

function parseDraggedPaths(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((path): path is string => typeof path === "string") : [];
  } catch {
    return [];
  }
}
