"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";

const TYPEAHEAD_RESET_MS = 500;
export const TREE_ITEM_SELECTOR = '[role="treeitem"]';

export interface TreeNavigationOptions {
  /** The item that takes the tab stop by default (the current folder or
   *  note), when present. */
  currentKey: string | null;
  /** Whether a dialog an item opened is still open: focus comes back to the
   *  tree, or to the item in the lost one's place, once it closes. */
  dialogOpen: boolean;
  /** Whether the tree is rendered (its observer starts with it). */
  rendered: boolean;
  /** ArrowRight on a collapsed item / ArrowLeft on an expanded one. */
  onToggle: (item: HTMLElement, open: boolean) => void;
}

export interface TreeNavigation {
  readonly ref: RefObject<HTMLUListElement | null>;
  /** The item with the tree's one tab stop. */
  readonly activeKey: string | null;
  readonly onFocus: (event: FocusEvent<HTMLUListElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLUListElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLUListElement>) => void;
}

/**
 * The sidebar trees' keyboard model (docs/design/ui-refresh.md § 6, Trees):
 * the WAI-ARIA tree pattern with one tab stop. Items are `[role="treeitem"]`
 * elements carrying `data-tree-key` (their identity) and `data-label`
 * (their typeahead text); links follow themselves on Enter, other items run
 * on Enter or Space. ArrowDown / ArrowUp move, Home / End go to the ends,
 * ArrowRight expands an item or moves into it, ArrowLeft collapses it or
 * moves to its parent, and typing a name's first letters moves to it (`/`
 * stays the sidebar's search key). The tab stop follows focus; when the
 * current item appears (its parents loaded after a direct load) or changes,
 * it takes the tab stop unless focus is in the tree. When the focused item
 * goes (renamed, deleted, its access revoked, collapsed away), focus moves
 * to the item now in its place, else the last one; when a dialog an item
 * opened closes after the item went, focus returns there too. A View hook:
 * focus and keys only.
 */
export function useTreeNavigation({ currentKey, dialogOpen, rendered, onToggle }: TreeNavigationOptions): TreeNavigation {
  const tree = useRef<HTMLUListElement>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  /** The tree's last focused item, and where it was, for when it leaves. */
  const lastFocus = useRef<{ key: string; index: number } | null>(null);
  /** Focus left the tree for a dialog an item opened. */
  const awayInDialog = useRef(false);
  /** Focus is on an item, or was on one that has since gone. */
  const focusInside = useRef(false);
  const typeahead = useRef({ text: "", at: 0 });
  const toggle = useRef(onToggle);
  toggle.current = onToggle;

  const items = () => Array.from(tree.current?.querySelectorAll<HTMLElement>(TREE_ITEM_SELECTOR) ?? []);

  /** Focus the item that took a lost item's place, else the one before it. */
  const focusFallback = useCallback(() => {
    const list = Array.from(tree.current?.querySelectorAll<HTMLElement>(TREE_ITEM_SELECTOR) ?? []);
    if (list.length === 0) return;
    const index = Math.min(lastFocus.current?.index ?? 0, list.length - 1);
    list[index]?.focus();
  }, []);

  // The tab stop follows the active item; when that item has gone (renamed,
  // deleted, collapsed away, its access revoked) it moves to the current
  // item or the first one, and focus that was lost with it comes back.
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;
  /** The current item's row as last seen: present or not, and for which
   *  item, so the tab stop moves to it when it appears. */
  const currentSeen = useRef<{ key: string | null; present: boolean }>({ key: null, present: false });
  const checkActive = useCallback(() => {
    const list = Array.from(tree.current?.querySelectorAll<HTMLElement>(TREE_ITEM_SELECTOR) ?? []);
    const key = activeKeyRef.current;
    // The current item just appeared (its parents loaded after a direct
    // load) or changed: it takes the tab stop, unless the user is moving in
    // the tree.
    const currentPresent = currentKey !== null && list.some((item) => item.dataset.treeKey === currentKey);
    const appeared = currentPresent && (currentSeen.current.key !== currentKey || !currentSeen.current.present);
    currentSeen.current = { key: currentKey, present: currentPresent };
    const focusInTree = !!tree.current && tree.current.contains(document.activeElement);
    if (appeared && !focusInTree && key !== currentKey) {
      setActiveKey(currentKey);
      return;
    }
    if (key !== null && list.some((item) => item.dataset.treeKey === key)) return;
    const active = document.activeElement;
    const lost = !active || active === document.body || !active.isConnected;
    if (focusInside.current && key !== null && lost) {
      focusFallback();
      return;
    }
    const current = currentKey !== null ? list.find((item) => item.dataset.treeKey === currentKey) : undefined;
    const next = (current ?? list[0])?.dataset.treeKey ?? null;
    if (next !== key) setActiveKey(next);
  }, [currentKey, focusFallback]);
  useLayoutEffect(() => {
    checkActive();
  });
  // Items come and go inside their own subtrees' renders (a listing that
  // refetched), so watch the tree itself too.
  useEffect(() => {
    const element = tree.current;
    if (!element || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => checkActive());
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [checkActive, rendered]);

  // A dialog opened from an item (Rename, Delete …) hands focus back to the
  // item when it closes; if the item went meanwhile, focus its neighbour.
  useEffect(() => {
    if (dialogOpen || !awayInDialog.current) return;
    const timer = setTimeout(() => {
      awayInDialog.current = false;
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) focusFallback();
    }, 0);
    return () => clearTimeout(timer);
  }, [dialogOpen, focusFallback]);

  const onFocus = (event: FocusEvent<HTMLUListElement>) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>(TREE_ITEM_SELECTOR);
    if (!item?.dataset.treeKey) return;
    awayInDialog.current = false;
    focusInside.current = true;
    lastFocus.current = { key: item.dataset.treeKey, index: items().indexOf(item) };
    if (item.dataset.treeKey !== activeKey) setActiveKey(item.dataset.treeKey);
  };

  const onBlur = (event: FocusEvent<HTMLUListElement>) => {
    const next = event.relatedTarget as HTMLElement | null;
    if (next && tree.current?.contains(next)) return;
    if (!next) {
      // Focus going nowhere: a click on the page, or the item was removed
      // (some browsers send a blur then, some do not). Only a removal is a
      // loss to repair.
      const left = event.target as HTMLElement;
      setTimeout(() => {
        if (left.isConnected) {
          focusInside.current = false;
          return;
        }
        const active = document.activeElement;
        if (!active || active === document.body) focusFallback();
      }, 0);
      return;
    }
    // Focus that leaves on purpose (Tab, a click on a control) is not lost.
    focusInside.current = false;
    const into = next?.closest("dialog");
    // Into a dialog an item opened, not the drawer the tree sits in.
    if (into && !into.contains(tree.current)) awayInDialog.current = true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const item = (event.target as HTMLElement).closest<HTMLElement>(TREE_ITEM_SELECTOR);
    if (!item || !tree.current?.contains(item)) return;
    const list = items();
    const index = list.indexOf(item);
    const level = Number(item.getAttribute("aria-level") ?? "1");
    const expanded = item.getAttribute("aria-expanded");
    const move = (target: HTMLElement | undefined) => {
      event.preventDefault();
      target?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        move(list[index + 1]);
        return;
      case "ArrowUp":
        move(list[index - 1]);
        return;
      case "Home":
        move(list[0]);
        return;
      case "End":
        move(list[list.length - 1]);
        return;
      case "ArrowRight": {
        event.preventDefault();
        if (expanded === "false") toggle.current(item, true);
        else if (expanded === "true") {
          const child = list[index + 1];
          if (child && Number(child.getAttribute("aria-level")) === level + 1) child.focus();
        }
        return;
      }
      case "ArrowLeft": {
        event.preventDefault();
        if (expanded === "true") {
          toggle.current(item, false);
          return;
        }
        const parent = item.closest('[role="group"]')?.parentElement?.querySelector<HTMLElement>(`:scope > ${TREE_ITEM_SELECTOR}`);
        parent?.focus();
        return;
      }
      case " ":
        if (typeahead.current.text && Date.now() - typeahead.current.at < TYPEAHEAD_RESET_MS) break;
        event.preventDefault();
        // Space runs an action item ("More folders…", Retry); a link
        // follows only on Enter (and Space must not scroll).
        if (item.tagName !== "A") item.click();
        return;
      case "Enter":
        // A link follows itself; an action item runs.
        if (item.tagName !== "A") {
          event.preventDefault();
          item.click();
        }
        return;
    }
    // `/` stays the sidebar's search key (§ 4.4).
    if (event.key.length !== 1 || event.key === "/") return;
    event.preventDefault();
    const state = typeahead.current;
    const now = Date.now();
    state.text = now - state.at < TYPEAHEAD_RESET_MS ? state.text + event.key.toLowerCase() : event.key.toLowerCase();
    state.at = now;
    const repeated = state.text.split("").every((ch) => ch === state.text[0]);
    const query = repeated ? state.text[0] : state.text;
    const start = repeated ? index + 1 : index;
    for (let offset = 0; offset < list.length; offset += 1) {
      const candidate = list[(start + offset) % list.length];
      if ((candidate.dataset.label ?? "").toLowerCase().startsWith(query)) {
        candidate.focus();
        return;
      }
    }
  };

  return { ref: tree, activeKey, onFocus, onBlur, onKeyDown };
}
