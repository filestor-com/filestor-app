import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { NoteTab } from "./types";
import type { NotesLocationView } from "./location";

export type NotesViewMode = "source" | "split" | "reading";

/** Which workspace pane the Obsidian-style icon rail has selected. */
/** "publish" and "board" are retired rail views, kept only so a persisted
 *  value is recognized and reset to "notes" (`use-notes-workspace-data.ts`). */
export type NotesView = "notes" | "publish" | "graph" | "calendar" | "journal" | "board";
/** The note side panel's tabs, in order (docs/design/ui-refresh.md § 5.3). */
export const NOTES_SIDE_PANEL_VIEWS = ["outline", "backlinks", "scratch"] as const;
export type NotesSidePanelView = (typeof NOTES_SIDE_PANEL_VIEWS)[number];

function isSidePanelView(value: unknown): value is NotesSidePanelView {
  return (NOTES_SIDE_PANEL_VIEWS as readonly unknown[]).includes(value);
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface NotesState {
  currentRootId: string | null;
  /** The rail-selected main view. */
  activeView: NotesView;
  viewMode: NotesViewMode;
  backlinksWidth: number;
  noteSplitRatio: number;
  backlinksOpen: boolean;
  sidePanelView: NotesSidePanelView;
  scratchPad: string;
  /** Vault-relative folder that holds daily/journal notes (Calendar + Journal). */
  journalFolder: string;
  /** Active tag filter for the sidebar tree (null = show all). */
  tagFilter: string | null;
  openTabs: NoteTab[];
  activeTabPath: string | null;
  /** Paths with unsaved edits (drives the dot on tabs + save status). */
  dirtyPaths: string[];
  /** Each vault's note last in front, so a vault's note tabs come back as
   *  they were (docs/design/ui-refresh.md § 4.2). Memory only. */
  lastActiveByRoot: Record<string, string>;

  setCurrentRootId: (id: string | null) => void;
  setActiveView: (view: NotesView) => void;
  setViewMode: (mode: NotesViewMode) => void;
  setBacklinksWidth: (width: number) => void;
  setNoteSplitRatio: (ratio: number) => void;
  toggleBacklinks: () => void;
  setBacklinksOpen: (open: boolean) => void;
  setSidePanelView: (view: NotesSidePanelView) => void;
  setScratchPad: (text: string) => void;
  setJournalFolder: (folder: string) => void;
  setTagFilter: (tag: string | null) => void;
  openTab: (tab: NoteTab) => void;
  /** Close a tab: by default the current vault's; `rootId` names another. */
  closeTab: (path: string, rootId?: string) => void;
  setActiveTab: (path: string) => void;
  /** Give a vault's open tabs the titles its index has for them (`titles`
   *  by path), so a tab opened before the index arrived is named right. */
  retitleTabs: (rootId: string, titles: ReadonlyMap<string, string>) => void;
  /** Add a tab without bringing it to the front: the URL does that
   *  (`showLocation`), so a navigation can name a tab already known. */
  ensureTab: (tab: NoteTab) => void;
  /** Show the URL's location (`useNotesLocationSync` only): its vault, its
   *  view and, with the note tabs, the note in front (null for none). */
  showLocation: (location: { rootId: string; view: NotesLocationView; path: string | null }) => void;
  /** Reflect a rename/move: swap a tab's path+title in place. */
  retargetTab: (oldPath: string, tab: NoteTab) => void;
  setDirty: (path: string, dirty: boolean) => void;
  /** The signed-in user or workspace changed (Appendix A, Identity): close
   *  every tab and forget the vault, tag filter, scratch pad and dirty paths;
   *  keep view preferences (modes, panel sizes, journal folder). */
  reset: () => void;
}

/** The note last in front in `rootId`, while its tab is still open. */
export function rememberedNoteFor(state: Pick<NotesState, "openTabs" | "lastActiveByRoot">, rootId: string): string | null {
  const path = state.lastActiveByRoot[rootId];
  return path && state.openTabs.some((tab) => tab.rootId === rootId && tab.path === path) ? path : null;
}

export const useNotesStore = create<NotesState>()(
  persist(
    (set, get) => ({
      currentRootId: null,
      activeView: "notes",
      viewMode: "split",
      backlinksWidth: 280,
      noteSplitRatio: 0.5,
      backlinksOpen: true,
      sidePanelView: "outline",
      scratchPad: "",
      journalFolder: "Journal",
      tagFilter: null,
      openTabs: [],
      activeTabPath: null,
      dirtyPaths: [],
      lastActiveByRoot: {},

      setCurrentRootId: (id) => set({ currentRootId: id, tagFilter: null }),
      setActiveView: (activeView) => set({ activeView }),
      setViewMode: (viewMode) => set({ viewMode }),
      setBacklinksWidth: (width) => set({ backlinksWidth: clamp(width, 220, 560) }),
      setNoteSplitRatio: (ratio) => set({ noteSplitRatio: clamp(ratio, 0.2, 0.8) }),
      toggleBacklinks: () => set((s) => ({ backlinksOpen: !s.backlinksOpen })),
      setBacklinksOpen: (backlinksOpen) => set({ backlinksOpen }),
      setSidePanelView: (sidePanelView) => set({ sidePanelView }),
      setScratchPad: (scratchPad) => set({ scratchPad }),
      setJournalFolder: (journalFolder) => set({ journalFolder: journalFolder.trim().replace(/^\/+|\/+$/g, "") || "Journal" }),
      setTagFilter: (tagFilter) => set({ tagFilter }),

      openTab: (tab) => {
        const { openTabs, lastActiveByRoot } = get();
        const remembered = { ...lastActiveByRoot, [tab.rootId]: tab.path };
        const existing = openTabs.find((t) => t.path === tab.path && t.rootId === tab.rootId);
        if (existing) {
          set({ activeTabPath: tab.path, lastActiveByRoot: remembered });
          return;
        }
        set({ openTabs: [...openTabs, tab], activeTabPath: tab.path, lastActiveByRoot: remembered });
      },

      retitleTabs: (rootId, titles) => {
        const { openTabs } = get();
        let changed = false;
        const next = openTabs.map((tab) => {
          const title = tab.rootId === rootId ? titles.get(tab.path) : undefined;
          if (title === undefined || title === tab.title) return tab;
          changed = true;
          return { ...tab, title };
        });
        if (changed) set({ openTabs: next });
      },

      ensureTab: (tab) => {
        const { openTabs } = get();
        if (openTabs.some((t) => t.path === tab.path && t.rootId === tab.rootId)) return;
        set({ openTabs: [...openTabs, tab] });
      },

      showLocation: ({ rootId, view, path }) => {
        const state = get();
        const next: Partial<NotesState> = { activeView: view };
        // A vault change clears the tag filter, as choosing a vault always did.
        if (state.currentRootId !== rootId) {
          next.currentRootId = rootId;
          next.tagFilter = null;
        }
        if (view === "notes") {
          next.activeTabPath = path;
          if (path) next.lastActiveByRoot = { ...state.lastActiveByRoot, [rootId]: path };
        }
        set(next);
      },

      closeTab: (path, rootId) => {
        const { currentRootId, openTabs, activeTabPath, dirtyPaths, lastActiveByRoot } = get();
        const vault = rootId ?? currentRootId;
        const idx = openTabs.findIndex((t) => t.path === path && (!vault || t.rootId === vault));
        if (idx === -1) return;
        const closed = openTabs[idx];
        const next = openTabs.filter((t, i) => i !== idx);
        const neighbor =
          next.slice(idx).find((t) => t.rootId === closed.rootId) ??
          next.slice(0, idx).reverse().find((t) => t.rootId === closed.rootId) ??
          null;
        // The vault's note in front moves to the closed tab's neighbour.
        let nextActive = activeTabPath;
        let remembered = lastActiveByRoot;
        if (lastActiveByRoot[closed.rootId] === path) {
          remembered = { ...lastActiveByRoot };
          if (neighbor) remembered[closed.rootId] = neighbor.path;
          else delete remembered[closed.rootId];
        }
        if (activeTabPath === path && (!currentRootId || closed.rootId === currentRootId)) nextActive = neighbor ? neighbor.path : null;
        set({
          openTabs: next,
          activeTabPath: nextActive,
          lastActiveByRoot: remembered,
          dirtyPaths: next.some((t) => t.path === path) ? dirtyPaths : dirtyPaths.filter((p) => p !== path),
        });
      },

      setActiveTab: (path) => {
        const { currentRootId, lastActiveByRoot } = get();
        set({
          activeTabPath: path,
          lastActiveByRoot: currentRootId ? { ...lastActiveByRoot, [currentRootId]: path } : lastActiveByRoot,
        });
      },

      retargetTab: (oldPath, tab) => {
        const { openTabs, activeTabPath, dirtyPaths, lastActiveByRoot } = get();
        set({
          openTabs: openTabs.map((t) => (t.path === oldPath && t.rootId === tab.rootId ? tab : t)),
          activeTabPath: activeTabPath === oldPath ? tab.path : activeTabPath,
          lastActiveByRoot: lastActiveByRoot[tab.rootId] === oldPath ? { ...lastActiveByRoot, [tab.rootId]: tab.path } : lastActiveByRoot,
          dirtyPaths: dirtyPaths.map((p) => (p === oldPath ? tab.path : p)),
        });
      },

      reset: () => set({
        currentRootId: null,
        tagFilter: null,
        openTabs: [],
        activeTabPath: null,
        dirtyPaths: [],
        lastActiveByRoot: {},
        scratchPad: "",
      }),

      setDirty: (path, dirty) => {
        const { dirtyPaths } = get();
        const has = dirtyPaths.includes(path);
        if (dirty && !has) set({ dirtyPaths: [...dirtyPaths, path] });
        else if (!dirty && has) set({ dirtyPaths: dirtyPaths.filter((p) => p !== path) });
      },
    }),
    {
      name: "filestor-notes",
      merge: (persisted, current) => {
        if (!persisted || typeof persisted !== "object") return current;
        const persistedState = { ...(persisted as Partial<NotesState>) };
        delete persistedState.scratchPad;
        // A stored tab this version does not have opens the first one.
        if (!isSidePanelView(persistedState.sidePanelView)) delete persistedState.sidePanelView;
        return { ...current, ...persistedState, scratchPad: current.scratchPad };
      },
      partialize: (state) => ({
        currentRootId: state.currentRootId,
        activeView: state.activeView,
        viewMode: state.viewMode,
        backlinksWidth: state.backlinksWidth,
        noteSplitRatio: state.noteSplitRatio,
        backlinksOpen: state.backlinksOpen,
        sidePanelView: state.sidePanelView,
        journalFolder: state.journalFolder,
      }),
    },
  ),
);
