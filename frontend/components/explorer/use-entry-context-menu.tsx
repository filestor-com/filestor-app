"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useExplorerStore, type ExplorerDialog } from "@/lib/store";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, canManageRoots, effectiveWorkspaceRole } from "@/lib/permissions";
import { useRoots, useFiles } from "@/lib/hooks";
import { isViewable } from "./dialogs/file-viewer-dialog";
import { contentUrl } from "@/lib/api";
import type { StorageRoot } from "@/lib/api";
import { assetMarkdown } from "@/lib/notes/assets";
import { copyTextToClipboard } from "@/lib/notes/clipboard";
import { buildWikiLinkInsert } from "@/lib/notes/path";
import { ContextMenu, useContextMenu } from "@/components/ui/menu";
import { renderContextMenuItems, type ContextMenuEntry as MenuItem } from "./context-menu-items";
import type { ExplorerOpenOptions, FileEntry } from "./types";
import { useClipboardTransfer } from "./use-clipboard-transfer";
import { useShareEntry } from "@/components/share/use-share-entry";
import { useExplorerNavigation } from "./use-explorer-location";
import { useShallow } from "zustand/react/shallow";

const NO_SELECTED_PATHS: string[] = [];

function selectionHasDirectory(
  selectedPaths: string[],
  entry: FileEntry,
  listing: FileEntry[] | undefined,
): boolean {
  return selectedPaths.some((path) => {
    if (path === entry.path) return entry.type === "directory";
    const hit = listing?.find((e) => e.path === path);
    return hit?.type === "directory";
  });
}

/**
 * Per-entry context menu for the explorer content views. Returns an
 * `onContextMenu` handler (a right-click opens it at the pointer) and an
 * `onKeyDown` handler (Shift+F10 or the ContextMenu key opens it below the
 * focused element) to attach to the entry element, and a `menu` node to
 * render next to it: a `ContextMenu` (docs/design/ui-refresh.md § 3.5, § 6).
 * Items adapt to the user's role, whether the clipboard has paths, and
 * whether the entry is a directory.
 *
 * `detached` is for an entry outside Explorer's listing (the sidebar tree):
 * its menu is the entry's own, independent of the content selection — it
 * never reads or writes it — and its dialogs open in Explorer in the folder
 * that lists the entry, under `rootId`, the volume it was chosen in.
 */
export function useEntryContextMenu(
  entry: FileEntry,
  onOpen: (entry: FileEntry, options?: ExplorerOpenOptions) => void,
  { rootId, detached = false, onHandOff }: { rootId?: string; detached?: boolean; onHandOff?: () => void } = {},
) {
  // Told whenever a command hands off to Explorer (a dialog, or New in a
  // folder), whether or not the URL changes: the drawer closes on it.
  const handOff = useRef(onHandOff);
  handOff.current = onHandOff;
  const role = effectiveWorkspaceRole(useAppSession());
  const {
    clipboard,
    currentRootId,
    currentPath,
    sortField,
    sortOrder,
    selectedPaths,
    setClipboard,
    setSelectedPaths,
    setNotice,
  } = useExplorerStore(useShallow((state) => ({
    clipboard: state.clipboard,
    currentRootId: state.currentRootId,
    currentPath: state.currentPath,
    sortField: state.sortField,
    sortOrder: state.sortOrder,
    // Unselected rows share a stable empty value. A selection change now
    // updates only the rows that enter/leave (or participate in) selection.
    selectedPaths: !detached && state.selectedPaths.includes(entry.path)
      ? state.selectedPaths
      : NO_SELECTED_PATHS,
    setClipboard: state.setClipboard,
    setSelectedPaths: state.setSelectedPaths,
    setNotice: state.setNotice,
  })));
  const { data: roots } = useRoots();
  // Explorer's listing serves only a content-selection menu; a detached
  // (tree) menu never joins the selection, so it never observes it — a tree
  // of folders is not one listing observer per row.
  const { data: listing } = useFiles(detached ? null : currentPath, currentRootId, sortField, sortOrder);
  const { pasteInto, isPending: pastePending } = useClipboardTransfer();
  // Folder changes go through the URL, and a dialog chosen from another page
  // (the sidebar tree in Settings) opens in Explorer (§ 4.2).
  const { open: openFolder, openDialogFor } = useExplorerNavigation();
  const dialogFor = useCallback(
    (paths: string[], dialog: ExplorerDialog) => {
      handOff.current?.();
      openDialogFor(paths, dialog, rootId, { inPlace: !detached });
    },
    [openDialogFor, rootId, detached],
  );
  const newIn = useCallback((path: string, dialog: ExplorerDialog) => {
    handOff.current?.();
    openFolder(path, rootId, { dialog });
  }, [openFolder, rootId]);

  const canEdit = canEditFiles(role);
  const canManageAccess = canManageRoots(role);
  const rootPath = useMemo(() => {
    return matchingRootPath(roots ?? [], rootId ?? currentRootId, entry.path);
  }, [entry.path, rootId, currentRootId, roots]);

  // Opening on an unselected entry selects it alone, as before. It opens
  // only when it has items: an unselected entry always has some (its own
  // menu), a selected one has what the current items say — a viewer's
  // multi-selection has none, so the browser keeps its menu.
  const itemCount = useRef(0);
  const contextMenu = useContextMenu(
    () => {
      if (!detached && !useExplorerStore.getState().selectedPaths.includes(entry.path)) setSelectedPaths([entry.path]);
    },
    () => itemCount.current > 0 || detached || !useExplorerStore.getState().selectedPaths.includes(entry.path),
  );
  // A viewer's own active links on this file (only looked up while the
  // menu is open), so they can end them from the Share & publish dialog.
  const canShareOwnLink = useShareEntry(contextMenu.anchor && entry.type !== "directory" ? entry.path : null).canShare;

  const items: MenuItem[] = useMemo(() => {
    const multiSelected = selectedPaths.length > 1 && selectedPaths.includes(entry.path);
    if (multiSelected) {
      const result: MenuItem[] = [];

      if (canEdit) {
        result.push({
          label: "Attach to note…",
          onClick: () => {
            if (selectionHasDirectory(selectedPaths, entry, listing)) {
              setNotice("Select files to attach (folders can’t be attached).");
              return;
            }
            const rootList = roots ?? [];
            const firstRoot = matchingRootPath(rootList, currentRootId, selectedPaths[0] ?? entry.path);
            if (
              selectedPaths.some(
                (p) => matchingRootPath(rootList, currentRootId, p) !== firstRoot,
              )
            ) {
              setNotice("Attach files from one location at a time.");
              return;
            }
            dialogFor(selectedPaths, "attachToNote");
          },
        });
        result.push({ label: "---", separator: true });
        result.push({ label: "Cut selected", onClick: () => setClipboard("cut", selectedPaths) });
        result.push({ label: "Copy selected", onClick: () => setClipboard("copy", selectedPaths) });
        result.push({ label: "Move selected to...", onClick: () => dialogFor(selectedPaths, "moveTo") });
        result.push({ label: "Copy selected to...", onClick: () => dialogFor(selectedPaths, "copyTo") });
        result.push({
          label: "Delete selected",
          danger: true,
          onClick: () => {
            dialogFor(selectedPaths, "delete");
          },
        });
      }

      return result;
    }

    if (entry.type === "directory") {
      const result: MenuItem[] = [
        {
          label: "Expand",
          onClick: () => {
            if (!detached) setSelectedPaths([entry.path]);
            onOpen(entry);
          },
        },
      ];

      if (canEdit) {
        result.push({
          label: "New",
          children: [
            {
              label: "Folder",
              onClick: () => {
                newIn(entry.path, "newFolder");
              },
            },
            {
              label: "Text File",
              onClick: () => {
                newIn(entry.path, "newFile");
              },
            },
          ],
        });

        result.push({ label: "---", separator: true });
        result.push({ label: "Cut", onClick: () => setClipboard("cut", [entry.path]) });
        result.push({ label: "Copy", onClick: () => setClipboard("copy", [entry.path]) });
        result.push({
          label: "Move to...",
          onClick: () => {
            dialogFor([entry.path], "moveTo");
          },
        });
        result.push({
          label: "Copy to...",
          onClick: () => {
            dialogFor([entry.path], "copyTo");
          },
        });
        result.push({
          label: "Paste",
          disabled: pastePending || !clipboard.operation || clipboard.paths.length === 0,
          onClick: () => {
            void pasteInto(entry.path);
          },
        });
        result.push({
          label: "Rename",
          onClick: () => {
            dialogFor([entry.path], "rename");
          },
        });
        result.push({
          label: "Delete",
          danger: true,
          onClick: () => {
            dialogFor([entry.path], "delete");
          },
        });
      }

      if (canManageAccess) {
        result.push({ label: "---", separator: true });
        result.push({
          label: "Access",
          onClick: () => {
            dialogFor([entry.path], "access");
          },
        });
      }

      result.push({ label: "---", separator: true });
      result.push({
        label: "Details",
        onClick: () => {
          dialogFor([entry.path], "details");
        },
      });

      return result;
    }

    const previewable = isViewable(entry.mimeType ?? null);
    const lowerName = entry.name.toLowerCase();
    const editableTextFile = lowerName.endsWith(".txt") || lowerName.endsWith(".md");
    const result: MenuItem[] = [
      {
        label: "Preview",
        disabled: !previewable,
        onClick: () => {
          setSelectedPaths([entry.path]);
          onOpen(entry);
        },
      },
      {
        label: "Download",
        onClick: () => downloadFile(entry.path, entry.name),
      },
      {
        label: "Copy as link",
        onClick: () => copyTextToClipboard(markdownLinkForEntry(entry, rootPath)),
      },
    ];

    if (canEdit) {
      result.push({
        label: "Attach to note…",
        onClick: () => {
          dialogFor([entry.path], "attachToNote");
        },
      });
      result.push({ label: "---", separator: true });
      if (editableTextFile) {
        result.push({
          label: "Edit",
          onClick: () => {
            setSelectedPaths([entry.path]);
            onOpen(entry, { edit: true });
          },
        });
      }
      result.push({
        label: "Rename",
        onClick: () => {
          dialogFor([entry.path], "rename");
        },
      });
      result.push({ label: "Cut", onClick: () => setClipboard("cut", [entry.path]) });
      result.push({ label: "Copy", onClick: () => setClipboard("copy", [entry.path]) });
      result.push({
        label: "Move to...",
        onClick: () => {
          dialogFor([entry.path], "moveTo");
        },
      });
      result.push({
        label: "Copy to...",
        onClick: () => {
          dialogFor([entry.path], "copyTo");
        },
      });
      result.push({
        label: "Delete",
        danger: true,
        onClick: () => {
          dialogFor([entry.path], "delete");
        },
      });
      // The Share & publish dialog: creating needs write access (the
      // backend's canWriteFiles); R2/S3-only support is shown there.
      result.push({
        label: "Share link",
        onClick: () => {
          dialogFor([entry.path], "share");
        },
      });
    } else if (canShareOwnLink) {
      // Someone who can't write still ends their own links (§ 5.6).
      result.push({
        label: "Share link",
        onClick: () => {
          dialogFor([entry.path], "share");
        },
      });
    }

    if (canManageAccess) {
      result.push({ label: "---", separator: true });
      result.push({
        label: "Access",
        onClick: () => {
          dialogFor([entry.path], "access");
        },
      });
    }

    result.push({ label: "---", separator: true });
    result.push({
      label: "Version history",
      onClick: () => {
        dialogFor([entry.path], "versions");
      },
    });
    result.push({
      label: "Details",
      onClick: () => {
        dialogFor([entry.path], "details");
      },
    });

    return result;
  }, [entry, rootPath, canEdit, canManageAccess, canShareOwnLink, clipboard, selectedPaths, pasteInto, pastePending, onOpen, setClipboard, setSelectedPaths, setNotice, dialogFor, newIn, detached, roots, currentRootId, listing]);

  itemCount.current = items.length;
  // Its items all went while open (a selection or role change): close it,
  // rather than keep an empty menu that would reappear at a stale place.
  const { anchor, close } = contextMenu;
  useEffect(() => {
    if (anchor && items.length === 0) close();
  }, [anchor, items.length, close]);

  const menu = contextMenu.anchor && items.length > 0 ? (
    <ContextMenu anchor={contextMenu.anchor} onClose={contextMenu.close} label={`Context menu for ${entry.name}`}>
      {renderContextMenuItems(items)}
    </ContextMenu>
  ) : null;

  return { onContextMenu: contextMenu.onContextMenu, onKeyDown: contextMenu.onKeyDown, menu };
}

// Trigger a save-as via a synthesized anchor click. Top-level navigation
// follows the backend's 302→presigned-URL fast path with no CORS hop.
function downloadFile(path: string, name: string): void {
  const a = document.createElement("a");
  a.href = contentUrl(path);
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const MARKDOWN_EXT = /\.(md|markdown)$/i;

function containsPath(rootPath: string, path: string): boolean {
  const root = rootPath.replace(/\/$/, "");
  return path === root || path.startsWith(`${root}/`);
}

function matchingRootPath(roots: StorageRoot[], currentRootId: string | null, path: string): string | null {
  const current = roots.find((root) => root.id === currentRootId);
  if (current && containsPath(current.path, path)) return current.path;
  return roots
    .filter((root) => containsPath(root.path, path))
    .sort((a, b) => b.path.length - a.path.length)[0]?.path ?? null;
}

function rootRelativePath(path: string, rootPath: string | null): string | null {
  if (!rootPath) return null;
  const root = rootPath.replace(/\/$/, "");
  if (path === root) return "";
  const prefix = `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

export function markdownLinkForEntry(entry: FileEntry, rootPath: string | null): string {
  const relPath = rootRelativePath(entry.path, rootPath) || entry.name;
  if (MARKDOWN_EXT.test(entry.name)) {
    const title = entry.name.replace(MARKDOWN_EXT, "");
    return `[[${buildWikiLinkInsert(relPath, title)}]]`;
  }
  return assetMarkdown(entry.name, contentUrl(entry.path), false);
}
