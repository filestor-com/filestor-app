"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { cx, focusRing, touchTarget } from "./styles";

/**
 * Tabs (WAI-ARIA tabs pattern; docs/design/ui-refresh.md § 3.5):
 * `tablist` / `tab` / `tabpanel` with `aria-selected`, `aria-controls` and
 * `aria-labelledby`, a roving tab stop, and Left/Right (Up/Down when
 * vertical), Home and End to move between tabs.
 *
 * - **automatic** activation (default) selects a tab when it receives focus.
 *   Use it when panels are already loaded and cheap to show (dialog tabs).
 * - **manual** activation only moves focus; Enter or Space selects. Use it
 *   when showing a panel costs something — note tabs mount an editor and
 *   fetch the note, so arrowing past five tabs must not open five notes.
 *
 * A closable tab keeps its close button *beside* the `tab`, never inside it
 * (an interactive control inside a tab is not reachable or announced
 * reliably). The close button is pointer-only (`tabIndex=-1`) and labelled;
 * keyboard users press Delete or Backspace on the focused tab
 * (`aria-keyshortcuts="Delete"`). Pressing Close never takes focus. When
 * the closed tab had focus, or closing left focus nowhere (its panel's
 * editor unmounted), focus moves to the following tab, else the previous
 * one, else `emptyFocusRef`.
 *
 * This is a View primitive: which tabs exist and which is selected belong
 * to the caller (for note tabs, `lib/notes/store.ts`).
 */

export type TabsActivation = "automatic" | "manual";
export type TabsOrientation = "horizontal" | "vertical";

interface PendingFocus {
  closed: string;
  next: string | null;
  /**
   * "always": focus was on the closing tab (or its close button), so it
   * follows to the neighbour. "if-lost": the close came from elsewhere
   * (e.g. a Close click that did not take focus, as on WebKit), so focus
   * moves only if the close left it on nothing, e.g. the closed note's
   * editor unmounted with it.
   */
  mode: "always" | "if-lost";
}

interface TabsContextValue {
  baseId: string;
  value: string | null;
  activation: TabsActivation;
  orientation: TabsOrientation;
  panels: "all" | "selected";
  select: (value: string) => void;
  requestClose: (value: string, onClose: () => void) => void;
  listRef: RefObject<HTMLDivElement | null>;
  /** The tab that is the tab stop when no tab is selected. */
  fallbackStop: string | null;
  setFallbackStop: (value: string | null) => void;
  /**
   * The tab holding focus while focus is in the list. It is the only tab
   * stop then, so with manual activation Tab and Shift+Tab leave the list
   * from whichever tab has focus, not via the selected one.
   */
  focusedValue: string | null;
  setFocusedValue: (value: string | null) => void;
}

const TabsContext = createContext<TabsContextValue | null>(null);
const TabListVariantContext = createContext<"line" | "enclosed">("line");

function useTabs(component: string): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error(`${component} must be used inside <Tabs>`);
  return ctx;
}

/**
 * A DOM id for a tab or panel. Values may be storage paths with spaces and
 * punctuation, which are not valid in an id reference list; every character
 * outside `[A-Za-z0-9-]` is escaped as `_<hex>_`, which keeps the mapping
 * one-to-one.
 */
export function tabDomId(baseId: string, kind: "tab" | "panel", value: string): string {
  const safe = Array.from(value, (char) =>
    /[A-Za-z0-9-]/.test(char) ? char : `_${char.codePointAt(0)!.toString(16)}_`,
  ).join("");
  return `${baseId}-${kind}-${safe}`;
}

const TAB_SELECTOR = '[role="tab"]:not([disabled])';

/**
 * Scrolls the list (never the page) along its orientation so a tab and its
 * close button are in view, clear of the horizontal strip's edge scroll
 * buttons, which the list's scroll padding reserves.
 */
function revealTab(list: HTMLElement | null, tab: HTMLElement) {
  if (!list) return;
  const vertical = list.getAttribute("aria-orientation") === "vertical";
  const item = tab.closest<HTMLElement>("[data-tab-item]") ?? tab;
  const style = typeof window.getComputedStyle === "function" ? window.getComputedStyle(list) : null;
  const pad = (side: "Left" | "Right" | "Top" | "Bottom") =>
    parseFloat(style?.[`scrollPadding${side}`] ?? "") || 0;
  const listRect = list.getBoundingClientRect();
  const itemRect = item.getBoundingClientRect();
  if (vertical) {
    const start = listRect.top + pad("Top");
    const end = listRect.bottom - pad("Bottom");
    if (itemRect.top < start) list.scrollTop -= start - itemRect.top;
    else if (itemRect.bottom > end) list.scrollTop += itemRect.bottom - end;
    return;
  }
  const start = listRect.left + pad("Left");
  const end = listRect.right - pad("Right");
  if (itemRect.left < start) list.scrollLeft -= start - itemRect.left;
  else if (itemRect.right > end) list.scrollLeft += itemRect.right - end;
}

function tabElements(list: HTMLElement | null): HTMLElement[] {
  return list ? Array.from(list.querySelectorAll<HTMLElement>(TAB_SELECTOR)) : [];
}

function findTab(list: HTMLElement | null, value: string): HTMLElement | undefined {
  return tabElements(list).find((el) => el.dataset.tabValue === value);
}

export interface TabsProps {
  /** The selected tab, or null when none is (e.g. no note open). */
  value: string | null;
  onValueChange: (value: string) => void;
  /** Default "automatic"; see the module comment for when to pick "manual". */
  activation?: TabsActivation;
  orientation?: TabsOrientation;
  /**
   * "all" (default): a `TabPanel` is rendered for every tab (inactive ones
   * hidden), so every tab points `aria-controls` at its panel. "selected":
   * only the selected tab's panel is rendered (note tabs), so only the
   * selected tab carries `aria-controls`.
   */
  panels?: "all" | "selected";
  /** Where focus goes when the focused tab was the last one and closed. */
  emptyFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

/** Context provider only; it renders no element of its own. */
export function Tabs({
  value,
  onValueChange,
  activation = "automatic",
  orientation = "horizontal",
  panels = "all",
  emptyFocusRef,
  children,
}: TabsProps) {
  const baseId = useId().replace(/:/g, "");
  const listRef = useRef<HTMLDivElement | null>(null);
  const pending = useRef<PendingFocus | null>(null);
  const [fallbackStop, setFallbackStop] = useState<string | null>(null);
  const [focusedValue, setFocusedValue] = useState<string | null>(null);
  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;
  const valueRef = useRef(value);
  valueRef.current = value;

  const select = useCallback((next: string) => {
    if (next !== valueRef.current) onValueChangeRef.current(next);
  }, []);

  const requestClose = useCallback((closed: string, onClose: () => void) => {
    const tabs = tabElements(listRef.current);
    const index = tabs.findIndex((el) => el.dataset.tabValue === closed);
    const item = tabs[index]?.closest<HTMLElement>("[data-tab-item]");
    const active = typeof document === "undefined" ? null : document.activeElement;
    // Not inferred from the click having focused the close button: WebKit
    // does not focus buttons on click.
    const neighbour = tabs[index + 1] ?? tabs[index - 1];
    pending.current = {
      closed,
      next: neighbour?.dataset.tabValue ?? null,
      mode: item && active && item.contains(active) ? "always" : "if-lost",
    };
    onClose();
  }, []);

  // After the owner re-renders: if the closed tab is gone, focus its
  // neighbour (or the empty-state target) when focus was on it or is now
  // lost; if the owner declined to close it, drop the request so a later
  // render never steals focus.
  useEffect(() => {
    const request = pending.current;
    if (!request) return;
    pending.current = null;
    const list = listRef.current;
    if (list && list.isConnected && findTab(list, request.closed)) return;
    if (request.mode === "if-lost") {
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return;
    }
    const next = request.next ? findTab(list, request.next) : undefined;
    if (next) next.focus();
    else emptyFocusRef?.current?.focus();
  });

  const ctx = useMemo<TabsContextValue>(
    () => ({
      baseId,
      value,
      activation,
      orientation,
      panels,
      select,
      requestClose,
      listRef,
      fallbackStop,
      setFallbackStop,
      focusedValue,
      setFocusedValue,
    }),
    [baseId, value, activation, orientation, panels, select, requestClose, fallbackStop, focusedValue],
  );
  return <TabsContext.Provider value={ctx}>{children}</TabsContext.Provider>;
}

export interface TabListProps {
  /** Names the tab list, e.g. "Open notes". */
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** "line" (default, an accent underline) or "enclosed" (file tabs). */
  variant?: "line" | "enclosed";
  className?: string;
  children: ReactNode;
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The row of tabs. Horizontally it scrolls rather than clipping: when tabs
 * overflow, the edge that hides tabs fades and shows a pointer scroll
 * button; keyboard focus and the selected tab are scrolled into view.
 */
export function TabList({
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  variant = "line",
  className,
  children,
}: TabListProps) {
  const ctx = useTabs("TabList");
  const { listRef, orientation, setFallbackStop, value, focusedValue, setFocusedValue } = ctx;
  const horizontal = orientation === "horizontal";
  const [overflow, setOverflow] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const list = listRef.current;
    if (!list || !horizontal) return;
    const start = list.scrollLeft > 1;
    const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
    setOverflow((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, [listRef, horizontal]);

  const resizeObserver = useRef<ResizeObserver | null>(null);

  // Keep the roving tab stop valid: with no selected tab, the first tab is
  // it. Then remeasure overflow, and watch the list *and every tab*: a tab
  // can widen without the list resizing (a web font swapping in, async
  // content), which changes scrollWidth with no notification for the list.
  useLayoutEffect(() => {
    const list = listRef.current;
    const tabs = tabElements(list);
    const hasSelected = value !== null && tabs.some((el) => el.dataset.tabValue === value);
    setFallbackStop(hasSelected ? null : (tabs[0]?.dataset.tabValue ?? null));
    // A focused tab that was removed no longer holds the tab stop.
    if (focusedValue !== null && !tabs.some((el) => el.dataset.tabValue === focusedValue)) setFocusedValue(null);
    measure();
    if (!list || !horizontal || typeof ResizeObserver === "undefined") return;
    resizeObserver.current ??= new ResizeObserver(measure);
    const observer = resizeObserver.current;
    observer.disconnect();
    observer.observe(list);
    list.querySelectorAll("[data-tab-item]").forEach((item) => observer.observe(item));
  });

  useEffect(
    () => () => {
      resizeObserver.current?.disconnect();
      resizeObserver.current = null;
    },
    [],
  );

  // Fonts are self-hosted with `display: swap`; remeasure once they load.
  useEffect(() => {
    if (!horizontal || typeof document === "undefined") return;
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts || typeof fonts.addEventListener !== "function") return;
    let live = true;
    fonts.addEventListener("loadingdone", measure);
    void fonts.ready?.then(() => {
      if (live) measure();
    });
    return () => {
      live = false;
      fonts.removeEventListener("loadingdone", measure);
    };
  }, [horizontal, measure]);

  useEffect(() => () => setFallbackStop(null), [setFallbackStop]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.getAttribute("role") !== "tab" || event.altKey || event.ctrlKey || event.metaKey) return;
    const tabs = tabElements(listRef.current);
    const index = tabs.indexOf(target);
    if (index === -1) return;
    const prevKey = horizontal ? "ArrowLeft" : "ArrowUp";
    const nextKey = horizontal ? "ArrowRight" : "ArrowDown";
    let next: HTMLElement | undefined;
    if (event.key === nextKey) next = tabs[(index + 1) % tabs.length];
    else if (event.key === prevKey) next = tabs[(index - 1 + tabs.length) % tabs.length];
    else if (event.key === "Home") next = tabs[0];
    else if (event.key === "End") next = tabs[tabs.length - 1];
    else if (event.key === "Enter" || event.key === " ") {
      // The native button activates the tab; the key stops here so it never
      // also opens an Explorer selection or fires another page shortcut.
      event.stopPropagation();
      return;
    } else return;
    // These keys belong to the tab list: never let them reach page-level
    // shortcuts (Explorer selection, notes commands).
    event.preventDefault();
    event.stopPropagation();
    // The tab's onFocus scrolls it into view and, with automatic
    // activation, selects it.
    next?.focus({ preventScroll: true });
  };

  const scroll = (direction: -1 | 1) => {
    const list = listRef.current;
    if (!list) return;
    list.scrollBy({
      left: direction * Math.max(list.clientWidth * 0.8, 80),
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  };

  const scrollButton = (direction: -1 | 1) => {
    const start = direction === -1;
    const Icon = start ? ChevronLeft : ChevronRight;
    return (
      // Pointer-only and never focused: keyboard users move with the arrow
      // keys, which scroll the focused tab into view, and assistive tech
      // reads every tab. It is aria-hidden, so it must never hold focus;
      // tabIndex=-1 alone still lets a click focus it.
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        data-testid={start ? "tabs-scroll-start" : "tabs-scroll-end"}
        title={start ? "Scroll tabs left" : "Scroll tabs right"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => scroll(direction)}
        className={cx(
          "absolute inset-y-0 z-10 flex w-7 items-center justify-center text-text-secondary hover:text-text-primary",
          "max-md:w-11",
          start
            ? "left-0 bg-gradient-to-r from-bg-secondary from-60% to-transparent"
            : "right-0 bg-gradient-to-l from-bg-secondary from-60% to-transparent",
        )}
      >
        <Icon size={16} />
      </button>
    );
  };

  return (
    <div
      className={cx(
        "relative min-w-0",
        horizontal
          ? // The strip's bottom rule sits under the tabs, so the selected tab
            // covers it and reads as connected to its panel.
            "flex before:pointer-events-none before:absolute before:inset-x-0 before:bottom-0 before:h-px before:bg-border"
          : "flex flex-col",
        className,
      )}
    >
      {horizontal && overflow.start && scrollButton(-1)}
      <div
        ref={listRef}
        role="tablist"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-orientation={orientation}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          // Focus left the list: the selected tab is the tab stop again.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedValue(null);
        }}
        onScroll={measure}
        className={cx(
          "flex min-w-0 flex-1",
          // The scrollbar is hidden: the edge scroll buttons, arrow keys and
          // touch scrolling reach every tab without it taking a row.
          horizontal
            ? cx(
                "overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
                // A tab scrolled into view (by focus or selection) clears the
                // edge scroll buttons that overlay the strip.
                "scroll-px-7 max-md:scroll-px-11",
              )
            : "flex-col overflow-y-auto",
          variant === "enclosed" ? "items-end gap-1 px-1.5 pt-1.5" : "gap-1",
        )}
      >
        <TabListVariantContext.Provider value={variant}>{children}</TabListVariantContext.Provider>
      </div>
      {horizontal && overflow.end && scrollButton(1)}
    </div>
  );
}

export type TabProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "role" | "id" | "tabIndex" | "aria-selected" | "aria-controls" | "value" | "children" | "title"
> & {
  value: string;
  children: ReactNode;
  /** Makes the tab closable: a close button beside it, Delete/Backspace and middle-click. */
  onClose?: () => void;
  /** The close button's name, e.g. "Close Meeting notes". Required with `onClose`. */
  closeLabel?: string;
  /** Unsaved edits: a dot replaces the close icon until hover or focus. */
  modified?: boolean;
  /** Accessible description while `modified`; default "Unsaved changes". */
  modifiedLabel?: string;
  /**
   * Hover text for the whole tab, e.g. a title the tab truncates. It is set
   * on the tab's presentational wrapper, so it is not read again as the
   * tab's description.
   */
  title?: string;
  ref?: Ref<HTMLButtonElement>;
};

const lineItem = cx(
  "relative flex shrink-0 items-center rounded-t-[var(--radius-button)]",
  "data-[state=active]:after:absolute data-[state=active]:after:inset-x-0 data-[state=active]:after:bottom-0",
  "data-[state=active]:after:h-0.5 data-[state=active]:after:bg-accent",
);

const enclosedItem = cx(
  // Narrower below 768 px, so a tab fits between both 44 px scroll buttons at 320 px.
  "group/tab relative flex min-w-[7rem] max-w-[15rem] max-md:max-w-[11rem] shrink-0 items-center rounded-t-md border text-sm",
  // The active tab is raised to the content background; its bottom border
  // covers the strip's rule so it reads as connected to the panel.
  "data-[state=active]:border-border data-[state=active]:border-b-bg-primary",
  "data-[state=active]:bg-bg-primary data-[state=active]:text-text-primary",
  "data-[state=inactive]:border-transparent data-[state=inactive]:text-text-secondary",
  "data-[state=inactive]:hover:bg-bg-hover data-[state=inactive]:hover:text-text-primary",
);

export function Tab({
  value,
  children,
  onClose,
  closeLabel,
  modified = false,
  modifiedLabel = "Unsaved changes",
  title,
  className,
  onClick,
  onFocus,
  onKeyDown,
  onMouseDown,
  ref,
  ...rest
}: TabProps) {
  const ctx = useTabs("Tab");
  const { baseId, activation, panels, select, requestClose, listRef, fallbackStop, focusedValue, setFocusedValue } = ctx;
  const selected = ctx.value === value;
  const tabId = tabDomId(baseId, "tab", value);
  const panelId = tabDomId(baseId, "panel", value);
  const descriptionId = `${tabId}-description`;
  const closable = Boolean(onClose);
  const innerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && onClose && !closeLabel?.trim()) {
      console.error("Tab: a closable tab needs a closeLabel, e.g. \"Close <title>\".");
    }
  }, [onClose, closeLabel]);

  // Bring the selected tab into view inside the strip (not the page).
  useEffect(() => {
    if (selected && innerRef.current) revealTab(listRef.current, innerRef.current);
  }, [selected, listRef]);

  const close = () => {
    if (onClose) requestClose(value, onClose);
  };

  const setRefs = (node: HTMLButtonElement | null) => {
    innerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as { current: HTMLButtonElement | null }).current = node;
  };

  const variant = useContext(TabListVariantContext);

  return (
    <div
      data-tab-item=""
      data-state={selected ? "active" : "inactive"}
      role="presentation"
      title={title}
      className={cx(variant === "enclosed" ? enclosedItem : lineItem, className)}
    >
      <button
        {...rest}
        ref={setRefs}
        type="button"
        role="tab"
        id={tabId}
        data-tab-value={value}
        aria-selected={selected}
        aria-controls={panels === "all" || selected ? panelId : undefined}
        aria-describedby={modified ? descriptionId : undefined}
        aria-keyshortcuts={closable ? "Delete" : undefined}
        tabIndex={(focusedValue !== null ? focusedValue === value : selected || fallbackStop === value) ? 0 : -1}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) select(value);
        }}
        onFocus={(event) => {
          onFocus?.(event);
          setFocusedValue(value);
          // The browser's own focus scrolling ignores the edge buttons.
          revealTab(listRef.current, event.currentTarget);
          if (activation === "automatic") select(value);
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || !closable) return;
          if ((event.key === "Delete" || event.key === "Backspace") && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
        onMouseDown={(event: MouseEvent<HTMLButtonElement>) => {
          onMouseDown?.(event);
          if (closable && event.button === 1) {
            // Middle-click closes, like browser tabs; preventDefault stops autoscroll.
            event.preventDefault();
            close();
          }
        }}
        className={cx(
          "flex min-w-0 flex-1 select-none items-center gap-1.5 text-left",
          variant === "enclosed"
            ? cx("rounded-t-md py-1.5 pl-3", closable ? "pr-1" : "pr-3")
            : cx(
                "rounded-[var(--radius-button)] px-3 py-1.5 text-control font-medium",
                selected ? "text-text-primary" : "text-text-secondary hover:bg-bg-hover hover:text-text-primary",
              ),
          "transition-colors",
          focusRing,
          "focus-visible:outline-offset-[-2px]",
          touchTarget,
        )}
      >
        {children}
      </button>
      {modified && (
        <span id={descriptionId} hidden>
          {modifiedLabel}
        </span>
      )}
      {closable && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={closeLabel}
          title={closeLabel}
          // A press never moves focus here: whatever had focus (often the
          // open note's editor) keeps it, in every browser.
          onMouseDown={(event) => event.preventDefault()}
          onClick={close}
          className={cx(
            "relative mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-secondary",
            "hover:bg-bg-hover hover:text-text-primary",
            focusRing,
            "focus-visible:outline-offset-0",
            "max-md:min-h-11 max-md:min-w-11",
          )}
        >
          {modified && (
            <span
              aria-hidden="true"
              className="absolute h-2 w-2 rounded-full bg-accent group-hover/tab:opacity-0 group-focus-within/tab:opacity-0"
            />
          )}
          <X
            size={12}
            aria-hidden="true"
            className={modified ? "opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100" : ""}
          />
        </button>
      )}
    </div>
  );
}

export interface TabPanelProps {
  value: string;
  children: ReactNode;
  className?: string;
  /**
   * Whether the panel itself is a tab stop. By default (WAI-ARIA APG) it
   * is unless its first meaningful content is focusable: a panel that opens
   * with a title or text, or has no controls, is focused itself, so Tab
   * from the tab lands at the start of the panel rather than skipping it.
   */
  focusable?: boolean;
}

const FOCUSABLE = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "audio[controls]",
  "video[controls]",
  "summary",
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/**
 * Whether the first meaningful content of `root`, in document order, is a
 * focusable element. Hidden and `aria-hidden` subtrees and whitespace-only
 * text are skipped.
 */
function startsWithFocusable(root: HTMLElement): boolean {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
      const el = node as Element;
      if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return NodeFilter.FILTER_REJECT;
      return el.matches(FOCUSABLE) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const first = walker.nextNode();
  return first !== null && first.nodeType === Node.ELEMENT_NODE;
}

export function TabPanel({ value, children, className, focusable }: TabPanelProps) {
  const ctx = useTabs("TabPanel");
  const selected = ctx.value === value;
  const ref = useRef<HTMLDivElement | null>(null);
  const [opensWithControl, setOpensWithControl] = useState(true);

  useLayoutEffect(() => {
    if (focusable !== undefined) return;
    const panel = ref.current;
    if (!panel) return;
    const check = () => setOpensWithControl(startsWithFocusable(panel));
    check();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(check);
    observer.observe(panel, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["hidden", "aria-hidden", "disabled", "tabindex", "href", "contenteditable"],
    });
    return () => observer.disconnect();
  }, [focusable]);

  const tabStop = focusable ?? !opensWithControl;
  return (
    <div
      ref={ref}
      role="tabpanel"
      id={tabDomId(ctx.baseId, "panel", value)}
      aria-labelledby={tabDomId(ctx.baseId, "tab", value)}
      hidden={!selected}
      tabIndex={tabStop ? 0 : undefined}
      className={cx(
        "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-solid focus-visible:outline-accent",
        className,
      )}
    >
      {children}
    </div>
  );
}
