"use client";

import { useCallback, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ContextMenu, useContextMenu } from "@/components/ui/menu";
import { renderContextMenuItems, type ContextMenuEntry } from "@/components/explorer/context-menu-items";

/** One item of a Notes context menu: an action, a separator, or a submenu
 *  (`children`, which may nest: Insert ▸ Link to note ▸ <notes>). */
export type NotesMenuItem = ContextMenuEntry;

/** The items for one request, built when the menu is asked for. */
type MenuRequest = { build: () => NotesMenuItem[]; label: string };

/**
 * The Notes context menus — a note, folder or the vault in the tree, the
 * editor and the preview — on `ContextMenu` (docs/design/ui-refresh.md
 * § 3.5, § 6): a right-click opens it at the pointer, Shift+F10 or the
 * ContextMenu key below the focused element with focus on its first item.
 * Choosing an item, Escape and Tab return focus to the element the menu is
 * for (else to where focus was). The items are built when it opens, so they
 * reflect that moment (the editor's selection, the note's dirtiness); a
 * request with no item leaves the browser's own menu. Keys pressed in it
 * stay in it.
 */
export function useNotesContextMenu() {
  const [shown, setShown] = useState<{ items: NotesMenuItem[]; label: string } | null>(null);
  const request = useRef<MenuRequest | null>(null);
  const built = useRef<{ items: NotesMenuItem[]; label: string } | null>(null);
  const buildOnce = () => {
    if (!built.current && request.current) built.current = { items: request.current.build(), label: request.current.label };
    return built.current;
  };
  const state = useContextMenu(
    () => setShown(buildOnce()),
    () => (buildOnce()?.items.length ?? 0) > 0,
  );

  const ask = (build: () => NotesMenuItem[], label: string) => {
    request.current = { build, label };
    built.current = null;
  };

  /** For an element's `onContextMenu`. */
  const onContextMenu = useCallback((event: MouseEvent<HTMLElement>, build: () => NotesMenuItem[], label: string) => {
    // The ContextMenu key's own `contextmenu` event follows a menu it just
    // opened; that menu keeps its items.
    if (!state.anchor) ask(build, label);
    state.onContextMenu(event);
  }, [state]);

  /** For an element's `onKeyDown`: whether it opened the menu. */
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>, build: () => NotesMenuItem[], label: string): boolean => {
    ask(build, label);
    return state.onKeyDown(event);
  }, [state]);

  const close = useCallback(() => {
    state.close();
    setShown(null);
    request.current = null;
    built.current = null;
  }, [state]);

  const menu = state.anchor && shown && shown.items.length > 0 ? (
    <ContextMenu anchor={state.anchor} onClose={close} label={shown.label}>
      {renderContextMenuItems(shown.items)}
    </ContextMenu>
  ) : null;

  return { onContextMenu, onKeyDown, close, menu, open: state.anchor !== null };
}
