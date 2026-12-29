"use client";

import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight } from "lucide-react";
import { isContextMenuKey } from "@/lib/keyboard";
import { cx } from "./styles";

/*
 * Menu button and menu (WAI-ARIA APG menu button + menu patterns,
 * docs/design/ui-refresh.md § 3.5, § 4.4, § 6). A View primitive: it holds
 * open state, focus and keys, never data.
 *
 * - The trigger is the caller's button; the menu adds `aria-haspopup="menu"`,
 *   `aria-expanded` and, while open, `aria-controls`.
 * - Enter, Space or ArrowDown on the trigger opens on the first item; ArrowUp
 *   on the last. A pointer click opens with focus on the menu itself, so a
 *   following arrow key starts at the top.
 * - Inside: ArrowUp/ArrowDown (wrapping), Home/End, typeahead, Enter/Space to
 *   activate; ArrowRight/Enter/Space opens a submenu, ArrowLeft or Escape
 *   closes it. Escape closes the menu and returns focus to the trigger; Tab
 *   closes it and moves on from the trigger; a press outside closes it.
 * - Every key pressed in the menu stays in the menu: none reaches Explorer's
 *   window shortcuts (Escape clearing the selection, Delete, Mod+A …), and
 *   Escape's default is prevented so an enclosing modal `<dialog>` stays open.
 * - The popup is positioned `fixed` within the viewport (8 px margin), flips
 *   above the trigger when there is more room there, and scrolls when taller
 *   than the room it has. It is portalled into the trigger's open `<dialog>`
 *   when there is one (the top layer would otherwise cover it and make it
 *   inert), else into `document.body`.
 * - Items are at least 44 px tall below 768 px. There are no transitions.
 */

const GAP = 4;
const MARGIN = 8;
const TYPEAHEAD_RESET_MS = 500;
const ITEM_SELECTOR = "[data-menu-item]";

type InitialFocus = "first" | "last" | "menu";

interface RootContextValue {
  /** Close every level. `returnFocus` moves focus back to the trigger. */
  closeAll: (returnFocus: boolean) => void;
}

interface LevelContextValue {
  /** The open submenu's id at this level, if any. */
  openSub: string | null;
  /** Open a submenu (closing any sibling), optionally focusing into it. */
  openSubmenu: (id: string, focus: InitialFocus | null) => void;
  closeSubmenu: () => void;
  /** How a just-opened submenu at this level should take focus. */
  pendingFocus: React.MutableRefObject<InitialFocus | null>;
}

const RootContext = createContext<RootContextValue | null>(null);
const LevelContext = createContext<LevelContextValue | null>(null);

function useRootContext(component: string): RootContextValue {
  const ctx = useContext(RootContext);
  if (!ctx) throw new Error(`${component} must be rendered inside a <Menu>.`);
  return ctx;
}

function useLevelContext(component: string): LevelContextValue {
  const ctx = useContext(LevelContext);
  if (!ctx) throw new Error(`${component} must be rendered inside a <Menu>.`);
  return ctx;
}

/** The items that belong to `level` itself, not to a submenu inside it. */
function levelItems(level: HTMLElement): HTMLElement[] {
  return Array.from(level.querySelectorAll<HTMLElement>(ITEM_SELECTOR)).filter(
    (item) => item.closest('[role="menu"]') === level,
  );
}

function focusItem(level: HTMLElement, which: "first" | "last") {
  const items = levelItems(level);
  const item = which === "first" ? items[0] : items[items.length - 1];
  (item ?? level).focus();
}

/**
 * Activate an item from the keyboard: a click with `detail: 0`, as browsers
 * send for a keyboard-activated button, so a submenu item can tell it apart
 * from a pointer click (`HTMLElement.click()` does not promise that).
 */
function keyboardClick(item: HTMLElement) {
  item.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
}

function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(node);
      else if (ref && typeof ref === "object") (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
}

/** Viewport-clamped coordinates for a popup of `box` size beside `anchor`. */
export function placeMenu(
  anchor: { top: number; bottom: number; left: number; right: number },
  box: { width: number; height: number },
  viewport: { width: number; height: number },
  placement: "below-start" | "below-end" | "side",
): { top: number; left: number; maxHeight: number } {
  const maxWidthLeft = viewport.width - box.width - MARGIN;
  let top: number;
  let maxHeight: number;
  let left: number;
  if (placement === "side") {
    // Beside the parent item, preferring the right; overlap it when neither
    // side has room (a narrow screen), but never leave the viewport.
    left = anchor.right + 1 + box.width <= viewport.width - MARGIN ? anchor.right + 1 : anchor.left - 1 - box.width;
    maxHeight = viewport.height - 2 * MARGIN;
    top = Math.min(anchor.top - GAP, viewport.height - MARGIN - Math.min(box.height, maxHeight));
  } else {
    const below = anchor.bottom + GAP;
    const roomBelow = viewport.height - MARGIN - below;
    const roomAbove = anchor.top - GAP - MARGIN;
    if (box.height > roomBelow && roomAbove > roomBelow) {
      maxHeight = roomAbove;
      top = anchor.top - GAP - Math.min(box.height, roomAbove);
    } else {
      maxHeight = roomBelow;
      top = below;
    }
    left = placement === "below-end" ? anchor.right - box.width : anchor.left;
  }
  left = Math.max(MARGIN, Math.min(left, maxWidthLeft));
  top = Math.max(MARGIN, top);
  return { top: Math.round(top), left: Math.round(left), maxHeight: Math.max(0, Math.floor(maxHeight)) };
}

/** What a popup opens beside: an element's box, or a point (a pointer). */
type AnchorRect = { top: number; bottom: number; left: number; right: number };

function usePositioned(
  open: boolean,
  popupRef: React.RefObject<HTMLElement | null>,
  anchor: () => AnchorRect | null,
  placement: "below-start" | "below-end" | "side",
) {
  const position = useCallback(() => {
    const popup = popupRef.current;
    const anchorRect = anchor();
    if (!popup || !anchorRect) return;
    popup.style.maxHeight = "";
    const { top, left, maxHeight } = placeMenu(
      anchorRect,
      { width: popup.offsetWidth, height: popup.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      placement,
    );
    popup.style.top = `${top}px`;
    popup.style.left = `${left}px`;
    popup.style.maxHeight = `${maxHeight}px`;
  }, [popupRef, anchor, placement]);

  useLayoutEffect(() => {
    if (!open) return;
    position();
    const onScroll = (event: Event) => {
      // The menu scrolling its own items keeps it where it is.
      if (event.target instanceof Node && popupRef.current?.contains(event.target)) return;
      position();
    };
    window.addEventListener("resize", position);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, position, popupRef]);
}

const popupClasses = cx(
  "fixed z-[1000] min-w-[180px] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain",
  "rounded-[var(--radius-panel)] border border-border bg-bg-secondary py-1 text-text-primary shadow-md",
);

/** The keyboard handling one menu level owns. */
function useLevelKeys(
  level: React.RefObject<HTMLDivElement | null>,
  { onEscape, onArrowLeft, onTab }: { onEscape: () => void; onArrowLeft?: () => void; onTab: () => void },
) {
  const typeahead = useRef({ text: "", at: 0 });

  return (event: KeyboardEvent<HTMLDivElement>) => {
    // The menu owns the keyboard while focus is in it: nothing reaches the
    // page's shortcuts or an enclosing dialog.
    event.stopPropagation();
    const el = level.current;
    if (!el || (event.target as Element).closest('[role="menu"]') !== el) return;
    const items = levelItems(el);
    const current = items.indexOf(event.target as HTMLElement);
    const move = (index: number) => {
      const item = items[(index + items.length) % items.length];
      item?.focus();
    };

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(current < 0 ? 0 : current + 1);
        return;
      case "ArrowUp":
        event.preventDefault();
        move(current < 0 ? items.length - 1 : current - 1);
        return;
      case "Home":
      case "PageUp":
        event.preventDefault();
        move(0);
        return;
      case "End":
      case "PageDown":
        event.preventDefault();
        move(items.length - 1);
        return;
      case "Escape":
        // preventDefault keeps a modal <dialog> from treating it as cancel.
        event.preventDefault();
        onEscape();
        return;
      case "ArrowLeft":
        if (onArrowLeft) {
          event.preventDefault();
          onArrowLeft();
        }
        return;
      case "Tab":
        // Close and hand focus to the trigger; the browser's own Tab then
        // moves on from there, so focus lands next to (or before) the
        // trigger instead of at the end of the document.
        onTab();
        return;
      case "Enter":
      case "ArrowRight":
        if (current >= 0 && (event.key === "Enter" || items[current].getAttribute("aria-haspopup") === "menu")) {
          event.preventDefault();
          keyboardClick(items[current]);
        }
        return;
      case " ":
        if (typeahead.current.text && Date.now() - typeahead.current.at < TYPEAHEAD_RESET_MS) break;
        event.preventDefault();
        if (current >= 0) keyboardClick(items[current]);
        return;
    }

    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const state = typeahead.current;
    const now = Date.now();
    state.text = now - state.at < TYPEAHEAD_RESET_MS ? state.text + event.key.toLowerCase() : event.key.toLowerCase();
    state.at = now;
    const label = (item: HTMLElement) => (item.dataset.textValue ?? item.textContent ?? "").trim().toLowerCase();
    // Repeating one letter cycles through the items that start with it.
    const repeated = state.text.split("").every((ch) => ch === state.text[0]);
    const query = repeated ? state.text[0] : state.text;
    const start = repeated || current < 0 ? current + 1 : current;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[(start + i) % items.length];
      if (label(item).startsWith(query)) {
        item.focus();
        return;
      }
    }
  };
}

function useLevelState(): LevelContextValue {
  const [openSub, setOpenSub] = useState<string | null>(null);
  const pendingFocus = useRef<InitialFocus | null>(null);
  return useMemo(
    () => ({
      openSub,
      pendingFocus,
      openSubmenu: (id: string, focus: InitialFocus | null) => {
        pendingFocus.current = focus;
        setOpenSub(id);
      },
      closeSubmenu: () => setOpenSub(null),
    }),
    [openSub],
  );
}

/**
 * Pointer movement over a level highlights (focuses) the item under it and
 * opens or closes submenus, so the pointer and the keyboard share one
 * highlighted item.
 */
function onLevelPointerMove(event: PointerEvent<HTMLDivElement>, level: LevelContextValue) {
  if (event.pointerType === "touch") return;
  const el = event.currentTarget;
  const item = (event.target as Element).closest<HTMLElement>(ITEM_SELECTOR);
  if (!item || item.closest('[role="menu"]') !== el) return;
  if (document.activeElement !== item) item.focus();
  const sub = item.dataset.submenuId;
  if (sub) {
    if (level.openSub !== sub && item.getAttribute("aria-disabled") !== "true") level.openSubmenu(sub, null);
  } else if (level.openSub) {
    level.closeSubmenu();
  }
}

/**
 * Focus landing on another item of a level (arrow keys, Home/End,
 * typeahead, pointer) closes the submenu open at that level, so an open
 * submenu always belongs to the focused item.
 */
function onLevelFocus(event: FocusEvent<HTMLDivElement>, level: LevelContextValue) {
  const target = event.target as HTMLElement;
  if (target.closest('[role="menu"]') !== event.currentTarget) return;
  if (level.openSub && target.dataset.submenuId !== level.openSub) level.closeSubmenu();
}

export interface MenuProps {
  /**
   * The menu button: one element that renders a `<button>` and forwards
   * props and `ref` to it (`Button`, `IconButton` or a plain `<button>`).
   * Its accessible name names the menu unless `label` is given.
   */
  trigger: ReactElement<Record<string, unknown>>;
  children: ReactNode;
  /** The menu's accessible name, when the trigger's name does not fit. */
  label?: string;
  /** Align the menu's start or end edge with the trigger's (default start). */
  align?: "start" | "end";
  /**
   * Static content above the items (e.g. the signed-in user). It is outside
   * the `menu` role and becomes the menu's accessible description.
   */
  header?: ReactNode;
  className?: string;
}

/** A menu button and its menu. */
export function Menu({ trigger, children, label, align = "start", header, className }: MenuProps) {
  const generatedId = useId();
  const menuId = `${generatedId}-menu`;
  const headerId = `${generatedId}-header`;
  const triggerProps = isValidElement(trigger) ? trigger.props : {};
  const triggerId = (triggerProps.id as string | undefined) ?? `${generatedId}-trigger`;
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const initialFocus = useRef<InitialFocus>("menu");
  const pointerIntent = useRef(false);
  const level = useLevelState();

  const show = useCallback((focus: InitialFocus) => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;
    initialFocus.current = focus;
    // Inside a modal dialog the popup must live in the dialog (top layer).
    setContainer(triggerEl.closest<HTMLElement>("dialog[open]") ?? document.body);
    setOpen(true);
  }, []);

  const closeAll = useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      level.closeSubmenu();
      // Synchronously, so a Tab keydown's default action starts from the
      // trigger and an item's action that moves focus itself wins.
      if (returnFocus) triggerRef.current?.focus();
    },
    [level],
  );

  const root = useMemo<RootContextValue>(() => ({ closeAll }), [closeAll]);

  const triggerRect = useCallback(() => triggerRef.current?.getBoundingClientRect() ?? null, []);
  usePositioned(open, popupRef, triggerRect, align === "end" ? "below-end" : "below-start");

  // Initial focus once the popup is in place.
  useEffect(() => {
    if (!open || !menuRef.current) return;
    if (initialFocus.current === "menu") menuRef.current.focus();
    else focusItem(menuRef.current, initialFocus.current);
  }, [open]);

  // A press outside the trigger and the menu closes it without moving focus,
  // so the press lands where it was aimed.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (popupRef.current?.contains(target) || triggerRef.current?.contains(target))) return;
      closeAll(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, closeAll]);

  const onKeyDown = useLevelKeys(menuRef, {
    onEscape: () => closeAll(true),
    onTab: () => closeAll(true),
  });

  const callTrigger = (name: string, event: unknown) => {
    const handler = triggerProps[name];
    if (typeof handler === "function") handler(event);
  };

  const triggerElement = isValidElement(trigger)
    ? cloneElement(trigger, {
        id: triggerId,
        ref: mergeRefs(triggerRef, triggerProps.ref as Ref<HTMLButtonElement> | undefined),
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": open ? menuId : undefined,
        onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
          pointerIntent.current = true;
          callTrigger("onPointerDown", event);
        },
        onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
          callTrigger("onKeyDown", event);
          if (event.defaultPrevented) return;
          pointerIntent.current = false;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show(event.key === "ArrowDown" ? "first" : "last");
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            closeAll(true);
          }
        },
        onClick: (event: MouseEvent<HTMLButtonElement>) => {
          callTrigger("onClick", event);
          if (event.defaultPrevented) return;
          if (open) {
            closeAll(true);
            return;
          }
          // Enter and Space click a button with `detail === 0`; open on the
          // first item for them, and on the menu itself for a pointer.
          const keyboard = !pointerIntent.current || event.detail === 0;
          pointerIntent.current = false;
          show(keyboard ? "first" : "menu");
        },
      })
    : trigger;

  const popup =
    open && container
      ? createPortal(
          <RootContext.Provider value={root}>
            <LevelContext.Provider value={level}>
              <div
                ref={popupRef}
                className={cx(popupClasses, className)}
                data-menu-popup=""
                // Clicks inside stay inside: the popup is portalled, but React
                // still bubbles its events to the trigger's ancestors.
                onClick={(event) => event.stopPropagation()}
              >
                {header ? (
                  <>
                    <div id={headerId}>{header}</div>
                    <div role="presentation" className="my-1 border-t border-border-subtle" />
                  </>
                ) : null}
                <div
                  ref={menuRef}
                  id={menuId}
                  role="menu"
                  tabIndex={-1}
                  aria-label={label}
                  aria-labelledby={label ? undefined : triggerId}
                  aria-describedby={header ? headerId : undefined}
                  className="outline-none"
                  onKeyDown={onKeyDown}
                  onPointerMove={(event) => onLevelPointerMove(event, level)}
                  onFocus={(event) => onLevelFocus(event, level)}
                  onBlur={(event) => {
                    // Focus leaving for somewhere other than the menu or its
                    // trigger (a click on another control, a script) closes it.
                    const next = event.relatedTarget as Node | null;
                    if (!next) return;
                    if (popupRef.current?.contains(next) || triggerRef.current?.contains(next)) return;
                    closeAll(false);
                  }}
                >
                  {children}
                </div>
              </div>
            </LevelContext.Provider>
          </RootContext.Provider>,
          container,
        )
      : null;

  return (
    <>
      {triggerElement}
      {popup}
    </>
  );
}

/**
 * Where a context menu opens. `element` is what it is for (the row or item
 * that was right-clicked or that had focus); `point` is the pointer, when a
 * pointer opened it. Without a point it opens below the element.
 */
export interface ContextMenuAnchor {
  element: HTMLElement;
  point?: { x: number; y: number };
}

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]";

export interface ContextMenuState {
  /** Where the open menu is anchored; null while closed. */
  anchor: ContextMenuAnchor | null;
  /** For the element's `onContextMenu`: opens at the pointer. */
  onContextMenu: (event: MouseEvent<HTMLElement>) => void;
  /** For the element's `onKeyDown`: Shift+F10 or the ContextMenu key opens
   *  below the focused element. Returns whether it handled the key. */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => boolean;
  close: () => void;
}

/**
 * Open state for a `ContextMenu`. `onOpen` runs as it opens (selecting the
 * row it is for, say). `canOpen` says whether the menu would have any item
 * (asked at each request, and while open): when it would not, a right-click
 * stays the browser's and Shift+F10 does nothing, and an open menu whose
 * items have all gone closes, so no empty menu is ever kept to pop up later
 * at a stale place. The ContextMenu key also sends the browser's own
 * `contextmenu` event, which never moves a menu it already opened.
 */
export function useContextMenu(onOpen?: () => void, canOpen?: () => boolean): ContextMenuState {
  const [anchor, setAnchor] = useState<ContextMenuAnchor | null>(null);
  const openedByKey = useRef(false);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const canOpenRef = useRef(canOpen);
  canOpenRef.current = canOpen;
  const available = () => canOpenRef.current?.() ?? true;

  const onContextMenu = useCallback((event: MouseEvent<HTMLElement>) => {
    if (openedByKey.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!(canOpenRef.current?.() ?? true)) return;
    event.preventDefault();
    event.stopPropagation();
    onOpenRef.current?.();
    setAnchor({ element: event.currentTarget, point: { x: event.clientX, y: event.clientY } });
  }, []);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (!isContextMenuKey(event) || event.defaultPrevented) return false;
    if (!(canOpenRef.current?.() ?? true)) return false;
    event.preventDefault();
    event.stopPropagation();
    const focused = event.target instanceof HTMLElement ? event.target : event.currentTarget;
    openedByKey.current = true;
    onOpenRef.current?.();
    setAnchor({ element: focused });
    return true;
  }, []);

  const close = useCallback(() => {
    openedByKey.current = false;
    setAnchor(null);
  }, []);

  // Every item went while it was open (a role change, say): close it.
  const open = anchor !== null;
  const empty = open && !available();
  useEffect(() => {
    if (empty) close();
  }, [empty, close]);

  return { anchor, onContextMenu, onKeyDown, close };
}

export interface ContextMenuProps {
  anchor: ContextMenuAnchor;
  /** Called when the menu closes; the owner stops rendering it. */
  onClose: () => void;
  /** The menu's accessible name ("Context menu for report.pdf"). */
  label: string;
  children: ReactNode;
  className?: string;
}

/**
 * A context menu (docs/design/ui-refresh.md § 3.5, § 6): the same menu as
 * `Menu`, opened at the pointer by a right-click or below the focused element
 * by Shift+F10 or the ContextMenu key (`isContextMenuKey`). The owner renders
 * it while open. From the keyboard focus starts on the first item, from a
 * pointer on the menu itself. Escape, Tab and choosing an item close it and
 * return focus to the element it is for when that can take focus (else to
 * where focus was before it opened); a press outside or focus moving away
 * closes it where focus lands. Keys pressed in it stay in it, as in `Menu`,
 * and a second context-menu request inside it (the ContextMenu key's own
 * `contextmenu` event, which follows focus into the menu) never opens the
 * browser's menu over it.
 */
export function ContextMenu({ anchor, onClose, label, children, className }: ContextMenuProps) {
  const menuId = `${useId()}-menu`;
  const popupRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const level = useLevelState();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const { element, point } = anchor;
  // Captured before the menu takes focus.
  const [opened] = useState(() => {
    const active = typeof document === "undefined" ? null : document.activeElement;
    return {
      returnTo: element.matches(FOCUSABLE) ? element : active instanceof HTMLElement && active !== document.body ? active : null,
      // Inside a modal dialog the popup must live in the dialog (top layer).
      container: typeof document === "undefined" ? null : element.closest<HTMLElement>("dialog[open]") ?? document.body,
    };
  });

  const closeAll = useCallback(
    (returnFocus: boolean) => {
      level.closeSubmenu();
      onCloseRef.current();
      if (returnFocus && opened.returnTo?.isConnected) opened.returnTo.focus();
    },
    [level, opened],
  );
  const root = useMemo<RootContextValue>(() => ({ closeAll }), [closeAll]);

  const anchorRect = useCallback((): AnchorRect | null => {
    if (point) return { top: point.y, bottom: point.y, left: point.x, right: point.x };
    return element.isConnected ? element.getBoundingClientRect() : null;
  }, [element, point]);
  usePositioned(true, popupRef, anchorRect, "below-start");

  const openedFromKeyboard = !point;
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    if (openedFromKeyboard) focusItem(menu, "first");
    else menu.focus();
  }, [openedFromKeyboard]);

  useEffect(() => {
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (target && popupRef.current?.contains(target)) return;
      closeAll(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [closeAll]);

  const onKeyDown = useLevelKeys(menuRef, {
    onEscape: () => closeAll(true),
    onTab: () => closeAll(true),
  });

  if (!opened.container) return null;
  return createPortal(
    <RootContext.Provider value={root}>
      <LevelContext.Provider value={level}>
        <div
          ref={popupRef}
          className={cx(popupClasses, className)}
          data-menu-popup=""
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            tabIndex={-1}
            aria-label={label}
            className="outline-none"
            onKeyDown={onKeyDown}
            onPointerMove={(event) => onLevelPointerMove(event, level)}
            onFocus={(event) => onLevelFocus(event, level)}
            onBlur={(event) => {
              const next = event.relatedTarget as Node | null;
              if (!next || popupRef.current?.contains(next)) return;
              closeAll(false);
            }}
          >
            {children}
          </div>
        </div>
      </LevelContext.Provider>
    </RootContext.Provider>,
    opened.container,
  );
}

const itemClasses = cx(
  "flex w-full cursor-default select-none items-center gap-2 px-3 py-1.5 text-left text-control outline-none",
  "focus:bg-bg-hover",
  // A visible ring as well as the fill: the hover fill alone is too faint
  // against the panel (and nearly invisible in high contrast).
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent",
  "aria-disabled:cursor-not-allowed aria-disabled:text-text-muted",
  "max-md:min-h-11",
);

interface ItemBaseProps {
  children: ReactNode;
  /** A leading icon, hidden from assistive tech. */
  icon?: ReactNode;
  /** Focusable but not activatable, as the APG asks of disabled items. */
  disabled?: boolean;
  /** The typeahead text, when the visible text is not plain. */
  textValue?: string;
  className?: string;
}

function ItemContent({ icon, indicator, children }: { icon?: ReactNode; indicator?: ReactNode; children: ReactNode }) {
  return (
    <>
      {indicator !== undefined ? (
        <span aria-hidden="true" className="inline-flex w-4 shrink-0 justify-center">
          {indicator}
        </span>
      ) : null}
      {icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">{children}</span>
    </>
  );
}

function useActivate(disabled: boolean | undefined, action: (() => void) | undefined) {
  const root = useRootContext("MenuItem");
  return (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (disabled) return;
    // Focus goes back to the trigger first, so an action that opens a dialog
    // (which restores focus to the trigger on close) or focuses something
    // itself keeps that focus.
    root.closeAll(true);
    action?.();
  };
}

export interface MenuItemProps extends ItemBaseProps {
  onSelect?: () => void;
  /** Destructive action: danger text. */
  danger?: boolean;
}

/** An action (`menuitem`). Activating it closes the menu. */
export function MenuItem({ children, icon, disabled, textValue, className, onSelect, danger }: MenuItemProps) {
  const activate = useActivate(disabled, onSelect);
  return (
    <div
      role="menuitem"
      tabIndex={-1}
      aria-disabled={disabled || undefined}
      data-menu-item=""
      data-text-value={textValue}
      onClick={activate}
      className={cx(itemClasses, danger && !disabled ? "text-danger" : !disabled && "text-text-primary", className)}
    >
      <ItemContent icon={icon}>{children}</ItemContent>
    </div>
  );
}

interface RadioGroupContextValue {
  value: string;
  onValueChange: (value: string) => void;
}

const RadioGroupContext = createContext<RadioGroupContextValue | null>(null);

function GroupLabel({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={id} role="presentation" className="px-3 py-1.5 text-meta font-medium uppercase tracking-wide text-text-muted">
      {children}
    </div>
  );
}

export interface MenuGroupProps {
  /** A visible group heading, which also names the group. */
  label?: ReactNode;
  /** An accessible name without a visible heading. */
  "aria-label"?: string;
  children: ReactNode;
}

/** A labelled group of items (`group`). */
export function MenuGroup({ label, "aria-label": ariaLabel, children }: MenuGroupProps) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={label ? id : undefined} aria-label={label ? undefined : ariaLabel}>
      {label ? <GroupLabel id={id}>{label}</GroupLabel> : null}
      {children}
    </div>
  );
}

export interface MenuRadioGroupProps<V extends string> extends MenuGroupProps {
  value: V;
  onValueChange: (value: V) => void;
}

/** One-of-many choices (`group` of `menuitemradio`), e.g. theme or sort. */
export function MenuRadioGroup<V extends string>({ value, onValueChange, ...group }: MenuRadioGroupProps<V>) {
  const ctx = useMemo<RadioGroupContextValue>(
    () => ({ value, onValueChange: onValueChange as (value: string) => void }),
    [value, onValueChange],
  );
  return (
    <RadioGroupContext.Provider value={ctx}>
      <MenuGroup {...group} />
    </RadioGroupContext.Provider>
  );
}

export interface MenuRadioItemProps extends ItemBaseProps {
  value: string;
}

/** A choice in a `MenuRadioGroup`; the current one is checked. */
export function MenuRadioItem({ value, children, icon, disabled, textValue, className }: MenuRadioItemProps) {
  const group = useContext(RadioGroupContext);
  if (!group) throw new Error("MenuRadioItem must be rendered inside a <MenuRadioGroup>.");
  const checked = group.value === value;
  const activate = useActivate(disabled, () => group.onValueChange(value));
  return (
    <div
      role="menuitemradio"
      tabIndex={-1}
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      data-menu-item=""
      data-text-value={textValue}
      onClick={activate}
      className={cx(itemClasses, !disabled && "text-text-primary", className)}
    >
      <ItemContent icon={icon} indicator={checked ? <Check size={14} /> : null}>
        {children}
      </ItemContent>
    </div>
  );
}

export interface MenuCheckboxItemProps extends ItemBaseProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/** An on/off option (`menuitemcheckbox`). */
export function MenuCheckboxItem({ checked, onCheckedChange, children, icon, disabled, textValue, className }: MenuCheckboxItemProps) {
  const activate = useActivate(disabled, () => onCheckedChange(!checked));
  return (
    <div
      role="menuitemcheckbox"
      tabIndex={-1}
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      data-menu-item=""
      data-text-value={textValue}
      onClick={activate}
      className={cx(itemClasses, !disabled && "text-text-primary", className)}
    >
      <ItemContent icon={icon} indicator={checked ? <Check size={14} /> : null}>
        {children}
      </ItemContent>
    </div>
  );
}

/** A divider between groups (`separator`). */
export function MenuSeparator() {
  return <div role="separator" className="my-1 border-t border-border-subtle" />;
}

export interface MenuSubProps extends Omit<ItemBaseProps, "children"> {
  /** The submenu item's text, which also names the submenu. */
  label: ReactNode;
  children: ReactNode;
}

/**
 * An item that opens a submenu: ArrowRight, Enter, Space, a click or hover
 * open it; ArrowLeft or Escape close it and return to this item.
 */
export function MenuSub({ label, children, icon, disabled, textValue, className }: MenuSubProps) {
  const parent = useLevelContext("MenuSub");
  const root = useRootContext("MenuSub");
  const id = useId();
  const itemId = `${id}-item`;
  const subId = `${id}-menu`;
  const open = parent.openSub === subId;
  const itemRef = useRef<HTMLDivElement | null>(null);
  const subRef = useRef<HTMLDivElement | null>(null);
  const level = useLevelState();
  const { closeSubmenu: closeOwnSubmenu } = level;

  const close = useCallback(() => {
    closeOwnSubmenu();
    parent.closeSubmenu();
    itemRef.current?.focus();
  }, [closeOwnSubmenu, parent]);

  const itemRect = useCallback(() => itemRef.current?.getBoundingClientRect() ?? null, []);
  usePositioned(open, subRef, itemRect, "side");

  useEffect(() => {
    if (!open) {
      closeOwnSubmenu();
      return;
    }
    const focus = parent.pendingFocus.current;
    parent.pendingFocus.current = null;
    if (focus && subRef.current) focusItem(subRef.current, focus === "last" ? "last" : "first");
  }, [open, parent.pendingFocus, closeOwnSubmenu]);

  const onKeyDown = useLevelKeys(subRef, { onEscape: close, onArrowLeft: close, onTab: () => root.closeAll(true) });

  return (
    <div role="none">
      <div
        ref={itemRef}
        id={itemId}
        role="menuitem"
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? subId : undefined}
        aria-disabled={disabled || undefined}
        data-menu-item=""
        data-submenu-id={subId}
        data-text-value={textValue}
        onClick={(event) => {
          event.stopPropagation();
          if (disabled) return;
          // Keyboard activation (Enter, Space, ArrowRight) moves into the
          // submenu; a pointer only opens it.
          parent.openSubmenu(subId, event.detail === 0 ? "first" : null);
        }}
        className={cx(itemClasses, !disabled && "text-text-primary", className)}
      >
        <ItemContent icon={icon}>{label}</ItemContent>
        <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
      </div>
      {open ? (
        <LevelContext.Provider value={level}>
          <div
            ref={subRef}
            id={subId}
            role="menu"
            tabIndex={-1}
            aria-labelledby={itemId}
            className={cx(popupClasses, "outline-none")}
            onKeyDown={onKeyDown}
            onPointerMove={(event) => onLevelPointerMove(event, level)}
            onFocus={(event) => onLevelFocus(event, level)}
          >
            {children}
          </div>
        </LevelContext.Provider>
      ) : null}
    </div>
  );
}
