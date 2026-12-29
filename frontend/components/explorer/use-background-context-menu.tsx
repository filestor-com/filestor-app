"use client";

import { useMemo } from "react";
import { useExplorerStore } from "@/lib/store";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, effectiveWorkspaceRole } from "@/lib/permissions";
import { ContextMenu, useContextMenu } from "@/components/ui/menu";
import { renderContextMenuItems, type ContextMenuEntry } from "./context-menu-items";
import { useClipboardTransfer } from "./use-clipboard-transfer";
import { useRoots } from "@/lib/hooks";
import { useShallow } from "zustand/react/shallow";

/**
 * The folder background's context menu: a right-click on empty space in the
 * folder, or Shift+F10 / the ContextMenu key from a control in it that has
 * no menu of its own (an entry's own menu handles the key first). It is a
 * `ContextMenu` (docs/design/ui-refresh.md § 3.5, § 6).
 */
export function useBackgroundContextMenu() {
  const role = effectiveWorkspaceRole(useAppSession());
  const {
    clipboard,
    clearSelection,
    currentPath,
    currentRootId,
    setDialog,
  } = useExplorerStore(useShallow((state) => ({
    clipboard: state.clipboard,
    clearSelection: state.clearSelection,
    currentPath: state.currentPath,
    currentRootId: state.currentRootId,
    setDialog: state.setDialog,
  })));
  const { data: roots } = useRoots();
  // Only S3 volumes keep versions (R2 has no bucket versioning, agents keep
  // none), read from the volume's provider so no versioning state is
  // requested — the preview panel's Versions rule (FIX-16).
  const keepsVersions = currentRootId !== null &&
    roots?.find((root) => root.id === currentRootId)?.provider === "s3";
  const { pasteInto, isPending: pastePending } = useClipboardTransfer();
  const canEdit = canEditFiles(role);
  const contextMenu = useContextMenu();

  const items: ContextMenuEntry[] = useMemo(() => {
    const result: ContextMenuEntry[] = [
      {
        label: "Clear selection",
        onClick: clearSelection,
      },
    ];

    if (canEdit && currentPath) {
      result.push({ label: "---", separator: true });
      result.push({ label: "New folder", onClick: () => setDialog("newFolder") });
      result.push({ label: "New text file", onClick: () => setDialog("newFile") });
      result.push({ label: "Upload files", onClick: () => setDialog("upload") });
      result.push({
        label: "Paste",
        disabled: pastePending || !clipboard.operation || clipboard.paths.length === 0,
        onClick: () => {
          void pasteInto(currentPath);
        },
      });
      if (keepsVersions) {
        result.push({ label: "---", separator: true });
        result.push({ label: "Restore a deleted file…", onClick: () => setDialog("restoreDeleted") });
      }
    }

    return result;
  }, [canEdit, clearSelection, clipboard, currentPath, keepsVersions, pasteInto, pastePending, setDialog]);

  const menu = contextMenu.anchor ? (
    <ContextMenu anchor={contextMenu.anchor} onClose={contextMenu.close} label="Explorer context menu">
      {renderContextMenuItems(items)}
    </ContextMenu>
  ) : null;

  return { onContextMenu: contextMenu.onContextMenu, onKeyDown: contextMenu.onKeyDown, menu };
}
