"use client";

import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";

/*
 * The keyboard model of an inline-editable item — a board card or an event
 * calendar event (docs/design/ui-refresh.md § 5.4, § 6). View helpers only:
 * keys and focus, never data; the edit itself is the ViewModel's command.
 */

/** The attribute that marks an item's edit target (its text) with its id. */
export const EDIT_TARGET_ATTRIBUTE = "data-edit-target";

/** Enter, Space or F2 on an item's text opens its inline editor, as a
 *  double-click does. Modified keys are left alone (Shift+F10 is the
 *  context menu's). Returns whether it handled the key. */
export function editOnKey(event: KeyboardEvent<HTMLElement>, edit: () => void): boolean {
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (event.key !== "Enter" && event.key !== " " && event.key !== "F2") return false;
  event.preventDefault();
  event.stopPropagation();
  edit();
  return true;
}

/**
 * Focus return for inline editors. Committing with Enter or cancelling with
 * Escape calls `returnFocus(id)` before the editor closes; once it has
 * closed, focus goes back to that item's edit target inside `container`, or,
 * when the item is gone (an event edited to nothing is deleted), to the
 * element `fallback` matches. An editor closed by focus moving away (Tab, a
 * click elsewhere) leaves focus where it went.
 */
export function useInlineEditFocus<T extends HTMLElement>(editingId: string | null) {
  const container = useRef<T | null>(null);
  const pending = useRef<{ id: string; fallback?: string } | null>(null);

  useEffect(() => {
    const target = pending.current;
    if (editingId !== null || !target) return;
    pending.current = null;
    const root = container.current;
    if (!root) return;
    const item = Array.from(root.querySelectorAll<HTMLElement>(`[${EDIT_TARGET_ATTRIBUTE}]`))
      .find((element) => element.getAttribute(EDIT_TARGET_ATTRIBUTE) === target.id);
    (item ?? (target.fallback ? root.querySelector<HTMLElement>(target.fallback) : null))?.focus();
  }, [editingId]);

  const returnFocus = useCallback((id: string, fallback?: string) => {
    pending.current = { id, fallback };
  }, []);

  return { container, returnFocus };
}
