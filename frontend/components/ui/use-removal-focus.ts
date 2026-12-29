"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Focus for a list whose rows can disappear while one of them has focus —
 * its own action (Revoke, Unpublish), an expiry, or a refresh after a change
 * elsewhere. When the row holding focus leaves the list and focus is left on
 * nothing, focus moves to the button of the row that took its place, else
 * the previous row's, else `fallbackRef` (the list's heading). If the user
 * has moved focus elsewhere, it is left there; a row that stays (a failed
 * action) keeps it.
 *
 * Each row's focusable button matches `selector` and carries its row id in
 * `data-row-id`. Focus inside a dialog opened from a row (a confirmation
 * that hands focus back on close) counts as leaving the list until it
 * returns.
 */
export function useRemovalFocus({
  ids,
  listRef,
  selector,
  fallbackRef,
}: {
  /** The rows now shown, in order. */
  ids: readonly string[];
  listRef: RefObject<HTMLElement | null>;
  /** Matches each row's button (with `data-row-id`) inside the list. */
  selector: string;
  fallbackRef: RefObject<HTMLElement | null>;
}): void {
  /** The row whose button has focus, if any. */
  const focused = useRef<string | null>(null);
  const previousIds = useRef<readonly string[]>(ids);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      const row = target?.closest?.<HTMLElement>(selector);
      focused.current = row && listRef.current?.contains(row) ? row.dataset.rowId ?? null : null;
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [listRef, selector]);

  useEffect(() => {
    const before = previousIds.current;
    previousIds.current = ids;
    const id = focused.current;
    if (id === null || ids.includes(id)) return;
    focused.current = null;
    const active = document.activeElement;
    // Focus went somewhere on purpose: leave it there.
    if (active && active !== document.body && active.isConnected) return;
    const index = Math.max(before.indexOf(id), 0);
    const buttons = listRef.current?.querySelectorAll<HTMLElement>(selector);
    const next = buttons && buttons.length > 0 ? buttons[Math.min(index, buttons.length - 1)] : undefined;
    (next ?? fallbackRef.current)?.focus();
  }, [ids, listRef, selector, fallbackRef]);
}
