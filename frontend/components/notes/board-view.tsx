"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { ExternalLink, GripVertical, Plus, SquareKanban, Trash2 } from "lucide-react";
import { relativeToRoot } from "@filestor/shared/paths";
import type { StorageRoot } from "@/lib/api";
import type { NoteIndexEntry } from "@/lib/notes/types";
import {
  moveCardInColumns,
  moveColumn,
} from "@/lib/notes/board";
import { buildResolveMaps, resolveWikiLink } from "@/lib/notes/resolve";
import { noteSaveStatus } from "@/lib/notes/note-header";
import { copyTextToClipboard } from "@/lib/notes/clipboard";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { cx, fieldFocusRing, focusRing } from "@/components/ui/styles";
import { useBoard, nextId, type ColumnVM } from "./use-board";
import { NoteKindHeader } from "./note-kind-header";
import { CopyIntoBoardDialog } from "./copy-into-board-dialog";
import { useNotesContextMenu, type NotesMenuItem } from "./notes-context-menu";
import { EDIT_TARGET_ATTRIBUTE, editOnKey, useInlineEditFocus } from "./inline-edit";

const WIKILINK_RE = /\[\[([^\]]+)\]\]/;

/**
 * Kanban board editor for a single board note (a markdown file under `Boards/`).
 * The note is opened as a tab in the Notes workspace and routed here by its
 * {@link NoteKind}; its ViewModel owns load and debounced save for that path.
 * The page header names it, with its save state (docs/design/ui-refresh.md
 * § 5.4); `##` headings are its columns and checklist items its cards. An
 * editor opens a card's inline editor by double-clicking its text, by Enter,
 * Space or F2 on it, or from its context menu (a right-click, Shift+F10 or
 * the ContextMenu key); Enter and Escape close the editor and return focus
 * to the card's text (§ 5.4, § 6).
 */
type BoardViewProps = {
  path: string;
  /** The note's title, the page's `<h1>`. */
  title: string;
  /** The vault the board is in, for the breadcrumb. */
  vault: Pick<StorageRoot, "id" | "name" | "path"> | null;
  /** The vault's root ID, for Copy into Board; null while unknown. */
  rootId?: string | null;
  notes: NoteIndexEntry[];
  /** Whether the board may be written now (role, and access not lost). */
  canEdit: boolean;
  /** Whether the live workspace role is known (`useAppSession().roleResolved`). */
  roleResolved: boolean;
  /** The note tabs' side-panel toggle, for the header. */
  sidePanel?: { open: boolean; onToggle: () => void } | null;
  onOpenPath: (path: string) => void;
  onChanged: () => void;
};

export function BoardView(props: BoardViewProps) {
  return <BoardEditor key={props.path} {...props} />;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function BoardEditor({ path, title, vault, rootId = null, notes, canEdit, roleResolved, sidePanel = null, onOpenPath, onChanged }: BoardViewProps) {
  const { board, loadState, saveState, saveError, isDirty, unsavedText, updateColumns } = useBoard({ path, canEdit, onChanged });
  const saveStatus = noteSaveStatus({ canEdit, roleResolved, isDirty, saveState, saveError });
  const [copying, setCopying] = useState(false);
  // Copy reads the saved note, so it waits for pending edits to save
  // (docs/design/board-legacy-notes.md: Copy does not bypass pending saves).
  const copyBlocked = isDirty || saveState === "saving";
  // The copy endpoints take the note's path relative to its vault.
  const sourcePath = vault ? relativeToRoot(vault.path, path) : null;
  const resolveMaps = useMemo(() => buildResolveMaps(notes), [notes]);

  // --- drag-and-drop (native HTML5): cards move within/across columns and
  // whole columns reorder. One ref holds whichever is in flight, discriminated
  // by `kind`, so a drop knows what it's receiving. -------------------------
  const drag = useRef<
    | { kind: "card"; col: number; idx: number }
    | { kind: "column"; col: number }
    | null
  >(null);
  // Drop landing in column `col` at card `idx` (null = column body / append).
  // A dragged column reorders to `col` wherever in it you drop.
  const handleDrop = useCallback(
    (col: number, idx: number | null) => {
      const from = drag.current;
      drag.current = null;
      if (!from) return;
      if (from.kind === "column") {
        updateColumns((cols) => moveColumn(cols, from.col, col));
      } else {
        updateColumns((cols) => moveCardInColumns(cols, { col: from.col, idx: from.idx }, { col, idx }));
      }
    },
    [updateColumns],
  );

  const cardCount = board?.columns.reduce((sum, col) => sum + col.cards.length, 0) ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <NoteKindHeader
        kind="board"
        title={title}
        path={path}
        vault={vault}
        saveStatus={saveStatus}
        unsaved={unsavedText !== null ? { mode: "copy", onTake: () => copyTextToClipboard(unsavedText) } : null}
        meta={board ? `${plural(board.columns.length, "column")} · ${plural(cardCount, "card")}` : undefined}
        sidePanel={sidePanel}
        commands={canEdit && rootId && sourcePath && loadState === "ready" ? (
          <Button variant="secondary" size="sm" disabled={copyBlocked} onClick={() => setCopying(true)}
            title={copyBlocked ? "Wait for your changes to save" : undefined}>
            <SquareKanban size={14} aria-hidden="true" />
            Copy into Board
          </Button>
        ) : null}
      />
      {copying && rootId && sourcePath && <CopyIntoBoardDialog rootId={rootId} path={sourcePath} noteTitle={title} onClose={() => setCopying(false)} />}

      {loadState === "error" ? (
        <p role="alert" className="px-6 py-4 text-body text-danger max-md:px-4">Couldn&apos;t load this board.</p>
      ) : loadState === "loading" ? (
        <p className="px-6 py-4 text-body text-text-muted max-md:px-4">Loading…</p>
      ) : (
        <div className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto px-6 py-4 max-md:px-4">
          {board?.columns.map((col, ci) => (
            <BoardColumnView
              key={col.id}
              column={col}
              canEdit={canEdit}
              onDropToColumn={() => handleDrop(ci, null)}
              onDropToCard={(cardIdx) => handleDrop(ci, cardIdx)}
              onColumnDragStart={() => (drag.current = { kind: "column", col: ci })}
              onCardDragStart={(idx) => (drag.current = { kind: "card", col: ci, idx })}
              onAddCard={(text) =>
                updateColumns((cols) =>
                  cols.map((c, i) => (i === ci ? { ...c, cards: [...c.cards, { id: nextId(), text, done: false }] } : c)),
                )
              }
              onEditCard={(idx, text) =>
                updateColumns((cols) =>
                  cols.map((c, i) =>
                    i === ci ? { ...c, cards: c.cards.map((cd, j) => (j === idx ? { ...cd, text } : cd)) } : c,
                  ),
                )
              }
              onToggleCard={(idx) =>
                updateColumns((cols) =>
                  cols.map((c, i) =>
                    i === ci ? { ...c, cards: c.cards.map((cd, j) => (j === idx ? { ...cd, done: !cd.done } : cd)) } : c,
                  ),
                )
              }
              onDeleteCard={(idx) =>
                updateColumns((cols) =>
                  cols.map((c, i) => (i === ci ? { ...c, cards: c.cards.filter((_, j) => j !== idx) } : c)),
                )
              }
              onRename={(title) =>
                updateColumns((cols) => cols.map((c, i) => (i === ci ? { ...c, title } : c)))
              }
              onRemove={() => updateColumns((cols) => cols.filter((_, i) => i !== ci))}
              onOpenLink={(text) => {
                const m = WIKILINK_RE.exec(text);
                if (!m) return;
                const target = m[1].split(/[#|]/)[0];
                const res = resolveWikiLink(target, "", resolveMaps);
                if (res.status === "resolved") onOpenPath(res.path);
              }}
            />
          ))}
          {canEdit && board && (
            <Button
              variant="ghost"
              className="border border-dashed border-border"
              onClick={() => updateColumns((cols) => [...cols, { id: nextId(), title: "New column", cards: [] }])}
            >
              <Plus size={14} aria-hidden="true" />
              Add column
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function BoardColumnView({
  column,
  canEdit,
  onDropToColumn,
  onDropToCard,
  onColumnDragStart,
  onCardDragStart,
  onAddCard,
  onEditCard,
  onToggleCard,
  onDeleteCard,
  onRename,
  onRemove,
  onOpenLink,
}: {
  column: ColumnVM;
  canEdit: boolean;
  onDropToColumn: () => void;
  onDropToCard: (cardIdx: number) => void;
  onColumnDragStart: () => void;
  onCardDragStart: (idx: number) => void;
  onAddCard: (text: string) => void;
  onEditCard: (idx: number, text: string) => void;
  onToggleCard: (idx: number) => void;
  onDeleteCard: (idx: number) => void;
  onRename: (title: string) => void;
  onRemove: () => void;
  onOpenLink: (text: string) => void;
}) {
  const [adding, setAdding] = useState("");
  // Track the card being edited by its stable id, not its array index, so the
  // open editor stays bound to the right card across deletes/reorders (and
  // closes by itself when that card is removed).
  const [editingId, setEditingId] = useState<string | null>(null);
  const { container, returnFocus } = useInlineEditFocus<HTMLElement>(editingId);
  const contextMenu = useNotesContextMenu();
  // Built as the menu opens: an editor's card that is not being edited.
  const cardMenu = (id: string): NotesMenuItem[] =>
    canEdit && editingId !== id ? [{ label: "Edit card", onClick: () => setEditingId(id) }] : [];

  return (
    <section
      ref={container}
      aria-label={column.title}
      className="flex max-h-full w-64 shrink-0 flex-col rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary"
      onDragOver={(e) => canEdit && e.preventDefault()}
      onDrop={() => canEdit && onDropToColumn()}
    >
      <header className="flex items-center gap-1 border-b border-border-subtle px-3 py-2">
        {canEdit && (
          <span
            draggable
            onDragStart={(e) => {
              // Mark a column drag (vs a card drag) via the shared ref; the grip
              // — not the title input or a card — is what starts it. dataTransfer
              // isn't read on drop, but set move-effect when present for the
              // browser cursor (absent under jsdom).
              if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
              onColumnDragStart();
            }}
            aria-label="Drag to reorder column"
            title="Drag to reorder column"
            className="-ml-1 shrink-0 cursor-grab text-text-muted hover:text-text-secondary active:cursor-grabbing"
          >
            <GripVertical size={14} />
          </span>
        )}
        {canEdit ? (
          <input
            aria-label="Column title"
            defaultValue={column.title}
            onBlur={(e) => e.target.value.trim() && onRename(e.target.value.trim())}
            className={cx(
              "min-w-0 flex-1 rounded-[var(--radius-input)] bg-transparent px-1 text-control font-semibold text-text-primary outline-none",
              fieldFocusRing,
            )}
          />
        ) : (
          <h2 className="min-w-0 flex-1 truncate text-control font-semibold text-text-primary">{column.title}</h2>
        )}
        <span className="shrink-0 rounded-full bg-bg-hover px-1.5 text-meta text-text-muted">{column.cards.length}</span>
        {canEdit && <IconButton aria-label="Remove column" icon={<Trash2 size={14} />} onClick={onRemove} />}
      </header>

      <div className="flex min-h-[2rem] flex-1 flex-col gap-2 overflow-y-auto p-2">
        {column.cards.map((card, idx) => {
          const hasLink = WIKILINK_RE.test(card.text);
          const menuLabel = `Context menu for ${card.text || "Empty card"}`;
          return (
            <div
              key={card.id}
              onContextMenu={(e) => contextMenu.onContextMenu(e, () => cardMenu(card.id), menuLabel)}
              // Shift+F10 or the ContextMenu key from the card's text or controls.
              onKeyDown={(e) => { contextMenu.onKeyDown(e, () => cardMenu(card.id), menuLabel); }}
              draggable={canEdit}
              onDragStart={() => onCardDragStart(idx)}
              onDragOver={(e) => canEdit && e.preventDefault()}
              onDrop={(e) => {
                if (!canEdit) return;
                e.stopPropagation();
                onDropToCard(idx);
              }}
              className="group flex items-start gap-2 rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary px-2 py-1.5 text-control text-text-primary"
            >
              <input
                type="checkbox"
                aria-label={card.text || "Empty card"}
                checked={card.done}
                disabled={!canEdit}
                onChange={() => onToggleCard(idx)}
                className={cx("mt-1 accent-accent", focusRing)}
              />
              {editingId === card.id && canEdit ? (
                <input
                  autoFocus
                  aria-label="Card text"
                  defaultValue={card.text}
                  onBlur={(e) => {
                    onEditCard(idx, e.target.value.trim());
                    setEditingId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      // Its keypress must not reach the card focus returns to.
                      e.preventDefault();
                      returnFocus(card.id);
                      (e.target as HTMLInputElement).blur();
                    }
                    if (e.key === "Escape") {
                      returnFocus(card.id);
                      setEditingId(null);
                    }
                  }}
                  className={cx("w-full rounded-[var(--radius-input)] bg-transparent outline-none", fieldFocusRing)}
                />
              ) : canEdit ? (
                // The card's text is its edit target: a `span` with the button
                // role rather than a `<button>`, so a drag can still start on
                // it (Firefox starts no drag from a button).
                <span
                  role="button"
                  tabIndex={0}
                  aria-keyshortcuts="F2"
                  {...{ [EDIT_TARGET_ATTRIBUTE]: card.id }}
                  onDoubleClick={() => setEditingId(card.id)}
                  onKeyDown={(e) => editOnKey(e, () => setEditingId(card.id))}
                  className={cx(
                    "flex-1 break-words rounded-[var(--radius-input)]",
                    card.done && "text-text-muted line-through",
                    fieldFocusRing,
                  )}
                >
                  {card.text || <span className="text-text-muted">Empty</span>}
                </span>
              ) : (
                <span className={`flex-1 break-words ${card.done ? "text-text-muted line-through" : ""}`}>
                  {card.text || <span className="text-text-muted">Empty</span>}
                </span>
              )}
              {hasLink && (
                <button
                  type="button"
                  aria-label="Open linked note"
                  onClick={() => onOpenLink(card.text)}
                  className={cx("rounded text-text-muted hover:text-accent", focusRing)}
                >
                  <ExternalLink size={13} aria-hidden="true" />
                </button>
              )}
              {canEdit && (
                // Shown on hover, and while focused so the keyboard sees it.
                <button
                  type="button"
                  aria-label="Delete card"
                  onClick={() => onDeleteCard(idx)}
                  className={cx(
                    "rounded text-text-muted opacity-0 hover:text-text-primary focus-visible:opacity-100 group-hover:opacity-100",
                    focusRing,
                  )}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {canEdit && (
        <div className="border-t border-border-subtle p-2">
          <input
            aria-label={`Add a card to ${column.title}`}
            value={adding}
            placeholder="+ Add a card"
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && adding.trim()) {
                onAddCard(adding.trim());
                setAdding("");
              }
            }}
            className={cx(
              "w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-2 py-1 text-control text-text-primary outline-none placeholder:text-text-muted max-md:min-h-11",
              fieldFocusRing,
            )}
          />
        </div>
      )}
      {contextMenu.menu}
    </section>
  );
}
