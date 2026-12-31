"use client";

import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { CircleDot, File as FileIcon, FilePlus, FileText, HardDrive, Search, Settings as SettingsIcon, ShieldCheck, SquareKanban, Upload, X } from "lucide-react";
import { isApplePlatform, isEditableTarget, isModKey, modKeyShortcut } from "@/lib/keyboard";
import type { SnippetSegment } from "@/lib/search-snippet";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Kbd } from "@/components/ui/kbd";
import { cx } from "@/components/ui/styles";
import { useSearchPalette, type PaletteOption, type PaletteStatus, type SearchPaletteOrigin } from "./use-search-palette";

interface SearchOpening {
  initialTerm?: string;
  scopeToPage?: boolean;
}

/** What a page's controls use to open the palette. */
export interface SearchPaletteLauncher {
  /**
   * Opens the palette. Pass the invoking control when it may not hold focus
   * (Safari does not focus a clicked button), so focus returns to it.
   */
  open: (returnFocusTo?: HTMLElement | null, options?: SearchOpening) => void;
  /**
   * Keydown handler for the sidebar (§ 4.4 "`/` in the sidebar"): `/` opens
   * search unless it is typed into a field or an editor.
   */
  onSlashKey: (event: ReactKeyboardEvent) => void;
  /** Mod+K in `aria-keyshortcuts` syntax for this platform. */
  shortcut: string;
}

const LauncherContext = createContext<SearchPaletteLauncher | null>(null);

/** The palette launcher of the enclosing page, or null outside one. */
export function useSearchPaletteLauncher(): SearchPaletteLauncher | null {
  return useContext(LauncherContext);
}

const noSubscription = () => () => {};

function useApplePlatform(): boolean {
  // The server (and the first client render) assumes Ctrl, then the client
  // settles on the real platform without a hydration mismatch.
  return useSyncExternalStore(noSubscription, () => isApplePlatform(), () => false);
}

export const SEARCH_FOOTER =
  "File and note names can take a moment to appear. Text changes appear after reindexing. Workspace search also finds boards and issues.";

/**
 * Mounts the search palette (docs/design/ui-refresh.md § 5.5). The workspace
 * shell renders one around every shell page, with `origin` taken from the
 * route: Mod+K opens it anywhere unless another dialog or a menu is open,
 * and `useSearchPaletteLauncher()` gives the page's controls and the
 * sidebar the same command.
 */
export function SearchPaletteProvider({ origin, children }: { origin: SearchPaletteOrigin; children: ReactNode }) {
  const [opening, setOpening] = useState<SearchOpening | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const apple = useApplePlatform();

  const openPalette = useCallback((returnFocusTo?: HTMLElement | null, options: SearchOpening = {}) => {
    const focused = returnFocusTo ?? document.activeElement;
    openerRef.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    setOpening(options);
  }, []);
  const close = useCallback(() => setOpening(null), []);

  // The shell mounts one palette for every page (docs/design/ui-refresh.md
  // § 4.1) and gives it the page's origin. Moving to a page of another kind
  // under an open palette (browser Back, say) closes it, so its scope and
  // actions always belong to the page it was opened on. That close is the
  // navigation's, not the user's: focus is not handed back to the opener, so
  // the shell can move it to the new page's title (§ 6).
  const openedOrigin = useRef(origin);
  useEffect(() => {
    if (openedOrigin.current === origin) return;
    openedOrigin.current = origin;
    openerRef.current = null;
    setOpening(null);
  }, [origin]);

  useEffect(() => {
    if (opening) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Something already handled it (an editor command), or a modal dialog
      // or an open menu owns the keyboard: shortcuts don't fire from dialogs
      // (§ 4.4), and the palette never opens over a menu. The right-click
      // context menus are `[role="menu"]` portals that don't stop key
      // presses, so they are looked up rather than relied on.
      if (event.defaultPrevented || !isModKey(event, "k", apple)) return;
      if (document.querySelector('dialog[open], [role="menu"]')) return;
      // Also keeps the browser's own Ctrl+K (focus the search bar) away.
      event.preventDefault();
      openPalette();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [opening, apple, openPalette]);

  const onSlashKey = useCallback((event: ReactKeyboardEvent) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    openPalette();
  }, [openPalette]);

  const launcher = useMemo<SearchPaletteLauncher>(
    () => ({ open: openPalette, onSlashKey, shortcut: modKeyShortcut("k", apple) }),
    [openPalette, onSlashKey, apple],
  );

  return (
    <LauncherContext.Provider value={launcher}>
      {children}
      {opening && <SearchPaletteDialog opening={opening} origin={origin} onClose={close} opener={openerRef} apple={apple} />}
    </LauncherContext.Provider>
  );
}

function Snippet({ segments }: { segments: SnippetSegment[] }) {
  // Text nodes only: a snippet is file content, never markup (Appendix A).
  return (
    <>
      {segments.map((segment, index) =>
        segment.highlight ? (
          <mark
            key={index}
            className={cx(
              "rounded-sm bg-accent-soft px-0.5 font-semibold text-text-primary underline decoration-accent underline-offset-2",
              // On the selected row the highlight keeps the row's colors (high
              // contrast selects with yellow) and shows by weight and underline.
              "[[aria-selected=true]_&]:bg-transparent [[aria-selected=true]_&]:text-inherit [[aria-selected=true]_&]:decoration-current",
            )}
          >
            {segment.text}
          </mark>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}

function optionContent(option: PaletteOption): { icon: ReactNode; title: string; segments: SnippetSegment[]; detail: string } {
  switch (option.type) {
    case "hit":
      return {
        icon: option.hit.kind === "note" ? <FileText size={16} /> : <FileIcon size={16} />,
        title: option.hit.title,
        segments: option.hit.segments,
        detail: option.hit.location,
      };
    case "board":
    case "more-issues":
      return { icon: <SquareKanban size={16} />, title: option.label, segments: [], detail: option.detail };
    case "issue":
      return { icon: <CircleDot size={16} />, title: option.label, segments: [], detail: option.detail };
    case "new-note":
      return { icon: <FilePlus size={16} />, title: option.label, segments: [], detail: option.detail };
    case "upload":
      return { icon: <Upload size={16} />, title: option.label, segments: [], detail: option.detail };
    case "vault":
      return { icon: <HardDrive size={16} />, title: option.label, segments: [], detail: option.detail };
    case "app-admin":
      return { icon: <ShieldCheck size={16} />, title: option.label, segments: [], detail: option.detail };
    case "settings":
      return { icon: <SettingsIcon size={16} />, title: option.label, segments: [], detail: option.detail };
  }
}

function statusText(status: PaletteStatus, term: string, creating: boolean, opening: boolean, choosingVault: boolean): string {
  if (creating) return "Creating note…";
  if (opening) return "Opening…";
  if (choosingVault) return "Choose a vault for the new note.";
  switch (status.kind) {
    case "idle":
      return "Type to search.";
    case "pending":
      return "Searching…";
    case "error":
    case "unavailable":
      return status.message;
    case "ready":
      if (status.count === 0) return `No results for “${term.trim()}”.`;
      return status.count === 1 ? "1 result." : `${status.count} results.`;
  }
}

function SearchPaletteDialog({ opening, origin, onClose, opener, apple }: {
  opening: SearchOpening;
  origin: SearchPaletteOrigin;
  onClose: () => void;
  opener: RefObject<HTMLElement | null>;
  apple: boolean;
}) {
  const vm = useSearchPalette({ origin, onClose, ...opening });
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const footerId = `${baseId}-footer`;
  const scopeId = `${baseId}-scope`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    inputRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      // Focus goes back to whatever opened the palette (§ 6), if it is still
      // on the page — read at close, since a close caused by navigation
      // clears it.
      const returnTo = opener.current;
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, [opener]);

  useEffect(() => {
    if (vm.activeIndex < 0) return;
    document.getElementById(optionId(vm.activeIndex))?.scrollIntoView?.({ block: "nearest" });
    // optionId only depends on baseId, which is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vm.activeIndex]);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    // The palette owns the keyboard while it is open: Explorer's window-level
    // shortcuts (Escape, Delete, Mod+A …) and the page's Mod+K never see
    // these keys (§ 4.4).
    event.stopPropagation();
    if (isModKey(event, "k", apple)) {
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    // A control inside that already used Escape (a tooltip) keeps it; the
    // next Escape closes the palette. preventDefault keeps the native
    // dialog from closing itself behind the View's back.
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      onClose();
    }
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        vm.moveActive(1);
        return;
      case "ArrowUp":
        event.preventDefault();
        vm.moveActive(-1);
        return;
      case "Enter":
        event.preventDefault();
        vm.activateActive();
        return;
      case "Backspace": {
        const input = event.currentTarget;
        if (!vm.term && vm.scopeLabel && input.selectionStart === 0 && input.selectionEnd === 0) {
          event.preventDefault();
          vm.clearScope();
        }
        return;
      }
    }
  };

  const indexByKey = new Map(vm.options.map((option, index) => [option.key, index]));
  const activeId = vm.activeIndex >= 0 ? optionId(vm.activeIndex) : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-label="Search"
      aria-describedby={footerId}
      onKeyDown={onDialogKeyDown}
      onCancel={(event) => {
        // A close request that didn't come through keydown (e.g. a platform
        // back gesture): close through the View so focus returns.
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
      className={cx(
        "m-0 mx-auto mt-[12vh] w-[min(40rem,calc(100vw-2rem))] max-w-none overflow-hidden p-0",
        "max-h-[min(36rem,calc(100dvh-24vh))] max-md:mt-4 max-md:max-h-[calc(100dvh-2rem)]",
        "rounded-[var(--radius-panel)] border border-border bg-bg-secondary text-text-primary shadow-lg backdrop:bg-black/40",
        "open:flex open:flex-col",
      )}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border-subtle px-3 focus-within:shadow-[inset_0_-2px_0_var(--color-accent)]">
        <Search size={16} aria-hidden="true" className="shrink-0 text-text-muted" />
        {vm.scopeLabel && (
          <span className="inline-flex min-w-0 max-w-[45%] shrink items-center gap-0.5 rounded-full bg-bg-hover py-0.5 pl-2 text-meta text-text-secondary">
            <span id={scopeId} className={cx("truncate", vm.status.kind === "unavailable" && "pr-2")}>In {vm.scopeLabel}</span>
            {/* For an unavailable folder or vault the status line offers the
                choice in words instead, so there is one Search everywhere. */}
            {vm.status.kind !== "unavailable" && (
              <IconButton
                aria-label="Search everywhere"
                size="sm"
                className="rounded-full"
                icon={<X size={14} />}
                onClick={() => {
                  vm.clearScope();
                  inputRef.current?.focus();
                }}
              />
            )}
          </span>
        )}
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search"
          aria-describedby={vm.scopeLabel ? scopeId : undefined}
          aria-expanded={vm.options.length > 0}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder={vm.scopeLabel ? "Search notes and files…" : "Search notes, files, boards and issues…"}
          value={vm.term}
          onChange={(event) => vm.setTerm(event.target.value)}
          onKeyDown={onInputKeyDown}
          className="h-11 min-w-0 flex-1 bg-transparent text-body text-text-primary outline-none placeholder:text-text-muted"
        />
        <Kbd className="max-md:hidden" aria-hidden="true">Esc</Kbd>
      </div>

      <div
        id={listboxId}
        role="listbox"
        aria-label="Search results and actions"
        aria-busy={vm.stale || undefined}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1 empty:hidden"
      >
        {vm.groups.map((group) => (
          <div key={group.id} role="group" aria-labelledby={`${baseId}-group-${group.id}`}>
            <div id={`${baseId}-group-${group.id}`} role="presentation" className="px-3 pb-1 pt-2 text-meta font-medium text-text-muted">
              {group.label}
            </div>
            {group.options.map((option) => {
              const index = indexByKey.get(option.key) ?? -1;
              const selected = index === vm.activeIndex;
              const content = optionContent(option);
              // An earlier term's result, shown while the current one loads.
              const dimmed = vm.stale && option.type === "hit";
              return (
                <div
                  key={option.key}
                  id={optionId(index)}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={dimmed || undefined}
                  // Keep focus in the input; the click activates.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => {
                    if (!selected) vm.setActiveKey(option.key);
                  }}
                  onClick={() => vm.activateOption(option.key)}
                  className={cx(
                    "mx-1 flex items-start gap-2 rounded-[var(--radius-button)] px-2 py-1.5 max-md:min-h-11",
                    selected ? "bg-bg-selected text-text-on-selected" : "text-text-primary",
                    dimmed ? "cursor-default opacity-60" : "cursor-pointer",
                  )}
                >
                  <span aria-hidden="true" className={cx("mt-0.5 shrink-0", selected ? "text-text-on-selected" : "text-text-muted")}>
                    {content.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-medium">{content.title}</span>
                    {content.segments.length > 0 && (
                      <span className={cx("line-clamp-2 block text-meta [overflow-wrap:anywhere]", selected ? "text-text-on-selected" : "text-text-secondary")}>
                        <Snippet segments={content.segments} />
                      </span>
                    )}
                    {content.detail && (
                      <span className={cx("block truncate text-meta", selected ? "text-text-on-selected" : "text-text-muted")}>
                        {content.detail}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border-subtle px-3 py-2 text-meta text-text-secondary">
        <span role="status" aria-live="polite" aria-atomic="true" className="min-w-0 flex-1">
          {statusText(vm.status, vm.term, vm.creating, vm.opening, vm.choosingVault)}
          {vm.boardNotice && ` ${vm.boardNotice}`}
        </span>
        {(vm.status.kind === "error" || vm.status.kind === "unavailable" || vm.retryBoards) && (
          <Button size="sm" variant="secondary" onClick={vm.retry}>
            Retry
          </Button>
        )}
        {vm.status.kind === "unavailable" && (
          // Widening to every volume is only ever the user's choice.
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              vm.clearScope();
              inputRef.current?.focus();
            }}
          >
            Search everywhere
          </Button>
        )}
      </div>
      {vm.actionError && (
        <p role="alert" className="shrink-0 px-3 pb-2 text-meta text-danger [overflow-wrap:anywhere]">
          {vm.actionError}
        </p>
      )}
      <p id={footerId} className="shrink-0 border-t border-border-subtle px-3 py-2 text-meta text-text-muted">
        {SEARCH_FOOTER}
      </p>
    </dialog>
  );
}
