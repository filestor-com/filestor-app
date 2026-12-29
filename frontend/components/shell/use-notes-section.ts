"use client";

import { useCallback, useEffect, useMemo } from "react";
import { create } from "zustand";
import { usePathname, useSearchParams } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import type { StorageRoot } from "@/lib/api";
import {
  isAccessLost,
  isBillingLapsed,
  isWorkspaceAccessEnded,
  useNotesActions,
  useNotesGraph,
  useRoots,
  useWorkspaceIdentity,
} from "@/lib/hooks";
import { canEditFiles, canManageRoots } from "@/lib/permissions";
import { tagCounts, buildGraph } from "@/lib/notes/graph";
import { NOTES_ROUTE, notesHref, type NotesLocationView } from "@/lib/notes/location";
import { useNotesStore } from "@/lib/notes/store";
import { buildNoteTree, type TreeNode } from "@/lib/notes/tree";
import type { NoteIndexEntry, NotesGraphResponse } from "@/lib/notes/types";
import { useNotesLocationCommands } from "@/components/notes/use-notes-location";

/** Whose sidebar state: the user and workspace. */
function scopeOf(identity: { userId: string | null; organizationId: string | null }): string {
  return `${identity.organizationId ?? ""}:${identity.userId ?? ""}`;
}

/** The opened vaults, per user and workspace, in this browser. */
export const NOTES_VAULTS_STORAGE_PREFIX = "filestor-notes-vaults:";

function readStoredVaults(scope: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(`${NOTES_VAULTS_STORAGE_PREFIX}${scope}`);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    // Malformed: as if nothing was stored.
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : null;
  } catch {
    return null; // blocked site data
  }
}

function writeStoredVaults(scope: string, ids: readonly string[]) {
  try {
    window.localStorage.setItem(`${NOTES_VAULTS_STORAGE_PREFIX}${scope}`, JSON.stringify(ids));
  } catch {
    /* blocked or full: the list lasts for this tab only */
  }
}

const NO_IDS: readonly string[] = [];
const NO_EXPANSION: Readonly<Record<string, boolean>> = {};

/**
 * The sidebar's opened vaults (docs/design/ui-refresh.md § 4.2: any root can
 * be opened as a vault), and which of a vault's folders are collapsed, per
 * user and workspace. The vault list is kept in `localStorage` (read once
 * per scope, ignored when malformed or blocked); the collapsed folders and
 * the member's vault expansions for the tab's life, so the drawer and a
 * collapsed sidebar keep the view. A vault starts collapsed unless Notes
 * shows it (docs/design/sidebar-navigation-refresh.md, Part B).
 */
export const useNotesSidebarState = create<{
  vaults: Record<string, readonly string[] | null>;
  collapsed: Record<string, readonly string[]>;
  /** The member's own expand (true) or collapse (false) of a vault, by
   *  root id, per scope; a vault without one follows the default. */
  vaultExpansion: Record<string, Readonly<Record<string, boolean>>>;
  load: (scope: string) => readonly string[] | null;
  setVaults: (scope: string, ids: readonly string[]) => void;
  setCollapsed: (scope: string, keys: string[], collapsed: boolean) => void;
  setVaultExpanded: (scope: string, rootId: string, expanded: boolean) => void;
}>()((set, get) => ({
  vaults: {},
  collapsed: {},
  vaultExpansion: {},
  load: (scope) => {
    const known = get().vaults;
    if (scope in known) return known[scope];
    const stored = readStoredVaults(scope);
    set({ vaults: { ...known, [scope]: stored } });
    return stored;
  },
  setVaults: (scope, ids) => {
    writeStoredVaults(scope, ids);
    set({ vaults: { ...get().vaults, [scope]: [...ids] } });
  },
  setCollapsed: (scope, keys, collapsed) => {
    const current = get().collapsed[scope] ?? NO_IDS;
    const next = collapsed
      ? [...current, ...keys.filter((key) => !current.includes(key))]
      : current.filter((key) => !keys.includes(key));
    if (next.length === current.length && next.every((key, index) => key === current[index])) return;
    set({ collapsed: { ...get().collapsed, [scope]: next } });
  },
  setVaultExpanded: (scope, rootId, expanded) => {
    const current = get().vaultExpansion[scope] ?? NO_EXPANSION;
    if (current[rootId] === expanded) return;
    set({ vaultExpansion: { ...get().vaultExpansion, [scope]: { ...current, [rootId]: expanded } } });
  },
}));

/** A folder's key in the collapsed list. */
function folderCollapseKey(rootId: string, relPath: string): string {
  return `folder\u0000${rootId}\u0000${relPath}`;
}

/** A tree item's key (`data-tree-key`). */
export function noteTreeKey(rootId: string, node: { type: "file"; path: string } | { type: "folder"; relPath: string }): string {
  return node.type === "file" ? `note\u0000${rootId}\u0000${node.path}` : `folder\u0000${rootId}\u0000${node.relPath}`;
}

/** The folders above a note or folder, root-relative, from the top down. */
function ancestorFolders(relPath: string): string[] {
  const parts = relPath.split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/**
 * The opened vaults and the command that opens one (the section's "Add
 * vault…" and Files' "Open as vault"). The vault the Notes page shows is
 * always among them and is added to the stored list; with nothing stored the
 * list starts with the vault last shown, else the first root. Only visible
 * roots are listed.
 */
export function useNotesVaults() {
  const identity = useWorkspaceIdentity();
  const scope = scopeOf(identity);
  const pathname = usePathname();
  const onNotes = pathname === NOTES_ROUTE;
  const rootsQuery = useRoots();
  const roots = useMemo(() => rootsQuery.data ?? [], [rootsQuery.data]);
  const stored = useNotesSidebarState((state) => (scope in state.vaults ? state.vaults[scope] : undefined));
  useEffect(() => {
    if (stored === undefined) useNotesSidebarState.getState().load(scope);
  }, [scope, stored]);
  const currentRootId = useNotesStore((state) => state.currentRootId);
  const { showVault } = useNotesLocationCommands();

  const vaults = useMemo(() => {
    if (stored === undefined) return [];
    const visible = new Map(roots.map((root) => [root.id, root]));
    const ids = stored ?? (currentRootId && visible.has(currentRootId) ? [currentRootId] : roots[0] ? [roots[0].id] : []);
    const list = ids.map((id) => visible.get(id)).filter((root): root is StorageRoot => !!root);
    // The vault Notes shows is always listed.
    const shown = onNotes && currentRootId ? visible.get(currentRootId) : undefined;
    if (shown && !list.includes(shown)) list.push(shown);
    return list;
  }, [stored, roots, currentRootId, onNotes]);

  // Keep the vault Notes shows in the stored list.
  useEffect(() => {
    if (stored === undefined || !onNotes || !currentRootId || !roots.some((root) => root.id === currentRootId)) return;
    const ids = stored ?? vaults.map((root) => root.id);
    if (!ids.includes(currentRootId) || stored === null) {
      useNotesSidebarState.getState().setVaults(scope, ids.includes(currentRootId) ? ids : [...ids, currentRootId]);
    }
  }, [stored, onNotes, currentRootId, roots, vaults, scope]);

  const available = useMemo(() => roots.filter((root) => !vaults.includes(root)), [roots, vaults]);

  /** Open `rootId` as a vault: list it and show it in Notes. */
  const open = useCallback((rootId: string) => {
    const state = useNotesSidebarState.getState();
    const ids = state.load(scope) ?? vaults.map((root) => root.id);
    if (!ids.includes(rootId)) state.setVaults(scope, [...ids, rootId]);
    state.setVaultExpanded(scope, rootId, true);
    showVault(rootId, "all");
  }, [scope, vaults, showVault]);

  /** Take a vault out of the sidebar (its notes stay where they are). */
  const remove = useCallback((rootId: string) => {
    const state = useNotesSidebarState.getState();
    const ids = state.load(scope) ?? vaults.map((root) => root.id);
    const remaining = ids.filter((id) => id !== rootId);
    state.setVaults(scope, remaining);
    // A bare `/notes` lands on the vault Notes last showed: once that one is
    // taken out (never the one Notes shows now), the next opened vault takes
    // its place, so the landing never brings the removed vault back.
    const notes = useNotesStore.getState();
    if (notes.currentRootId === rootId) {
      const visible = new Set(vaults.map((root) => root.id));
      notes.setCurrentRootId(remaining.find((id) => visible.has(id)) ?? null);
    }
  }, [scope, vaults]);

  return { vaults, available, open, remove, scope, loaded: stored !== undefined };
}

export type NotesSectionStatus = "loading" | "error" | "lapsed" | "denied" | "ready";

export interface NotesVaultModel {
  readonly root: StorageRoot;
  /** The vault Notes shows (or last showed): expanded with its tools. */
  readonly current: boolean;
  readonly href: string;
  /** The root itself is the displayed directory, even with the tree folded. */
  readonly atRoot: boolean;
}

export interface NotesSectionModel {
  readonly status: NotesSectionStatus;
  readonly retry: () => void;
  readonly vaults: readonly NotesVaultModel[];
  /** Visible roots not yet opened, for "Add vault…". */
  readonly available: readonly StorageRoot[];
  readonly openVault: (rootId: string) => void;
  /** Offered except for the vault the Notes page shows. */
  readonly canRemoveVault: (rootId: string) => boolean;
  readonly removeVault: (rootId: string) => void;
  /** The current vault, expanded below its row. */
  readonly current: StorageRoot | null;
  readonly currentExpanded: boolean;
  readonly setVaultExpanded: (rootId: string, expanded: boolean) => void;
  /** The current vault's index: `loading`, `error` (with retry), `ready`. */
  readonly graphStatus: "loading" | "error" | "ready";
  readonly retryGraph: () => void;
  readonly graph: NotesGraphResponse | undefined;
  readonly notes: readonly NoteIndexEntry[];
  readonly folders: readonly string[];
  readonly truncated: boolean;
  /** The current vault's tree, filtered by tag. */
  readonly tree: readonly TreeNode[];
  readonly tags: readonly { tag: string; count: number }[];
  readonly tagFilter: string | null;
  readonly setTagFilter: (tag: string | null) => void;
  readonly isFolderCollapsed: (relPath: string) => boolean;
  readonly setFolderCollapsed: (relPath: string, collapsed: boolean) => void;
  /** The tree item of the note the Notes page shows, if in this vault. */
  readonly currentKey: string | null;
  readonly folderHref: (relPath: string) => string;
  readonly noteHref: (path: string) => string;
  readonly refresh: (rootId?: string) => void;
  readonly canEdit: boolean;
  /** Moves are object-storage only (the backend refuses agent roots). */
  readonly canMove: boolean;
  /** Managers: Access…, once the live role is known. */
  readonly canManageAccess: boolean;
}

/**
 * The sidebar's NOTES section (docs/design/ui-refresh.md § 4.2): the opened
 * vaults, the current one expanded with its tree and tag filter. The current vault is
 * the one Notes shows (the URL's, on `/notes`), else the one it last showed
 * while still opened, else the first opened vault. Its index is the shared
 * notes graph, read only while it is expanded; a 403 or 404 on it (the vault
 * is gone or no longer readable) asks for the roots again, which drops the
 * vault if it went. A roots read that ends access (401, 402, 403, 404) wins
 * over vaults read before it, as in Files. Role-dependent actions read the
 * effective workspace role (`effectiveWorkspaceRole`): edits for editors and
 * above, Access… for managers, nothing until the live role is known.
 */
export function useNotesSection(): NotesSectionModel {
  const identity = useWorkspaceIdentity();
  const pathname = usePathname();
  const onNotes = pathname === NOTES_ROUTE;
  const rootsQuery = useRoots();
  const { vaults, available, open, remove, scope } = useNotesVaults();
  const notesActions = useNotesActions();
  const { currentRootId, activeView, activeTabPath, tagFilter, setTagFilter } = useNotesStore(useShallow((state) => ({
    currentRootId: state.currentRootId,
    activeView: state.activeView,
    activeTabPath: state.activeTabPath,
    tagFilter: state.tagFilter,
    setTagFilter: state.setTagFilter,
  })));

  const current = vaults.find((root) => root.id === currentRootId) ?? vaults[0] ?? null;
  const collapsedKeys = useNotesSidebarState((state) => state.collapsed[scope] ?? NO_IDS);
  const vaultExpansion = useNotesSidebarState((state) => state.vaultExpansion[scope] ?? NO_EXPANSION);
  // Collapsed unless Notes shows it, until the member chooses
  // (sidebar-navigation-refresh.md, Part B).
  const currentExpanded = !!current && (vaultExpansion[current.id] ?? (onNotes && current.id === currentRootId));
  const setVaultExpanded = useCallback((rootId: string, expanded: boolean) => {
    useNotesSidebarState.getState().setVaultExpanded(scope, rootId, expanded);
  }, [scope]);

  const graphQuery = useNotesGraph(current && currentExpanded ? current.id : null);
  const graphLost = isAccessLost(graphQuery.error);
  // A 403 or 404 on the index is authoritative over the index read before
  // it, which React Query keeps: nothing of it shows while the roots decide.
  const graph = graphLost ? undefined : graphQuery.data as NotesGraphResponse | undefined;
  const { refetch: refetchRoots } = rootsQuery;
  // The vault is gone or no longer readable: the roots decide.
  useEffect(() => {
    if (graphLost) void refetchRoots();
  }, [graphLost, refetchRoots]);
  const lapsedGraph = isBillingLapsed(graphQuery.error);

  const shownRoot = onNotes && current && current.id === currentRootId;
  const shownView: NotesLocationView | null = shownRoot ? (activeView === "graph" || activeView === "calendar" || activeView === "journal" ? activeView : "notes") : null;
  const params = useSearchParams();
  const requested = shownRoot && shownView === "notes" && !activeTabPath ? params.get("folder") : null;
  const folder = useMemo(() => {
    if (!requested || !graph) return null;
    const prefix = requested + "/";
    return graph.folders?.some((rel) => rel === requested || rel.startsWith(prefix))
      || graph.notes.some((note) => note.relPath.startsWith(prefix)) ? requested : null;
  }, [requested, graph]);
  const currentKey = !shownRoot || shownView !== "notes" ? null
    : activeTabPath ? noteTreeKey(current.id, { type: "file", path: activeTabPath })
    : folder ? noteTreeKey(current.id, { type: "folder", relPath: folder }) : null;

  // Reveal the selected folder or note by opening its ancestors.
  const rootPath = current?.path ?? null;
  useEffect(() => {
    if (!current || !shownRoot || !rootPath) return;
    const prefix = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
    const relative = folder || (activeTabPath?.startsWith(prefix) ? activeTabPath.slice(prefix.length) : null);
    if (!relative) return;
    const above = ancestorFolders(relative);
    if (above.length > 0) useNotesSidebarState.getState().setCollapsed(scope, above.map((rel) => folderCollapseKey(current.id, rel)), false);
  }, [current, activeTabPath, folder, shownRoot, rootPath, scope]);

  const notes = useMemo(() => graph?.notes ?? [], [graph]);
  const folders = useMemo(() => graph?.folders ?? [], [graph]);
  // Empty folders have no tagged notes.
  const tree = useMemo(() => tagFilter
    ? buildNoteTree(notes.filter((note) => note.tags.includes(tagFilter)), [])
    : buildNoteTree(notes, folders), [notes, folders, tagFilter]);
  const tags = useMemo(() => (graph ? tagCounts(buildGraph(graph.notes)) : []), [graph]);

  const isFolderCollapsed = useCallback((relPath: string) => !!current && collapsedKeys.includes(folderCollapseKey(current.id, relPath)), [current, collapsedKeys]);
  const setFolderCollapsed = useCallback((relPath: string, collapsed: boolean) => {
    if (current) useNotesSidebarState.getState().setCollapsed(scope, [folderCollapseKey(current.id, relPath)], collapsed);
  }, [current, scope]);

  const currentId = current?.id ?? null;
  /** Read a vault's index afresh: the current vault's, or `rootId`'s. */
  const refresh = useCallback((rootId?: string) => {
    const id = rootId ?? currentId;
    if (id) void notesActions.refreshGraph(id, true).catch(() => {});
  }, [currentId, notesActions]);
  const { refetch: refetchGraph } = graphQuery;
  const retryGraph = useCallback(() => { void refetchGraph(); }, [refetchGraph]);
  const retry = useCallback(() => { void refetchRoots(); }, [refetchRoots]);

  const accessEnded = isWorkspaceAccessEnded(rootsQuery.error);
  const status: NotesSectionStatus = isBillingLapsed(rootsQuery.error) || lapsedGraph
    ? "lapsed"
    : accessEnded
      ? "denied"
      : rootsQuery.data
        ? "ready"
        : rootsQuery.isError
          ? "error"
          : "loading";

  const vaultModels = useMemo(() => vaults.map((root) => ({
    root,
    current: root === current,
    href: notesHref(root.id, { folder: "" }),
    atRoot: root === current && shownView === "notes" && !activeTabPath && !requested,
  })), [vaults, current, shownView, activeTabPath, requested]);

  const canEdit = canEditFiles(identity.role);
  return {
    status,
    retry,
    vaults: vaultModels,
    available,
    openVault: open,
    canRemoveVault: (rootId) => !(onNotes && rootId === currentRootId),
    removeVault: remove,
    current,
    currentExpanded,
    setVaultExpanded,
    graphStatus: graph ? "ready" : graphQuery.isError && !graphLost ? "error" : "loading",
    retryGraph,
    graph,
    notes,
    folders,
    truncated: Boolean(graph?.truncated),
    tree,
    tags,
    tagFilter,
    setTagFilter,
    isFolderCollapsed,
    setFolderCollapsed,
    currentKey,
    folderHref: (folder) => (current ? notesHref(current.id, { folder }) : NOTES_ROUTE),
    noteHref: (path) => (current ? notesHref(current.id, { path }) : NOTES_ROUTE),
    refresh,
    canEdit,
    canMove: canEdit && (current?.provider === "r2" || current?.provider === "s3"),
    canManageAccess: canManageRoots(identity.role),
  };
}
