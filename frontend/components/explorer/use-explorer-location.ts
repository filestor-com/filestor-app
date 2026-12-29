"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import { isAccessLost, isBillingLapsed, isWorkspaceAccessEnded, useFiles, useForgetFolderListings, useRoots } from "@/lib/hooks";
import {
  EXPLORER_ROUTE,
  explorerHref,
  owningRootFor,
  parentInRoot,
  parseExplorerLocation,
  resolveExplorerLocation,
} from "@/lib/explorer-location";
import { useNavigationHistory } from "@/lib/navigation-history";
import { useExplorerStore, type ExplorerArrival, type ExplorerDialog } from "@/lib/store";

/** `lapsed`: the workspace's billing lapsed (402); `denied`: the roots read
 *  says the caller may no longer see its files (401/403/404), or the shown
 *  folder's listing says signed out (401). */
export type ExplorerLocationStatus = "pending" | "error" | "lapsed" | "denied" | "empty" | "ready";

export interface ExplorerLocationModel {
  /** `ready` once the URL's location is the one the store shows. */
  readonly status: ExplorerLocationStatus;
  /** Retry loading the volumes after `error`. */
  readonly retry: () => void;
}

/**
 * Explorer's location ViewModel (docs/design/ui-refresh.md § 4.2): the URL
 * (`/explorer?root=&path=`) is the source of the current folder. On load,
 * reload, in-app navigation and Back/Forward it checks the URL against the
 * visible roots and only then shows the folder in the store; a URL without
 * a root, with a root that is gone, or with a path the root does not own is
 * replaced (the first root's top, or the root's top) before the store
 * changes. A folder whose listing answers 403 or 404 (deleted, or its grant
 * revoked) is replaced with its parent, so the location climbs to the
 * nearest folder that is still there. Mounted once, by the Explorer page.
 */
export function useExplorerLocationSync(): ExplorerLocationModel {
  const router = useRouter();
  const searchParams = useSearchParams();
  const roots = useRoots();
  const { currentPath, currentRootId, sortField, sortOrder, showLocation, clearLocation, setLocationPending } = useExplorerStore(useShallow((state) => ({
    currentPath: state.currentPath,
    currentRootId: state.currentRootId,
    sortField: state.sortField,
    sortOrder: state.sortOrder,
    showLocation: state.showLocation,
    clearLocation: state.clearLocation,
    setLocationPending: state.setLocationPending,
  })));
  const search = searchParams?.toString() ?? "";
  const requested = useMemo(() => parseExplorerLocation(new URLSearchParams(search)), [search]);
  const resolution = useMemo(() => resolveExplorerLocation(requested, roots.data), [requested, roots.data]);
  /** The replacement already asked for, so a re-render never repeats it. */
  const replacing = useRef<string | null>(null);

  const replace = useCallback((href: string) => {
    if (replacing.current === href) return;
    replacing.current = href;
    router.replace(href, { scroll: false });
  }, [router]);

  useLayoutEffect(() => {
    replacing.current = null;
  }, [search]);

  // Before paint: a folder whose roots are cached shows in the same frame
  // as its URL, never after a frame of the folder shown before.
  useLayoutEffect(() => {
    switch (resolution.kind) {
      case "pending":
        setLocationPending(true);
        return;
      case "empty":
        clearLocation();
        setLocationPending(false);
        return;
      case "replace":
        setLocationPending(true);
        replace(resolution.href);
        return;
      case "ok":
        showLocation(resolution.path, resolution.root.id);
        setLocationPending(false);
    }
  }, [resolution, showLocation, clearLocation, setLocationPending, replace]);

  useEffect(() => () => useExplorerStore.getState().setLocationPending(false), []);

  // The shown folder is gone or no longer readable: climb to its parent.
  const ready = resolution.kind === "ok" && currentPath === resolution.path && currentRootId === resolution.root.id;
  const listing = useFiles(ready ? currentPath : null, currentRootId, sortField, sortOrder);
  const lost = ready && isAccessLost(listing.error);
  const { refetch: refetchRoots } = roots;
  const forgetListings = useForgetFolderListings();
  /** The lost location already handled, so a re-render never repeats it. */
  const handledLoss = useRef<string | null>(null);
  /** A folder lost while shown, whose own listing goes once it is left. */
  const lostFolder = useRef<string | null>(null);
  useEffect(() => {
    if (!lost || resolution.kind !== "ok") {
      handledLoss.current = null;
      return;
    }
    if (handledLoss.current === resolution.href) return;
    handledLoss.current = resolution.href;
    // Nothing under a lost folder may paint again from the cache, whatever
    // the sidebar shows (Appendix A, Identity).
    forgetListings.under(resolution.path);
    lostFolder.current = resolution.path;
    const parent = parentInRoot(resolution.root, resolution.path);
    if (parent !== null) replace(explorerHref(resolution.root.id, parent));
    // The root's top itself: the roots refetch decides whether it is gone.
    else void refetchRoots();
  }, [lost, resolution, replace, refetchRoots, forgetListings]);

  // The lost folder's own listing goes once the page has moved off it (it
  // is masked meanwhile), so a later visit never starts from its entries.
  const shownPath = resolution.kind === "ok" ? resolution.path : null;
  useEffect(() => {
    const lostPath = lostFolder.current;
    if (lostPath === null || lostPath === shownPath) return;
    lostFolder.current = null;
    // After this commit's observers have moved to the new folder.
    const timer = setTimeout(() => forgetListings.lostFolder(lostPath), 0);
    return () => clearTimeout(timer);
  }, [shownPath, forgetListings]);

  // A read that ends access wins over everything shown before it: the
  // roots', or the shown folder's own when it is the first to say so (the
  // session expired, the billing lapsed) while the roots are still cached.
  // `useFiles` asks the roots again then; a 403/404 is the loss above.
  const listingEnded = ready && !lost && isWorkspaceAccessEnded(listing.error);
  let status: ExplorerLocationStatus;
  if (isBillingLapsed(roots.error) || (listingEnded && isBillingLapsed(listing.error))) status = "lapsed";
  else if (isWorkspaceAccessEnded(roots.error) || listingEnded) status = "denied";
  else if (ready) status = "ready";
  else if (resolution.kind === "empty") status = "empty";
  else if (roots.isError && !roots.data) status = "error";
  else status = "pending";
  const retry = useCallback(() => { void refetchRoots(); }, [refetchRoots]);
  return { status, retry };
}

/** Whether a navigation history key is an Explorer location. */
function isExplorerKey(key: string | undefined): boolean {
  return !!key && key.startsWith(`${EXPLORER_ROUTE}?`);
}

/**
 * Explorer's navigation commands (§ 4.2): every folder change goes through
 * the router as a URL, from rows, breadcrumbs, the toolbar, the sidebar
 * tree and the search palette, so the browser's history, reload and a
 * shared link all reach the same folder. `open` can carry an arrival — a
 * selection or a dialog to open once the folder is shown. Back and Forward
 * are the browser's own, enabled when the neighbouring history entry is an
 * Explorer location.
 */
export function useExplorerNavigation() {
  const router = useRouter();
  const pathname = usePathname();
  const { data: roots } = useRoots();
  const onExplorer = pathname === EXPLORER_ROUTE;
  const { currentPath, currentRootId } = useExplorerStore(useShallow((state) => ({
    currentPath: state.currentPath,
    currentRootId: state.currentRootId,
  })));
  const { canBack, canForward } = useNavigationHistory(useShallow((state) => ({
    canBack: isExplorerKey(state.entries[state.index - 1]?.key),
    canForward: isExplorerKey(state.entries[state.index + 1]?.key),
  })));

  const rootFor = useCallback((path: string, rootId?: string | null) => {
    const list = roots ?? [];
    if (rootId) return list.find((root) => root.id === rootId) ?? null;
    return owningRootFor(list, path, useExplorerStore.getState().currentRootId);
  }, [roots]);

  /** Go to a folder, then select or open a dialog there (`arrival`). */
  const open = useCallback((path: string, rootId?: string | null, arrival?: { select?: string[]; dialog?: ExplorerDialog }) => {
    const id = rootId ?? rootFor(path)?.id ?? null;
    if (!id) return;
    const state = useExplorerStore.getState();
    const target: ExplorerArrival = { rootId: id, path, ...arrival };
    if (onExplorer && state.currentPath === path && state.currentRootId === id) {
      if (arrival) state.applyArrival(target);
      return;
    }
    state.setArrival(arrival ? target : null);
    router.push(explorerHref(id, path));
  }, [onExplorer, rootFor, router]);

  /**
   * Open one of Explorer's dialogs on `paths`. For entries of the folder
   * shown (`inPlace`, Explorer's own rows) that is the current folder's
   * dialog. Otherwise — the sidebar tree, on any page — Explorer opens the
   * folder that holds them (under `rootId`, the volume they were chosen in)
   * and selects them there, so the dialog's target is always a row the
   * user can see; nothing is selected in a folder that does not list it.
   */
  const openDialogFor = useCallback((paths: string[], dialog: ExplorerDialog, rootId?: string | null, { inPlace = true }: { inPlace?: boolean } = {}) => {
    const state = useExplorerStore.getState();
    if (onExplorer && inPlace) {
      state.setSelectedPaths(paths);
      state.setDialog(dialog);
      return;
    }
    const first = paths[0];
    const root = first ? rootFor(first, rootId) : null;
    if (!first || !root) return;
    open(parentInRoot(root, first) ?? root.path, root.id, { select: paths, dialog });
  }, [onExplorer, open, rootFor]);

  const currentRoot = currentRootId ? roots?.find((root) => root.id === currentRootId) ?? null : null;
  const parent = onExplorer && currentRoot && currentPath ? parentInRoot(currentRoot, currentPath) : null;
  const up = useCallback(() => {
    if (parent !== null && currentRoot) open(parent, currentRoot.id);
  }, [parent, currentRoot, open]);

  const back = useCallback(() => router.back(), [router]);
  const forward = useCallback(() => router.forward(), [router]);

  return {
    open,
    openDialogFor,
    up,
    back,
    forward,
    canUp: parent !== null,
    canBack: onExplorer && canBack,
    canForward: onExplorer && canForward,
    onExplorer,
  };
}
