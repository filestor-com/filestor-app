"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Menu as MenuIcon, PanelLeftClose, X } from "lucide-react";
import { EXPLORER_ROUTE } from "@/lib/explorer-location";
import { isInShellChrome, SHELL_CHROME_ATTRIBUTE } from "@/lib/keyboard";
import type { NavigationKind } from "@/lib/navigation-history";
import { SHARING_NAVIGATION } from "@/lib/sharing-navigation";
import { SearchPaletteProvider, useSearchPaletteLauncher } from "@/components/search/search-palette";
import type { SearchPaletteOrigin } from "@/components/search/use-search-palette";
import { IconButton } from "@/components/ui/icon-button";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { focusRing } from "@/components/ui/styles";
import { useWorkspaceShell } from "./use-workspace-shell";
import { useWindowTitle } from "./use-window-title";
import { ShellRoleGenerationContext } from "./shell-role";
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, useSidebarLayout } from "./use-sidebar-layout";
import { SidebarRail } from "./sidebar-rail";
import { WorkspaceSearch } from "./workspace-search";
import { WorkspaceSidebar } from "./workspace-sidebar";
import { WorkspaceSwitchDialog } from "./workspace-switch-dialog";
import { WorkspaceAccessScreen } from "./workspace-access-screen";
import { useNavigationTracker } from "./use-navigation-tracker";
import { TREE_ITEM_SELECTOR } from "./use-tree-navigation";
import { useMediaQuery } from "@/lib/use-media-query";
import { AccountMenu } from "@/components/account-menu";
import { Brand } from "@/components/brand";

/** The page's one `<main>`; the skip link's target. */
export const MAIN_CONTENT_ID = "workspace-main";

/** How long a navigation waits for its page title before leaving focus be,
 *  so a heading that turns up much later never takes focus by surprise. */
const TITLE_WAIT_MS = 10_000;

/** At and above this width the sidebar sits beside the page; below it, it is
 *  a drawer (docs/design/ui-refresh.md § 4.2). Matches Tailwind's `md`. */
const WIDE_QUERY = "(min-width: 768px)";

const chrome = { [SHELL_CHROME_ATTRIBUTE]: "" };

function isUnder(pathname: string | null, base: string): boolean {
  return pathname === base || !!pathname?.startsWith(`${base}/`);
}

/** The palette's origin for the page the shell shows (§ 5.5): Explorer and
 *  Notes supply targets for creation actions even in workspace search. */
export function paletteOriginForPath(pathname: string | null): SearchPaletteOrigin {
  // Sharing lists have no folder or vault for creation commands.
  if (Object.values(SHARING_NAVIGATION).some(({ href }) => pathname === href)) return "settings";
  if (isUnder(pathname, "/explorer")) return "explorer";
  if (isUnder(pathname, "/notes")) return "notes";
  return "settings";
}

/**
 * The workspace shell (docs/design/ui-refresh.md § 4.1): the sidebar on the
 * left, the page on the right in the one `<main>`, and the search palette
 * for every shell page. It resolves the session before rendering any page
 * and sends a signed-out visitor to login (Appendix A, Session); a session
 * with no usable workspace gets the workspace access screen instead
 * (docs/design/fix-39-no-active-workspace.md).
 */
export function WorkspaceShell({ children }: { children: ReactNode }) {
  const shell = useWorkspaceShell();
  const pathname = usePathname();

  if (shell.status !== "ready") {
    return (
      <main className="flex h-dvh items-center justify-center bg-bg-primary">
        <p role="status" className="text-text-secondary">Loading…</p>
      </main>
    );
  }

  // Personal pages are exempt from the workspace requirement (FIX-39).
  if (shell.access.access.kind !== "open") return <WorkspaceAccessScreen model={shell.access} />;

  return (
    // Keyed by user and workspace: a different identity mounts a fresh
    // shell and pages, after its state has been reset (Appendix A, Identity).
    <ShellRoleGenerationContext.Provider value={shell.roleGeneration}>
      <SearchPaletteProvider key={shell.scopeKey ?? ""} origin={paletteOriginForPath(pathname)}>
        <ShellFrame userId={shell.userId} workspaceName={shell.workspaceName}>
          {children}
        </ShellFrame>
        {/* A workspace switch in progress, from any control (§ 4.2). */}
        <WorkspaceSwitchDialog />
      </SearchPaletteProvider>
    </ShellRoleGenerationContext.Provider>
  );
}

function ShellFrame({ userId, workspaceName, children }: { userId: string | null; workspaceName: string | null; children: ReactNode }) {
  useWindowTitle(workspaceName ? `Filestor - ${workspaceName}` : "Filestor");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // A navigation is any change of path or query (a folder, a note, a tab).
  const location = `${pathname ?? ""}?${searchParams?.toString() ?? ""}`;
  const layout = useSidebarLayout(userId);
  const launcher = useSearchPaletteLauncher();
  const wide = useMediaQuery(WIDE_QUERY);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const collapseButton = useRef<HTMLButtonElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  /** Which toggle takes focus once the sidebar has collapsed or expanded. */
  const focusAfterToggle = useRef<"collapse" | "expand" | null>(null);

  // Widening the window past the breakpoint closes the drawer, and so does a
  // navigation the user started (below).
  useEffect(() => {
    if (wide) setDrawerOpen(false);
  }, [wide]);

  useEffect(() => {
    const target = focusAfterToggle.current;
    focusAfterToggle.current = null;
    if (target === "expand") expandButton.current?.focus();
    if (target === "collapse") collapseButton.current?.focus();
  }, [layout.collapsed]);

  const navigationKind = useRef<NavigationKind | null>(null);
  // Explorer's Back and Forward need to know what the browser's neighbouring
  // history entries are (§ 4.2). A new entry, Back or Forward closes the
  // drawer; a redirect the user did not start replaces the entry (Explorer
  // or Notes opening their landing location, a repaired URL, a page sending
  // a role it refuses to Home) and leaves a drawer they just opened open
  // (§ 6).
  useNavigationTracker(location, (kind) => {
    navigationKind.current = kind;
    if (kind !== "replace") setDrawerOpen(false);
  });
  // The tracker records this location's kind before the focus effect runs.
  useFocusPageTitleOnNavigation(main, location, navigationKind);

  const collapse = () => {
    focusAfterToggle.current = "expand";
    layout.setCollapsed(true);
  };
  const expand = () => {
    focusAfterToggle.current = "collapse";
    layout.setCollapsed(false);
  };

  const searchFromSidebar = (control: HTMLElement | null) => launcher?.open(control);
  // From the drawer: close it first, so the palette is the only modal and
  // focus comes back to the menu button that opened the drawer.
  const searchFromDrawer = () => {
    setDrawerOpen(false);
    launcher?.open(menuButton.current);
  };

  const skipToContent = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    main.current?.focus();
  };

  return (
    <div className="grid h-dvh w-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-bg-primary text-text-primary [--workspace-header-height:3.25rem] md:grid-cols-[auto_minmax(0,1fr)] md:[--workspace-header-height:3rem]">
      {/* Every control outside the page is shell chrome, so Explorer's
          window shortcuts never fire from it (§ 4.4). */}
      <a
        {...chrome}
        href={`#${MAIN_CONTENT_ID}`}
        onClick={skipToContent}
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[1200] focus:rounded-[var(--radius-button)] focus:bg-bg-primary focus:px-3 focus:py-2 focus:text-control focus:font-medium focus:text-accent focus:shadow-md focus:outline-2 focus:outline-accent"
      >
        Skip to content
      </a>

      <header {...chrome} className="col-span-full flex h-[var(--workspace-header-height)] items-center justify-between gap-2 border-b border-border bg-bg-sidebar px-2 md:px-4">
        <div className="min-w-0">
          <Brand href="/" size="sm" className={`block w-fit rounded-lg ${focusRing}`} />
          <div className="truncate text-meta leading-4 text-text-secondary md:hidden">{workspaceName ?? "Workspace"}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <IconButton
            ref={menuButton}
            aria-label="Open navigation"
            aria-haspopup="dialog"
            aria-expanded={drawerOpen}
            icon={<MenuIcon size={18} />}
            onClick={() => setDrawerOpen(true)}
            className="md:hidden"
          />
          <AccountMenu size={28} />
        </div>
      </header>

      {layout.collapsed ? (
        <div {...chrome} className="flex w-12 shrink-0 flex-col border-r border-border bg-bg-sidebar max-md:hidden">
          <SidebarRail
            expandRef={expandButton}
            onExpand={expand}
            onSearch={searchFromSidebar}
          />
        </div>
      ) : (
        // The sidebar and its resize handle are one chrome region.
        <div {...chrome} className="flex shrink-0 max-md:hidden">
          <div
            className="flex shrink-0 flex-col border-r border-border bg-bg-sidebar"
            style={{ width: layout.width }}
          >
            <WorkspaceSidebar
              workspaceName={workspaceName}
              onSearch={searchFromSidebar}
              headerAction={
                <IconButton ref={collapseButton} aria-label="Collapse sidebar" icon={<PanelLeftClose size={16} />} onClick={collapse} />
              }
            />
          </div>
          <PanelResizer
            label="Resize sidebar"
            value={layout.width}
            min={SIDEBAR_MIN_WIDTH}
            max={SIDEBAR_MAX_WIDTH}
            side="left"
            onChange={layout.setWidth}
            className="-ml-1.5"
          />
        </div>
      )}

      <main
        id={MAIN_CONTENT_ID}
        ref={main}
        tabIndex={-1}
        className="relative flex min-h-0 min-w-0 flex-col overflow-hidden outline-none"
      >
        <div {...chrome} className="flex shrink-0 justify-center border-b border-border-subtle bg-bg-titlebar px-3 py-2 md:px-4">
          <WorkspaceSearch />
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </div>
      </main>

      {drawerOpen && (
        <SidebarDrawer onClose={() => setDrawerOpen(false)} returnFocusTo={menuButton}>
          <WorkspaceSidebar
            workspaceName={workspaceName}
            onSearch={searchFromDrawer}
            onNavigate={() => setDrawerOpen(false)}
            headerAction={<IconButton aria-label="Close navigation" icon={<X size={16} />} onClick={() => setDrawerOpen(false)} />}
          />
        </SidebarDrawer>
      )}
    </div>
  );
}

/**
 * The sidebar below 768 px (§ 6): a modal dialog from the left edge. The
 * browser traps focus in it and makes the page inert; Escape, the backdrop
 * and Close shut it, and focus returns to the menu button. Keys pressed in
 * it never reach the page's shortcuts, and a control inside that consumed
 * Escape (an open menu, a tooltip) keeps it.
 */
function SidebarDrawer({ onClose, returnFocusTo, children }: {
  onClose: () => void;
  returnFocusTo: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      // Back to the menu button, unless focus has since gone somewhere on
      // purpose (a link's page title, the search palette).
      const target = returnFocusTo.current;
      const active = document.activeElement;
      if (target?.isConnected && (!active || active === document.body || !active.isConnected || dialog?.contains(active))) {
        target.focus();
      }
    };
  }, [returnFocusTo]);

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    event.stopPropagation();
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    close.current();
  };

  return (
    <dialog
      ref={dialogRef}
      {...chrome}
      aria-label="Workspace navigation"
      onKeyDown={onKeyDown}
      // A close request that did not come through keydown (a mobile back
      // gesture) closes it through state, like Escape.
      onCancel={(event: SyntheticEvent<HTMLDialogElement>) => {
        event.preventDefault();
        close.current();
      }}
      // The backdrop is the dialog itself; the sidebar fills the rest.
      onClick={(event) => {
        if (event.target === event.currentTarget) close.current();
      }}
      className="fixed top-[var(--workspace-header-height)] left-0 m-0 h-[calc(100dvh-var(--workspace-header-height))] max-h-none w-[min(20rem,calc(100vw-3rem))] max-w-none border-0 border-r border-border bg-bg-sidebar p-0 text-text-primary shadow-lg backdrop:bg-black/40"
    >
      {children}
    </dialog>
  );
}

/**
 * After an in-app navigation — a new path or only a new query — focus the
 * new page's title (§ 6). Pages may still be loading when the route changes,
 * so this waits for the `<h1>` to appear. It leaves focus alone on the first
 * load, and when the user has moved focus since the navigation (into a field
 * of the loading page, into the palette): only focus still on the control
 * that navigated — a sidebar or Settings link, which stays on screen — or
 * focus that was lost moves to the title.
 */
function useFocusPageTitleOnNavigation(
  main: RefObject<HTMLElement | null>,
  location: string,
  navigationKind: RefObject<NavigationKind | null>,
) {
  const previous = useRef(location);
  useEffect(() => {
    if (previous.current === location) return;
    previous.current = location;
    const container = main.current;
    if (!container) return;
    const navigatedFrom = document.activeElement;
    // The Files tree can already be accepting arrow keys when Explorer
    // resolves its landing URL. The focused item did not navigate.
    if (navigationKind.current === "replace" && location.startsWith(`${EXPLORER_ROUTE}?`)
      && isInShellChrome(navigatedFrom) && navigatedFrom?.closest(TREE_ITEM_SELECTOR)) return;
    // A tab that navigated (choosing or closing a note tab) keeps focus in
    // its tab list, as the tabs pattern does (§ 3.5): arrows and Delete go
    // on working there, and Tab reaches the title.
    if (navigatedFrom instanceof Element && navigatedFrom.closest('[role="tablist"]')) return;
    const focusTitle = (): boolean => {
      const active = document.activeElement;
      const moved = active && active.isConnected && active !== document.body && active !== container && active !== navigatedFrom;
      if (moved) return true;
      const title = container.querySelector("h1");
      if (!title) return false;
      if (!title.hasAttribute("tabindex")) title.setAttribute("tabindex", "-1");
      title.focus();
      // A modal still open over the page (the palette closing after Back)
      // keeps the title inert; try again once it has gone.
      return document.activeElement === title;
    };
    if (focusTitle()) return;
    const observer = new MutationObserver(() => {
      if (focusTitle()) stop();
    });
    const timer = setTimeout(() => stop(), TITLE_WAIT_MS);
    function stop() {
      observer.disconnect();
      clearTimeout(timer);
    }
    // The whole document: the title appearing in the page, and a modal over
    // it being removed, both count.
    observer.observe(document.body, { childList: true, subtree: true });
    return stop;
  }, [main, location, navigationKind]);
}
