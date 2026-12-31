"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import Link from "next/link";
import { Calendar, FileText, FolderOpen, KanbanSquare, PenLine } from "lucide-react";
import type { StorageRoot } from "@/lib/api";
import { copyTextToClipboard } from "@/lib/notes/clipboard";
import { BOARD_FOLDER, CALENDAR_FOLDER, DRAWING_FOLDER } from "@/lib/notes/kind";
import { canMoveInto, parentDir } from "@/lib/notes/move";
import { buildWikiLinkInsert } from "@/lib/notes/path";
import type { TreeFile, TreeFolder, TreeNode } from "@/lib/notes/tree";
import { useNotesStore } from "@/lib/notes/store";
import { useNotesContextMenu, type NotesMenuItem } from "@/components/notes/notes-context-menu";
import { MoveDialog, type MoveTarget } from "@/components/notes/move-dialog";
import { useNoteCreation } from "@/components/notes/use-note-creation";
import { useNoteEntryActions } from "@/components/notes/use-note-entry-actions";
import { useNoteMove } from "@/components/notes/use-note-move";
import { useNotesLocationCommands } from "@/components/notes/use-notes-location";
import { FileIcon } from "@/components/explorer/file-icon";
import { AccessDialog } from "@/components/access-dialog";
import { SharePublishDialog } from "@/components/share/share-publish-dialog";
import { DecisionDialog } from "@/components/ui/decision-dialog";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { noteDestinationHint, noteNameError } from "@/lib/notes/path";
import { Menu, MenuItem } from "@/components/ui/menu";
import { cx, focusRing } from "@/components/ui/styles";
import { noteTreeKey, useNotesSection, type NotesSectionModel, type NotesVaultModel } from "./use-notes-section";
import { useTreeNavigation, type TreeNavigation } from "./use-tree-navigation";
import { SidebarSharingGroup } from "./sidebar-sharing";
import { SidebarHeading, TreeMarker, StorageRow, indent, rowClasses, rowState } from "./sidebar-rows";

// Drag payload for an in-vault move. dataTransfer values can only be READ on
// drop (not during dragover), so the type is checked for the highlight and
// the JSON payload is parsed and validated on drop.
const NOTE_MOVE_MIME = "application/x-filestor-note-move";

type CreateKind = "note" | "board" | "drawing" | "calendar" | "folder";

/** The name prompt behind each "New …" command. */
const CREATE_PROMPTS: Record<CreateKind, { title: string; label: string; initialValue: string }> = {
  note: { title: "New note", label: "New note name", initialValue: "Untitled" },
  board: { title: "New Kanban note", label: "Kanban note name", initialValue: "Untitled" },
  drawing: { title: "New drawing", label: "New drawing name", initialValue: "Untitled" },
  calendar: { title: "New calendar", label: "New calendar name", initialValue: "Untitled" },
  folder: { title: "New folder", label: "New folder name", initialValue: "" },
};

/** A note's kind icon, from its folder (`Boards/`, `Drawings/`,
 *  `Calendar/`); what it opens in is read from its content. */
function kindIcon(relPath: string) {
  const top = relPath.includes("/") ? relPath.slice(0, relPath.indexOf("/")) : "";
  const nested = relPath.split("/").length > 2;
  if (!nested && top === BOARD_FOLDER) return KanbanSquare;
  if (!nested && top === DRAWING_FOLDER) return PenLine;
  if (!nested && top === CALENDAR_FOLDER) return Calendar;
  return FileText;
}

/**
 * The sidebar's NOTES section (docs/design/ui-refresh.md § 4.2, § 6): the
 * opened vaults — "Add vault…" opens any other root as one — with the
 * current vault expanded with a tag filter and its notes as a tree (WAI-ARIA tree pattern, one tab
 * stop; `useTreeNavigation`). Notes and folders link to their URLs. Chevrons
 * expand and collapse folders. Notes and folders take drops for moves and carry their
 * context menus (Shift+F10, the ContextMenu key or a right-click): Open,
 * Copy as link, Publish to web…, Rename…, Move…, Delete and Access…; the
 * vault's menu has New…, Access…, Refresh and Remove from sidebar. The
 * section's dialogs open over whatever page shows, so its commands work
 * from any shell page. Edits wait for the live role.
 */
export function SidebarNotes({ onNavigate }: { onNavigate?: () => void }) {
  const model = useNotesSection();
  const headingId = useId();
  const contextMenu = useNotesContextMenu();
  const root = model.current;
  const rootId = root?.id ?? null;
  const journalFolder = useNotesStore((state) => state.journalFolder);

  const creation = useNoteCreation({ root, rootId, notes: [...model.notes], journalFolder, canEdit: model.canEdit });
  const entry = useNoteEntryActions(root, rootId);
  const move = useNoteMove(root, model.graph);

  // Which "New …" name prompt is open, and the other dialogs.
  const [createRequest, setCreateRequest] = useState<{ kind: CreateKind; parentPath: string } | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);
  const [accessTarget, setAccessTarget] = useState<{ path: string; label: string } | null>(null);
  const [publishPath, setPublishPath] = useState<string | null>(null);

  // Losing the edit permission in place (a demotion, the role unresolved)
  // closes the prompt and cancels a pending question, so nothing changes on
  // a stale role (docs/design/role-resolved-least-privilege.md).
  // Access to the workspace ending (the roots answer 401/402/403/404, or
  // cannot be read) does the same for every dialog: the notice replaces the
  // section, and access coming back reopens none of them.
  const shown = model.status === "ready";
  const canEdit = model.canEdit && shown;
  // An open menu holds the items built when it opened: a change of vault,
  // of edit or access authority, or of access to the workspace closes it,
  // so none of its old commands can run afterwards.
  const closeMenu = useRef(contextMenu.close);
  closeMenu.current = contextMenu.close;
  const menuScope = `${rootId ?? ""}\u0000${canEdit}\u0000${model.canManageAccess}\u0000${shown}`;
  const menuScopeSeen = useRef(menuScope);
  useEffect(() => {
    if (menuScopeSeen.current === menuScope) return;
    menuScopeSeen.current = menuScope;
    closeMenu.current();
  }, [menuScope]);
  useEffect(() => {
    if (!canEdit) {
      setCreateRequest(null);
      setMoveTarget(null);
      // Publish to web is an edit action too.
      setPublishPath(null);
    }
  }, [canEdit]);
  useEffect(() => {
    if (shown) return;
    setAccessTarget(null);
    setPublishPath(null);
  }, [shown]);
  const { decision: entryDecision, answerDecision: answerEntry } = entry;
  useEffect(() => {
    if (!canEdit && entryDecision) answerEntry(entryDecision.id, entryDecision.kind === "confirm" ? false : null);
  }, [canEdit, entryDecision, answerEntry]);
  const { decision: moveDecision, answerDecision: answerMove } = move;
  useEffect(() => {
    if (!canEdit && moveDecision) answerMove(moveDecision.id, moveDecision.kind === "confirm" ? false : null);
  }, [canEdit, moveDecision, answerMove]);
  // A vault change (Back and Forward included) closes what was asked about
  // the previous one, and cancels a rename, delete or replace question, so
  // no workflow of that vault resumes on an answer given in the next.
  const pending = useRef({ entryDecision, answerEntry, moveDecision, answerMove });
  pending.current = { entryDecision, answerEntry, moveDecision, answerMove };
  const askedFor = useRef(rootId);
  useEffect(() => {
    if (askedFor.current === rootId) return;
    askedFor.current = rootId;
    setMoveTarget(null);
    setAccessTarget(null);
    setCreateRequest(null);
    setPublishPath(null);
    const asked = pending.current;
    if (asked.entryDecision) asked.answerEntry(asked.entryDecision.id, asked.entryDecision.kind === "confirm" ? false : null);
    if (asked.moveDecision) asked.answerMove(asked.moveDecision.id, asked.moveDecision.kind === "confirm" ? false : null);
  }, [rootId]);

  const dialogOpen = createRequest !== null || moveTarget !== null || accessTarget !== null || publishPath !== null
    || (canEdit && (entryDecision !== null || moveDecision !== null));

  const tree = useTreeNavigation({
    currentKey: model.currentKey,
    dialogOpen,
    rendered: model.currentExpanded && model.tree.length > 0,
    onToggle: (item, open) => {
      const relPath = item.dataset.folder;
      if (relPath !== undefined) model.setFolderCollapsed(relPath, !open);
    },
  });

  const submitCreate = (name: string) => {
    const request = createRequest;
    setCreateRequest(null);
    if (!request || !canEdit) return;
    if (request.kind === "note") void creation.createNoteAt(request.parentPath, name);
    else if (request.kind === "folder") void creation.createFolder(request.parentPath, name);
    else void creation.createDoc(request.kind, name);
  };
  const createPrompt = CREATE_PROMPTS[createRequest?.kind ?? "note"];

  const errors = [
    { key: "creation", message: creation.error, dismiss: creation.dismissError },
    { key: "entry", message: entry.error, dismiss: entry.dismissError },
    { key: "move", message: move.error, dismiss: move.dismissError },
  ].filter((e): e is { key: string; message: string; dismiss: () => void } => Boolean(e.message));
  // As on the Notes page: the access notice replaces the section's banners.
  const { dismissError: dismissCreation } = creation;
  const { dismissError: dismissEntry } = entry;
  const { dismissError: dismissMove } = move;
  useEffect(() => {
    if (shown) return;
    dismissCreation();
    dismissEntry();
    dismissMove();
  }, [shown, dismissCreation, dismissEntry, dismissMove]);

  const createItems = (parentPath: string): NotesMenuItem[] => !canEdit ? [] : [
    { label: "New note…", onClick: () => setCreateRequest({ kind: "note", parentPath }) },
    { label: "New Kanban note (Markdown)…", onClick: () => setCreateRequest({ kind: "board", parentPath: "" }) },
    { label: "New drawing…", onClick: () => setCreateRequest({ kind: "drawing", parentPath: "" }) },
    { label: "New calendar…", onClick: () => setCreateRequest({ kind: "calendar", parentPath: "" }) },
    { label: "New folder…", onClick: () => setCreateRequest({ kind: "folder", parentPath }) },
  ];

  return (
    <section aria-labelledby={headingId} className="mt-4">
      <SidebarHeading id={headingId} section="Notes" onNavigate={onNavigate} />
      <SidebarSharingGroup section="Notes" onNavigate={onNavigate} />
      {shown && errors.map((error) => (
        <div key={error.key} role="alert" className="mx-2 mb-1 flex items-start gap-2 rounded-[var(--radius-button)] border border-danger/40 bg-bg-primary px-2 py-1 text-meta text-danger">
          <span className="min-w-0 flex-1">{error.message}</span>
          <button type="button" onClick={error.dismiss} className={cx("shrink-0 underline max-md:min-h-11", focusRing)}>Dismiss</button>
        </div>
      ))}
      {model.status === "loading" && <p role="status" className="px-2 py-1 text-control text-text-muted">Loading vaults…</p>}
      {model.status === "error" && (
        <div role="alert" className="flex items-center gap-2 px-2 py-1 text-control text-text-secondary">
          <span className="min-w-0 flex-1">Couldn&apos;t load vaults.</span>
          <button type="button" onClick={model.retry} className={cx("rounded px-1 text-accent hover:underline max-md:min-h-11", focusRing)}>Retry</button>
        </div>
      )}
      {model.status === "denied" && (
        <p role="status" className="px-2 py-1 text-control text-text-muted">You no longer have access to this workspace&apos;s notes.</p>
      )}
      {model.status === "lapsed" && (
        <p className="px-2 py-1 text-control text-text-muted">Notes are unavailable until this workspace&apos;s billing is resolved.</p>
      )}
      {model.status === "ready" && (
        <>
          <ul className="flex flex-col gap-px">
            {model.vaults.map((vault) => (
              <VaultItem
                key={vault.root.id}
                vault={vault}
                model={model}
                tree={tree}
                onNavigate={onNavigate}
                contextMenu={contextMenu}
                createItems={createItems}
                onCreate={setCreateRequest}
                onRename={entry.renameEntry}
                onDelete={entry.deleteEntry}
                onMove={move.moveEntry}
                onMoveTo={setMoveTarget}
                onAccess={(path, label) => setAccessTarget({ path, label })}
                onPublish={setPublishPath}
              />
            ))}
          </ul>
          {model.vaults.length === 0 && model.available.length === 0 && (
            <p className="px-2 py-1 text-control text-text-muted">No vaults yet. Add a storage volume to keep notes.</p>
          )}
          {model.available.length > 0 && (
            <Menu
              trigger={
                <button type="button" className={cx(rowClasses, "px-2 text-text-secondary hover:bg-bg-hover hover:text-text-primary")}>
                  <FolderOpen size={14} aria-hidden="true" className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">Add vault…</span>
                </button>
              }
              label="Add vault"
            >
              {model.available.map((available) => (
                <MenuItem key={available.id} onSelect={() => { onNavigate?.(); model.openVault(available.id); }}>
                  {available.name}
                </MenuItem>
              ))}
            </Menu>
          )}
        </>
      )}
      {contextMenu.menu}

      <PromptDialog
        open={canEdit && createRequest !== null}
        title={createPrompt.title}
        label={createPrompt.label}
        defaultValue={createPrompt.initialValue}
        validate={createRequest?.kind === "note" ? noteNameError : undefined}
        hintForValue={createRequest?.kind === "note" ? value => noteDestinationHint(createRequest.parentPath, value) : undefined}
        submitLabel="Create"
        requiredMessage="Enter a name."
        onSubmit={submitCreate}
        onCancel={() => setCreateRequest(null)}
      />
      <DecisionDialog decision={canEdit ? entryDecision : null} onAnswer={answerEntry} />
      <DecisionDialog decision={canEdit ? moveDecision : null} onAnswer={answerMove} />
      {root && (
        <MoveDialog
          target={canEdit ? moveTarget : null}
          rootPath={root.path}
          rootLabel={root.name}
          notes={[...model.notes]}
          folders={[...model.folders]}
          onClose={() => setMoveTarget(null)}
          onMove={(targetDir) => {
            if (moveTarget) void move.moveEntry(moveTarget.path, targetDir, moveTarget.isFolder, moveTarget.name);
          }}
        />
      )}
      <SharePublishDialog open={canEdit && publishPath !== null} onClose={() => setPublishPath(null)} path={publishPath} note initialTab="publish" />
      {/* Managers only: a downgrade unmounts it (Appendix A, Identity). */}
      {model.canManageAccess && shown && (
        <AccessDialog
          open={accessTarget !== null}
          onClose={() => setAccessTarget(null)}
          path={accessTarget?.path ?? null}
          label={accessTarget?.label ?? null}
          onSaved={() => model.refresh()}
        />
      )}
    </section>
  );
}

interface VaultItemProps {
  vault: NotesVaultModel;
  model: NotesSectionModel;
  tree: TreeNavigation;
  onNavigate?: () => void;
  contextMenu: ReturnType<typeof useNotesContextMenu>;
  createItems: (parentPath: string) => NotesMenuItem[];
  onCreate: (request: { kind: CreateKind; parentPath: string }) => void;
  onRename: (path: string, currentName: string, isFolder: boolean, displayName?: string) => void;
  onDelete: (path: string, isFolder: boolean, displayName: string) => void;
  onMove: (sourcePath: string, targetDir: string, isFolder: boolean, displayName: string) => void;
  onMoveTo: (target: MoveTarget) => void;
  onAccess: (path: string, label: string) => void;
  onPublish: (path: string) => void;
}

/** An opened vault: its row (a link to it, with its menu), and, for the
 *  current vault while expanded, its tools and its note tree. */
function VaultItem(props: VaultItemProps) {
  const { vault, model, tree, onNavigate, contextMenu } = props;
  const { root } = vault;
  const expanded = vault.current && model.currentExpanded;
  const regionId = useId();
  /** The folder or vault top a drag is over, for its highlight. */
  const [dragOverDir, setDragOverDir] = useState<string | null>(null);
  const dragSrc = useRef<string | null>(null);

  const vaultMenu = (): NotesMenuItem[] => {
    const items: NotesMenuItem[] = [];
    if (vault.current) items.push(...props.createItems(root.path));
    if (items.length > 0) items.push({ label: "sep-new", separator: true });
    if (model.canManageAccess) items.push({ label: "Access…", onClick: () => props.onAccess(root.path, root.name) });
    items.push({ label: "Refresh", onClick: () => model.refresh(root.id) });
    if (model.canRemoveVault(root.id)) {
      items.push({ label: "sep-remove", separator: true }, { label: "Remove from sidebar", onClick: () => model.removeVault(root.id) });
    }
    return items;
  };

  // --- Drag and drop moves (the current vault only) --------------------
  const startDrag = (event: DragEvent<HTMLElement>, payload: MoveTarget) => {
    if (!model.canMove) return;
    dragSrc.current = payload.path;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(NOTE_MOVE_MIME, JSON.stringify(payload));
    event.dataTransfer.setData("text/plain", payload.path);
  };
  // Fires on the source however a drag ends: the backstop for a highlight a
  // missing dragleave would leave stuck.
  const endDrag = () => {
    dragSrc.current = null;
    setDragOverDir(null);
  };
  const dragOver = (event: DragEvent<HTMLElement>, targetDir: string) => {
    if (!model.canMove || !event.dataTransfer.types.includes(NOTE_MOVE_MIME)) return;
    event.stopPropagation();
    // The source itself, its own folder and its own subtree get no-drop.
    const source = dragSrc.current;
    if (source && !canMoveInto(source, targetDir)) {
      setDragOverDir(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDragOverDir(targetDir);
  };
  const dragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragOverDir(null);
  };
  const drop = (event: DragEvent<HTMLElement>, targetDir: string) => {
    setDragOverDir(null);
    if (!model.canMove) return;
    const raw = event.dataTransfer.getData(NOTE_MOVE_MIME);
    if (!raw) return;
    event.preventDefault();
    event.stopPropagation();
    let payload: MoveTarget | null = null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof (parsed as MoveTarget).path === "string") payload = parsed as MoveTarget;
    } catch {
      /* a malformed payload moves nothing */
    }
    if (!payload || !canMoveInto(payload.path, targetDir)) return;
    props.onMove(payload.path, targetDir, payload.isFolder, payload.name);
  };
  const dropTarget = (targetDir: string) => vault.current && expanded ? {
    onDragOver: (event: DragEvent<HTMLElement>) => dragOver(event, targetDir),
    onDragLeave: dragLeave,
    onDrop: (event: DragEvent<HTMLElement>) => drop(event, targetDir),
  } : {};

  const onVaultClick = () => {
    model.setVaultExpanded(root.id, true);
    onNavigate?.();
  };

  const menuLabel = (name: string) => `Context menu for ${name}`;

  return (
    <li>
      <div {...dropTarget(root.path)}>
        <StorageRow
          name={root.name}
          provider={root.provider}
          current={vault.atRoot}
          dragOver={dragOverDir === root.path}
          disclosure={vault.current ? {
            label: expanded ? `Collapse ${root.name}` : `Expand ${root.name}`,
            controls: expanded ? regionId : undefined,
            expanded,
            toggle: () => model.setVaultExpanded(root.id, !expanded),
          } : undefined}
          link={{
            href: vault.href,
            "aria-label": root.name,
            onClick: onVaultClick,
            onContextMenu: (event) => contextMenu.onContextMenu(event, vaultMenu, menuLabel(root.name)),
            onKeyDown: (event) => { contextMenu.onKeyDown(event, vaultMenu, menuLabel(root.name)); },
          }}
        />
      </div>
      {expanded && (
        <div id={regionId} className="pb-1">
          {model.graphStatus === "loading" && <p role="status" className="px-2 py-1 text-control text-text-muted">Loading vault…</p>}
          {model.graphStatus === "error" && (
            <div role="alert" className="flex items-center gap-2 px-2 py-1 text-control text-text-secondary">
              <span className="min-w-0 flex-1">Couldn&apos;t load notes.</span>
              <button type="button" onClick={model.retryGraph} className={cx("rounded px-1 text-accent hover:underline max-md:min-h-11", focusRing)}>Retry</button>
            </div>
          )}
          {model.graphStatus === "ready" && model.tree.length === 0 && (
            <p className="px-2 py-1 text-control text-text-muted">{model.notes.length === 0 ? "No notes yet." : "No matches."}</p>
          )}
          {model.graphStatus === "ready" && model.tree.length > 0 && (
            <ul
              ref={tree.ref}
              role="tree"
              aria-label={`Notes in ${root.name}`}
              className="flex flex-col gap-px"
              onKeyDown={tree.onKeyDown}
              onFocus={tree.onFocus}
              onBlur={tree.onBlur}
            >
              {model.tree.map((node, index) => (
                <NoteNode
                  key={node.type === "folder" ? `d:${node.relPath}` : `f:${node.path}`}
                  node={node}
                  level={1}
                  position={index + 1}
                  setSize={model.tree.length}
                  root={root}
                  {...props}
                  dragOverDir={dragOverDir}
                  dropTarget={dropTarget}
                  startDrag={startDrag}
                  endDrag={endDrag}
                />
              ))}
            </ul>
          )}
          {model.tags.length > 0 && (
            <div role="group" aria-label="Tags" className="flex max-h-28 flex-wrap gap-1 overflow-y-auto px-1 pb-1 pt-2">
              {model.tags.map(({ tag, count }) => {
                const on = model.tagFilter === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={on}
                    onClick={() => model.setTagFilter(on ? null : tag)}
                    className={cx(
                      "rounded-full px-2 py-0.5 text-meta max-md:min-h-11",
                      on ? "bg-accent text-text-on-accent" : "bg-bg-hover text-text-secondary hover:text-text-primary",
                      focusRing,
                    )}
                  >
                    #{tag} <span className="opacity-60">{count}</span>
                  </button>
                );
              })}
            </div>
          )}
          {model.truncated && <p className="px-2 py-1 text-meta text-text-muted">Showing the first 5000 notes.</p>}
        </div>
      )}
    </li>
  );
}

interface NoteNodeProps extends VaultItemProps {
  node: TreeNode;
  level: number;
  position: number;
  setSize: number;
  root: StorageRoot;
  dragOverDir: string | null;
  dropTarget: (targetDir: string) => Record<string, unknown>;
  startDrag: (event: DragEvent<HTMLElement>, payload: MoveTarget) => void;
  endDrag: () => void;
}

/** A folder (expands and collapses) or a note (a link to its URL). */
function NoteNode(props: NoteNodeProps) {
  const { node, level, position, setSize, root, model, tree, contextMenu } = props;
  const folderPath = (relPath: string) => `${root.path.endsWith("/") ? root.path : `${root.path}/`}${relPath}`;
  const menuLabel = (name: string) => `Context menu for ${name}`;

  if (node.type === "folder") {
    const key = noteTreeKey(root.id, node);
    const collapsed = model.isFolderCollapsed(node.relPath);
    const path = folderPath(node.relPath);
    const folderMenu = (): NotesMenuItem[] => {
      const items: NotesMenuItem[] = [];
      if (model.canEdit) {
        items.push(...props.createItems(path), { label: "sep", separator: true }, { label: "Rename…", onClick: () => props.onRename(path, node.name, true) });
        if (model.canMove) items.push({ label: "Move folder to…", onClick: () => props.onMoveTo({ path, isFolder: true, name: node.name }) });
        items.push({ label: "Delete", danger: true, onClick: () => props.onDelete(path, true, node.name) });
      }
      if (model.canManageAccess) items.push({ label: "sep-access", separator: true }, { label: "Access…", onClick: () => props.onAccess(path, node.name) });
      return items;
    };
    const leaf = node.children.length === 0;
    return (
      <li role="none">
        <Link
          href={model.folderHref(node.relPath)}
          prefetch={false}
          aria-current={model.currentKey === key ? "page" : undefined}
          role="treeitem"
          aria-level={level}
          aria-posinset={position}
          aria-setsize={setSize}
          aria-expanded={leaf ? undefined : !collapsed}
          tabIndex={tree.activeKey === key ? 0 : -1}
          data-tree-key={key}
          data-folder={node.relPath}
          data-label={node.name}
          draggable={model.canMove}
          onDragStart={(event) => props.startDrag(event, { path, isFolder: true, name: node.name })}
          onDragEnd={props.endDrag}
          {...props.dropTarget(path)}
          onClick={() => {
            if (!leaf) model.setFolderCollapsed(node.relPath, false);
            props.onNavigate?.();
          }}
          onContextMenu={(event) => contextMenu.onContextMenu(event, folderMenu, menuLabel(node.name))}
          onKeyDown={(event) => { contextMenu.onKeyDown(event, folderMenu, menuLabel(node.name)); }}
          className={cx(rowClasses, rowState(model.currentKey === key, props.dragOverDir === path))}
          style={indent(level)}
        >
          <TreeMarker
            expanded={leaf ? undefined : !collapsed}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              model.setFolderCollapsed(node.relPath, !collapsed);
            }}
          />
          <FileIcon type="directory" isOpen={!collapsed && !leaf} size={16} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
        </Link>
        {!collapsed && !leaf && (
          <ul role="group" className="flex flex-col gap-px">
            {node.children.map((child, index) => (
              <NoteNode
                {...props}
                key={child.type === "folder" ? `d:${child.relPath}` : `f:${child.path}`}
                node={child}
                level={level + 1}
                position={index + 1}
                setSize={node.children.length}
              />
            ))}
          </ul>
        )}
      </li>
    );
  }

  return <NoteLink {...props} node={node} />;
}

function NoteLink(props: NoteNodeProps & { node: TreeFile }) {
  const { node, level, position, setSize, root, model, tree, contextMenu, onNavigate } = props;
  const { openNote } = useNotesLocationCommands();
  const key = noteTreeKey(root.id, node);
  const current = model.currentKey === key;
  const Icon = kindIcon(node.relPath);
  // Built as the menu opens. Open goes through the note's URL, which reads
  // its kind from its content.
  const fileMenu = (): NotesMenuItem[] => {
    const items: NotesMenuItem[] = [
      { label: "Open", onClick: () => { onNavigate?.(); openNote({ path: node.path, rootId: root.id, title: node.title }); } },
      { label: "Copy as link", onClick: () => copyTextToClipboard(`[[${buildWikiLinkInsert(node.relPath, node.title)}]]`) },
    ];
    if (model.canEdit) {
      items.push(
        { label: "sep", separator: true },
        { label: "Publish to web…", onClick: () => props.onPublish(node.path) },
        { label: "Rename…", onClick: () => props.onRename(node.path, node.name, false, node.title) },
      );
      if (model.canMove) items.push({ label: "Move note to…", onClick: () => props.onMoveTo({ path: node.path, isFolder: false, name: node.title }) });
      items.push({ label: "Delete", danger: true, onClick: () => props.onDelete(node.path, false, node.title) });
    }
    if (model.canManageAccess) items.push({ label: "sep-access", separator: true }, { label: "Access…", onClick: () => props.onAccess(node.path, node.title) });
    return items;
  };
  const label = `Context menu for ${node.title}`;
  // Dropping onto a note moves into the note's own folder.
  const parent = parentDir(node.path);
  return (
    <li role="none">
      <Link
        href={model.noteHref(node.path)}
        prefetch={false}
        role="treeitem"
        aria-level={level}
        aria-posinset={position}
        aria-setsize={setSize}
        aria-current={current ? "page" : undefined}
        tabIndex={tree.activeKey === key ? 0 : -1}
        data-tree-key={key}
        data-label={node.title}
        draggable={model.canMove}
        onDragStart={(event) => props.startDrag(event, { path: node.path, isFolder: false, name: node.title })}
        onDragEnd={props.endDrag}
        {...props.dropTarget(parent)}
        onClick={(event) => {
          // The note already shown: nothing to navigate to.
          if (current) event.preventDefault();
          else onNavigate?.();
        }}
        onContextMenu={(event) => contextMenu.onContextMenu(event, fileMenu, label)}
        onKeyDown={(event) => { contextMenu.onKeyDown(event, fileMenu, label); }}
        className={cx(rowClasses, rowState(current))}
        style={indent(level)}
      >
        <TreeMarker />
        <Icon size={16} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{node.title}</span>
      </Link>
    </li>
  );
}
