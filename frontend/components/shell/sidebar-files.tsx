"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import { EXPLORER_ROUTE } from "@/lib/explorer-location";
import { MoveConflicts } from "@/components/explorer/move-conflicts";
import type { StorageRoot } from "@/lib/api";
import { useExplorerStore } from "@/lib/store";
import { FileIcon } from "@/components/explorer/file-icon";
import { DroppedUploadFailures } from "@/components/explorer/upload-failures";
import { useEntryContextMenu } from "@/components/explorer/use-entry-context-menu";
import { useExplorerDragDrop } from "@/components/explorer/use-drag-drop";
import type { FileEntry } from "@/components/explorer/types";
import { cx, focusRing } from "@/components/ui/styles";
import {
  folderKey,
  useFilesSection,
  useFolderChildren,
  type VolumeAgentStatus,
  type FilesSectionModel,
} from "./use-files-section";
import { useTreeNavigation } from "./use-tree-navigation";
import { useNotesVaults } from "./use-notes-section";
import { ContextMenu, MenuItem, useContextMenu } from "@/components/ui/menu";
import { SidebarSharingGroup } from "./sidebar-sharing";
import { SidebarHeading, TreeMarker, DriveLabel, indent, rowClasses, rowState } from "./sidebar-rows";

interface TreeContextValue {
  model: FilesSectionModel;
  /** The item with the tree's one tab stop. */
  activeKey: string | null;
  /** Runs when a link in the tree is followed (the drawer closes). */
  onNavigate?: () => void;
  /** A volume's "Open as vault": it joins the sidebar's NOTES vaults and
   *  Notes shows it (§ 4.2). */
  openAsVault: (rootId: string) => void;
}

const TreeContext = createContext<TreeContextValue | null>(null);

function useTree(): TreeContextValue {
  const value = useContext(TreeContext);
  if (!value) throw new Error("Tree items must be rendered inside <SidebarFiles>.");
  return value;
}

/**
 * The sidebar's FILES section (docs/design/ui-refresh.md § 4.2, § 6): every
 * visible volume as a folder tree (WAI-ARIA tree pattern, navigation
 * flavour). Items are links to their folder's URL. One tab stop: ArrowUp /
 * ArrowDown move, Home / End go to the ends, ArrowRight expands or enters a
 * folder, ArrowLeft collapses or goes to the parent, typing a name's first
 * letters moves to it, Enter follows the link, and Shift+F10 or the
 * ContextMenu key opens a folder's context menu (as a right-click does).
 * Folders take drops for moves and uploads. The section sits in the shell's
 * chrome, so none of its keys reach Explorer's window shortcuts; the actions
 * its menu starts still open Explorer's dialogs.
 */
export function SidebarFiles({ onNavigate }: { onNavigate?: () => void }) {
  const model = useFilesSection();
  const headingId = useId();
  // A dialog opened from an item (Rename, Delete …) hands focus back to the
  // item when it closes; if the item went meanwhile, to its neighbour.
  const dialog = useExplorerStore((state) => state.dialog);
  const { transferFailures, transferFailureSource, clearTransferFailures } = useExplorerStore(useShallow((state) => ({
    transferFailures: state.transferFailures,
    transferFailureSource: state.transferFailureSource,
    clearTransferFailures: state.clearTransferFailures,
  })));
  const onExplorer = usePathname() === EXPLORER_ROUTE;
  const tree = useTreeNavigation({
    currentKey: model.currentKey,
    dialogOpen: dialog !== null,
    rendered: model.roots.length > 0,
    onToggle: (item, open) => {
      const rootId = item.dataset.rootId;
      const path = item.dataset.path;
      if (rootId && path) model.setExpanded(rootId, path, open);
    },
  });
  const { activeKey } = tree;
  // One observer for the whole tree, not one per volume row.
  const vaults = useNotesVaults();

  return (
    <section aria-labelledby={headingId} className="mt-4">
      <SidebarHeading id={headingId} section="Files" onNavigate={onNavigate} />
      <SidebarSharingGroup section="Files" onNavigate={onNavigate} />
      {transferFailures.length > 0 && !onExplorer && (
        // Explorer shows a drop's failures above its folder; elsewhere the
        // sidebar the drop was made on says so.
        <div role="alert" className="mx-2 mb-1 flex items-start gap-2 rounded-[var(--radius-button)] border border-danger/40 bg-bg-primary px-2 py-1 text-meta text-danger">
          <div className="min-w-0 flex-1">
            {transferFailureSource === "upload" ? (
              <DroppedUploadFailures failures={transferFailures} />
            ) : (
              <>
                {transferFailures.length} item{transferFailures.length === 1 ? "" : "s"} could not be moved. Try again from Explorer.
                <MoveConflicts failures={transferFailures} />
              </>
            )}
          </div>
          <button type="button" onClick={clearTransferFailures} className={cx("shrink-0 underline max-md:min-h-11", focusRing)}>Dismiss</button>
        </div>
      )}
      {model.status === "loading" && <p role="status" className="px-2 py-1 text-control text-text-muted">Loading volumes…</p>}
      {model.status === "error" && (
        <div role="alert" className="flex items-center gap-2 px-2 py-1 text-control text-text-secondary">
          <span className="min-w-0 flex-1">Couldn&apos;t load volumes.</span>
          <button type="button" onClick={model.retry} className={cx("rounded px-1 text-accent hover:underline max-md:min-h-11", focusRing)}>
            Retry
          </button>
        </div>
      )}
      {model.status === "denied" && (
        <p role="status" className="px-2 py-1 text-control text-text-muted">You no longer have access to this workspace&apos;s files.</p>
      )}
      {model.status === "lapsed" && (
        <p className="px-2 py-1 text-control text-text-muted">Files are unavailable until this workspace&apos;s billing is resolved.</p>
      )}
      {model.status === "ready" && model.roots.length === 0 && (
        <p className="px-2 py-1 text-control text-text-muted">No storage volumes yet.</p>
      )}
      {model.status === "ready" && model.roots.length > 0 && (
        <TreeContext.Provider value={{ model, activeKey, onNavigate, openAsVault: vaults.open }}>
          <ul
            ref={tree.ref}
            role="tree"
            aria-labelledby={headingId}
            className="flex flex-col gap-px"
            onKeyDown={tree.onKeyDown}
            onFocus={tree.onFocus}
            onBlur={tree.onBlur}
          >
            {model.roots.map((root, index) => (
              <FolderItem
                key={root.id}
                root={root}
                path={root.path}
                name={root.name}
                level={1}
                position={index + 1}
                setSize={model.roots.length}
              />
            ))}
          </ul>
        </TreeContext.Provider>
      )}
    </section>
  );
}

interface FolderItemProps {
  root: StorageRoot;
  path: string;
  name: string;
  level: number;
  position: number;
  setSize: number;
}

/** A volume (level 1) or a folder: a link, with its subfolders below while
 *  expanded. A folder whose listing is lost (403/404) leaves the tree. */
function FolderItem({ root, path, name, level, position, setSize }: FolderItemProps) {
  const { model, activeKey, onNavigate } = useTree();
  const isRoot = level === 1;
  const key = folderKey(root.id, path);
  const expanded = model.isExpanded(root.id, path);
  const children = useFolderChildren(expanded ? path : null, root.id);
  const current = model.currentKey === key;
  const dragDrop = useExplorerDragDrop(path);
  // A leaf once listed with no subfolders: no expand state, no chevron.
  const leaf = expanded && children.loaded && children.folders.length === 0 && !children.hasMore && !children.failed;

  // A volume whose own listing is lost folds away (its cached folders were
  // dropped) while the roots are asked again, which removes it if it went.
  const lostVolume = isRoot && children.accessLost;
  const { volumeLost } = model;
  useEffect(() => {
    if (lostVolume) volumeLost(root.id, path);
  }, [lostVolume, volumeLost, root.id, path]);

  if (!isRoot && children.accessLost) return null;

  const href = model.hrefFor(root.id, path);
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // The folder already shown: just open it in the tree.
    if (current) event.preventDefault();
    model.setExpanded(root.id, path, true);
    if (!current) onNavigate?.();
  };
  const onChevron = (event: MouseEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    model.setExpanded(root.id, path, !expanded);
  };

  return (
    <li role="none">
      <FolderLink
        root={root}
        path={path}
        name={name}
        href={href}
        isRoot={isRoot}
        treeKey={key}
        level={level}
        position={position}
        setSize={setSize}
        expanded={leaf ? undefined : expanded}
        current={current}
        tabbable={activeKey === key}
        dragOver={dragDrop.dragOver}
        dropHandlers={dragDrop.dropHandlers}
        status={isRoot ? model.agentStatus(root) : null}
        onClick={onClick}
        onChevron={onChevron}
      />
      {expanded && !leaf && (
        <ul role="group" className="flex flex-col gap-px">
          {children.folders.map((folder, index) => (
            <FolderItem
              key={folder.path}
              root={root}
              path={folder.path}
              name={folder.name}
              level={level + 1}
              position={index + 1}
              setSize={children.folders.length}
            />
          ))}
          {children.loading && (
            <li role="none" className="py-1 text-meta text-text-muted" style={indent(level)}>
              <span role="status">Loading…</span>
            </li>
          )}
          {children.hasMore && (
            <ActionItem
              treeKey={`more\u0000${key}`}
              level={level + 1}
              label={children.loadingMore ? "Loading…" : "More folders…"}
              tabbable={activeKey === `more\u0000${key}`}
              disabled={children.loadingMore}
              onActivate={children.loadMore}
            />
          )}
          {children.failed && (
            <ActionItem
              treeKey={`retry\u0000${key}`}
              level={level + 1}
              label="Couldn’t load folders. Retry"
              tabbable={activeKey === `retry\u0000${key}`}
              onActivate={children.retry}
            />
          )}
        </ul>
      )}
    </li>
  );
}

interface FolderLinkProps {
  root: StorageRoot;
  path: string;
  name: string;
  href: string;
  isRoot: boolean;
  treeKey: string;
  level: number;
  position: number;
  setSize: number;
  expanded: boolean | undefined;
  current: boolean;
  tabbable: boolean;
  dragOver: boolean;
  dropHandlers: ReturnType<typeof useExplorerDragDrop>["dropHandlers"];
  status: VolumeAgentStatus;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  onChevron: (event: MouseEvent<HTMLSpanElement>) => void;
}

/** A folder's row. Folders (not volumes) get the folder context menu. */
function FolderLink(props: FolderLinkProps) {
  return props.isRoot ? <VolumeRowWithMenu {...props} /> : <FolderRowWithMenu {...props} />;
}

/** A volume's row, with its own menu: Open as vault. Opening hands off to
 *  Notes, so the drawer closes. */
function VolumeRowWithMenu(props: FolderLinkProps) {
  const { onNavigate, openAsVault } = useTree();
  const contextMenu = useContextMenu();
  const label = `Context menu for ${props.name}`;
  return (
    <>
      <FolderRow
        {...props}
        onContextMenu={contextMenu.onContextMenu}
        onMenuKeyDown={contextMenu.onKeyDown}
      />
      {contextMenu.anchor && (
        <ContextMenu anchor={contextMenu.anchor} onClose={contextMenu.close} label={label}>
          <MenuItem
            onSelect={() => {
              onNavigate?.();
              openAsVault(props.root.id);
            }}
          >
            Open as vault
          </MenuItem>
        </ContextMenu>
      )}
    </>
  );
}

function FolderRowWithMenu(props: FolderLinkProps) {
  const { model, onNavigate } = useTree();
  // Folder rows don't carry size or dates; the menu doesn't use them.
  const entry: FileEntry = { name: props.name, path: props.path, type: "directory", size: 0, modifiedAt: 0, mimeType: null, permissions: "" };
  // Its own menu, apart from Explorer's selection, acting under this row's
  // volume (overlapping volumes resolve to the one the user chose). A
  // command that hands off to Explorer closes the drawer, even when it opens
  // in the folder already shown (no navigation to close it on).
  const { onContextMenu, onKeyDown, menu } = useEntryContextMenu(entry, () => {
    model.setExpanded(props.root.id, props.path, true);
  }, { rootId: props.root.id, detached: true, onHandOff: onNavigate });
  return (
    <>
      <FolderRow {...props} onContextMenu={onContextMenu} onMenuKeyDown={onKeyDown} />
      {menu}
    </>
  );
}

function FolderRow({
  root, path, name, href, isRoot, treeKey, level, position, setSize, expanded, current, tabbable,
  dragOver, dropHandlers, status, onClick, onChevron, onContextMenu, onMenuKeyDown,
}: FolderLinkProps & {
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
  onMenuKeyDown?: (event: KeyboardEvent<HTMLElement>) => boolean;
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      role="treeitem"
      aria-level={level}
      aria-posinset={position}
      aria-setsize={setSize}
      aria-expanded={expanded}
      aria-current={current ? "page" : undefined}
      tabIndex={tabbable ? 0 : -1}
      data-tree-key={treeKey}
      data-root-id={root.id}
      data-path={path}
      data-label={name}
      draggable={false}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onKeyDown={onMenuKeyDown}
      {...dropHandlers}
      className={cx(rowClasses, rowState(current, dragOver))}
      style={indent(level - 1)}
    >
      <TreeMarker expanded={expanded} onClick={onChevron} />
      {isRoot ? <DriveLabel name={name} provider={root.provider} /> : (
        <>
          <FileIcon type="directory" isOpen={expanded === true} size={16} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{name}</span>
        </>
      )}
      {status && (
        <span className={cx("shrink-0 text-meta", status === "online" ? "text-success" : "text-text-muted")}>
          {status === "online" ? <><span aria-hidden="true">● </span>Online</> : status === "offline" ? "Offline" : "Status unavailable"}
        </span>
      )}
    </Link>
  );
}

/** A tree item that runs an action ("More folders…", Retry). */
function ActionItem({ treeKey, level, label, tabbable, disabled, onActivate }: {
  treeKey: string;
  level: number;
  label: string;
  tabbable: boolean;
  disabled?: boolean;
  onActivate: () => void;
}) {
  return (
    <li role="none">
      <div
        role="treeitem"
        aria-level={level}
        aria-disabled={disabled || undefined}
        tabIndex={tabbable ? 0 : -1}
        data-tree-key={treeKey}
        data-label={label}
        onClick={() => { if (!disabled) onActivate(); }}
        className={cx(rowClasses, "cursor-pointer text-meta text-text-muted hover:text-text-primary")}
        style={indent(level - 1)}
      >
        <TreeMarker />
        {label}
      </div>
    </li>
  );
}
