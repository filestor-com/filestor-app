"use client";

import { useCallback, useEffect, useMemo } from "react";
import { create } from "zustand";
import { usePathname } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import type { StorageRoot } from "@/lib/api";
import { EXPLORER_ROUTE, explorerCrumbs, explorerHref, rootOwnsPath } from "@/lib/explorer-location";
import { agentStateFor, isAccessLost, isBillingLapsed, isWorkspaceAccessEnded, useAgentStatuses, useFiles, useForgetFolderListings, useRoots, useWorkspaceIdentity } from "@/lib/hooks";
import { useExplorerStore } from "@/lib/store";

/** A tree node's key: its root and folder path. */
export function folderKey(rootId: string, path: string): string {
  return `${rootId}\u0000${path}`;
}

/** The folders above `path` in `root`, from the root's top down. */
function ancestorsOf(root: StorageRoot, path: string): string[] {
  if (!rootOwnsPath(root, path) || path === root.path) return [];
  // The breadcrumb's folders, spelled as the breadcrumb spells them.
  return explorerCrumbs(root, path).slice(0, -1).map((crumb) => crumb.path);
}

const NO_EXPANDED: readonly string[] = [];

/** Whose expanded folders: the user and workspace (not the role, which does
 *  not change what a folder is). */
function expansionScope(identity: { userId: string | null; organizationId: string | null }): string {
  return `${identity.userId ?? ""}\u0000${identity.organizationId ?? ""}`;
}

/**
 * The sidebar's expanded folders, per user and workspace, for this tab's
 * life (memory only): the sidebar mounts afresh when it collapses and
 * expands or the drawer opens, and keeps the user's view of the tree.
 */
export const useSidebarExpansion = create<{
  byScope: Record<string, readonly string[]>;
  set: (scope: string, keys: string[], open: boolean) => void;
}>()((set, get) => ({
  byScope: {},
  set: (scope, keys, open) => {
    const current = get().byScope[scope] ?? NO_EXPANDED;
    const next = open
      ? [...current, ...keys.filter((key) => !current.includes(key))]
      : current.filter((key) => !keys.includes(key));
    if (next.length === current.length && next.every((key, index) => key === current[index])) return;
    set({ byScope: { ...get().byScope, [scope]: next } });
  },
}));

export type VolumeAgentStatus = "online" | "offline" | "unknown" | null;

export interface FilesSectionModel {
  /** `loading` until the roots arrive, `error` if they could not be read,
   *  `lapsed` when the workspace's billing has lapsed (402): the section
   *  says so and blocks nothing else, so Settings → Billing stays usable;
   *  `denied` when the roots read says the caller may no longer see the
   *  workspace's files (401/403/404 — removed from it, say). Both win over
   *  volumes read before. */
  readonly status: "loading" | "error" | "lapsed" | "denied" | "ready";
  readonly roots: readonly StorageRoot[];
  readonly retry: () => void;
  /** An agent volume's status; null for other volumes, or while unknown. */
  readonly agentStatus: (root: StorageRoot) => VolumeAgentStatus;
  /** The folder Explorer shows, when the page is Explorer. */
  readonly currentKey: string | null;
  readonly isExpanded: (rootId: string, path: string) => boolean;
  readonly setExpanded: (rootId: string, path: string, expanded: boolean) => void;
  readonly hrefFor: (rootId: string, path: string) => string;
  /** A volume's own listing answered 403 or 404: fold it away and ask the
   *  roots again, which drops it if it is gone or no longer visible. */
  readonly volumeLost: (rootId: string, path: string) => void;
}

/**
 * The sidebar's Files section (docs/design/ui-refresh.md § 4.2): the visible
 * roots with their folder trees, which folders are expanded, the current
 * folder, and agent status. Each folder's subfolders load only while it is
 * expanded (`useFolderChildren`). The current Explorer folder's ancestors
 * expand when the location changes, so it is in view. Agent status is read
 * only when a visible root is agent-backed and is shown only for those
 * roots (Appendix A, Data visibility). Roots refetch on window focus; a root
 * that is gone takes its cached listings with it.
 */
export function useFilesSection(): FilesSectionModel {
  const pathname = usePathname();
  // The effective workspace role (`effectiveWorkspaceRole`: null until the
  // live role is looked up), the one rule every permission reads.
  const identity = useWorkspaceIdentity();

  const rootsQuery = useRoots();
  const roots = useMemo(() => rootsQuery.data ?? [], [rootsQuery.data]);
  const hasAgentRoot = roots.some((root) => root.provider === "agent" && !!root.agentId);
  // The one agent-status query, shared with Home.
  const agents = useAgentStatuses(identity, hasAgentRoot);

  const forget = useForgetFolderListings();
  const accessEnded = isWorkspaceAccessEnded(rootsQuery.error);
  useEffect(() => {
    // Access ended: no folder listing outlives it.
    if (accessEnded) {
      forget.outside(new Set());
      return;
    }
    if (!rootsQuery.data) return;
    const visible = rootsQuery.data;
    forget.outside(new Set(visible.map((root) => root.id)));
  }, [rootsQuery.data, accessEnded, forget]);

  const { currentPath, currentRootId } = useExplorerStore(useShallow((state) => ({
    currentPath: state.currentPath,
    currentRootId: state.currentRootId,
  })));
  const onExplorer = pathname === EXPLORER_ROUTE;
  const currentKey = onExplorer && currentPath && currentRootId ? folderKey(currentRootId, currentPath) : null;

  // Which folders are expanded is the user's view of this workspace: it
  // outlives the sidebar's own mounts (collapse and expand, the drawer).
  const scope = expansionScope(identity);
  const expanded = useSidebarExpansion((state) => state.byScope[scope] ?? NO_EXPANDED);
  const setExpanded = useCallback((rootId: string, path: string, open: boolean) => {
    useSidebarExpansion.getState().set(scope, [folderKey(rootId, path)], open);
  }, [scope]);

  // Reveal the current folder: expand the folders above it.
  const currentRoot = currentRootId ? roots.find((root) => root.id === currentRootId) ?? null : null;
  useEffect(() => {
    if (!onExplorer || !currentRoot || !currentPath) return;
    const above = ancestorsOf(currentRoot, currentPath);
    if (above.length === 0) return;
    useSidebarExpansion.getState().set(scope, above.map((path) => folderKey(currentRoot.id, path)), true);
  }, [onExplorer, currentRoot, currentPath, scope]);

  const isExpanded = useCallback((rootId: string, path: string) => expanded.includes(folderKey(rootId, path)), [expanded]);
  const { data: agentData, isError: agentError } = agents;
  // Through the shared rule (with Home): a failed latest read is "unknown",
  // never a stale Online.
  const agentStatus = useCallback((root: StorageRoot): VolumeAgentStatus => {
    if (root.provider !== "agent" || !root.agentId) return null;
    return agentStateFor({ data: agentData, isError: agentError }, root.agentId);
  }, [agentData, agentError]);

  const { refetch } = rootsQuery;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  const volumeLost = useCallback((rootId: string, path: string) => {
    setExpanded(rootId, path, false);
    void refetch();
  }, [setExpanded, refetch]);

  return {
    // A lapse wins over volumes cached before it (a 402 keeps the old data).
    status: isBillingLapsed(rootsQuery.error) ? "lapsed" : accessEnded ? "denied" : rootsQuery.data ? "ready" : rootsQuery.isError ? "error" : "loading",
    roots,
    retry,
    agentStatus,
    currentKey,
    isExpanded,
    setExpanded,
    hrefFor: explorerHref,
    volumeLost,
  };
}

export interface FolderChildren {
  /** The subfolders loaded so far (directories only). */
  readonly folders: ReadonlyArray<{ name: string; path: string }>;
  /** Whether the folder has been listed at least once. */
  readonly loaded: boolean;
  readonly loading: boolean;
  /** The listing failed for another reason than a lost entry. */
  readonly failed: boolean;
  /** The folder is gone or no longer readable (403/404): the tree drops it
   *  and everything under it. */
  readonly accessLost: boolean;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly loadMore: () => void;
  readonly retry: () => void;
}

/**
 * One folder's subfolders for the tree, loaded while `path` is non-null (the
 * folder is expanded), page by page with "More folders…". It is Explorer's
 * folder listing (`useFiles`) in name order, which Explorer's own view shares
 * when sorted by name; it refetches on window focus like every listing. A
 * 403 or 404 drops the listings cached under the folder.
 */
export function useFolderChildren(path: string | null, rootId: string): FolderChildren {
  const listing = useFiles(path, rootId);
  const forget = useForgetFolderListings();
  const accessLost = !!path && isAccessLost(listing.error);
  useEffect(() => {
    if (accessLost && path) forget.under(path);
  }, [accessLost, path, forget]);
  const entries = listing.data;
  const folders = useMemo(
    () => (entries ?? []).filter((entry) => entry.type === "directory").map((entry) => ({ name: entry.name, path: entry.path })),
    [entries],
  );
  const { fetchNextPage, refetch, hasNextPage, isFetchingNextPage } = listing;
  const loadMore = useCallback(() => {
    if (!isFetchingNextPage) void fetchNextPage();
  }, [fetchNextPage, isFetchingNextPage]);
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  return {
    folders,
    loaded: entries !== undefined,
    loading: !!path && listing.isLoading,
    failed: !!path && listing.isError && !accessLost,
    accessLost,
    hasMore: !!hasNextPage,
    loadingMore: isFetchingNextPage,
    loadMore,
    retry,
  };
}
