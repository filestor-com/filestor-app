import { useCallback, useEffect, useMemo, useRef } from "react";
import { isWorkspaceAccessEnded, useRoots, useNotesGraph, useNotesActions } from "@/lib/hooks";
import type { StorageRoot } from "@/lib/api";
import type { NotesGraphResponse } from "@/lib/notes/types";
import { useNotesStore } from "@/lib/notes/store";
import { backlinksFor, buildGraph } from "@/lib/notes/graph";
import { useRecordOpenedItem } from "@/components/home/use-recent-items";

const GRAPH_REFRESH_DEBOUNCE_MS = 2500;

export function useNotesWorkspaceData() {
  const notesActions = useNotesActions();
  // The vault and view are the URL's (`useNotesLocationSync`), which also
  // replaces a URL whose vault is gone before the store shows it.
  const { currentRootId, openTabs, activeTabPath } = useNotesStore();
  const { data: roots, isLoading: rootsLoading, isFetched: rootsFetched } = useRoots();
  const rootList = (roots as StorageRoot[] | undefined) ?? [];

  const currentRoot = rootList.find((r) => r.id === currentRootId) ?? null;
  const { data: graphData, isLoading: graphLoading, isError: graphIsError, error: graphError, refetch: refetchGraph } = useNotesGraph(currentRootId);
  // The vault's index could not be read and nothing earlier is shown: the
  // Graph says so (§ 5.4) rather than calling the vault empty.
  const graphFailed = graphIsError && (!graphData || isWorkspaceAccessEnded(graphError));
  const retryGraph = useCallback(() => { void refetchGraph(); }, [refetchGraph]);
  const response = graphFailed ? undefined : graphData as NotesGraphResponse | undefined;
  const graph = useMemo(() => (response ? buildGraph(response.notes) : null), [response]);
  const notes = response?.notes ?? [];
  const folders = response?.folders ?? [];
  // Scope tabs to the selected vault: a tab opened in another vault must not
  // stay active while link resolution / graph / new-note actions now target a
  // different root. Tabs from other vaults are retained in the store and
  // reappear when their vault is reselected.
  const vaultTabs = useMemo(
    () => openTabs.filter((t) => t.rootId === currentRootId),
    [openTabs, currentRootId],
  );
  const activeTab = vaultTabs.find((t) => t.path === activeTabPath) ?? null;
  // The open note joins Home's "Jump back in" (docs/design/ui-refresh.md § 5.1).
  useRecordOpenedItem(activeTab?.path ?? null, "note", activeTab?.rootId ?? null);
  const activeBacklinks = useMemo(
    () => (activeTab && graph ? backlinksFor(activeTab.path, graph) : []),
    [activeTab, graph],
  );

  // Debounced cache read after edits. The file-write route patches the cached
  // note entry, so this updates links/tags without re-walking the vault.
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshGraphNow = useCallback(async (forceRefresh = false) => {
    if (!currentRootId) return;
    await notesActions.refreshGraph(currentRootId, forceRefresh);
  }, [currentRootId, notesActions]);

  const scheduleGraphRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => void refreshGraphNow(), GRAPH_REFRESH_DEBOUNCE_MS);
  }, [refreshGraphNow]);

  useEffect(() => () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
  }, []);

  const titleForPath = useCallback(
    (path: string) =>
      graph?.nodes.find((n) => n.path === path)?.title ??
      path.slice(path.lastIndexOf("/") + 1).replace(/\.(md|markdown)$/i, ""),
    [graph],
  );

  return { roots, rootsLoading, rootsFetched, rootList, currentRoot, graphLoading,
    response, graph, notes, folders, vaultTabs, activeTab, activeBacklinks,
    graphFailed, retryGraph, refreshGraphNow, scheduleGraphRefresh, titleForPath };
}
