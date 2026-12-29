import { entryRange, toggleEntry } from "./explorer-selection";
import type { TransferFailure } from "./hooks";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ViewMode = "grid" | "list" | "details";
type SortField = "name" | "size" | "modified" | "type";
export type SortOrder = "asc" | "desc";
export type TransferFailureSource = "clipboard" | "drag" | "upload";
export type ExplorerDialog = "rename" | "delete" | "newFolder" | "newFile" | "upload" | "access" | "details" | "versions" | "restoreDeleted" | "share" | "moveTo" | "copyTo" | "attachToNote" | null;

const SELECTION_DIALOGS = new Set<ExplorerDialog>([
  "rename", "moveTo", "copyTo", "delete", "access", "details", "versions", "share", "attachToNote",
]);

interface ClipboardState {
  operation: "copy" | "cut" | null;
  paths: string[];
}

/** What to do once a navigation reaches its folder: select entries in it
 *  and/or open one of Explorer's dialogs. */
export interface ExplorerArrival {
  rootId: string;
  path: string;
  select?: string[];
  dialog?: ExplorerDialog;
}

interface ExplorerState {
  /** The folder shown, and its root. The URL is the source of the location
   *  (docs/design/ui-refresh.md § 4.2): only `useExplorerLocationSync`
   *  writes these, after checking the URL against the roots. */
  currentPath: string | null;
  currentRootId: string | null;
  /** True while Explorer's URL names a location that is not shown yet (the
   *  roots are loading, or the URL is being replaced). */
  locationPending: boolean;
  /** Set by a navigation that selects or opens a dialog on arrival. */
  arrival: ExplorerArrival | null;
  viewMode: ViewMode;
  sortField: SortField;
  sortOrder: SortOrder;
  selectedPaths: string[];
  /** The Move to form keeps its key only while its own successes shorten
   *  the selection. A different selection or opening starts a new form. */
  moveBatch: { original: string[]; remaining: string[] } | null;
  visiblePaths: string[];
  /** Anchor for shift-click range selection — the last individually-clicked
   *  path. Cleared on navigation. */
  selectionAnchor: string | null;
  previewOpen: boolean;
  clipboard: ClipboardState;
  clipboardTransferPending: boolean;
  transferFailures: TransferFailure[];
  transferFailureSource: TransferFailureSource | null;
  /** A refused Explorer action's reason, shown in an ErrorBanner (replaces
   *  `window.alert`); cleared on dismiss and on every navigation (a new
   *  path, Back, Forward, Up). */
  notice: string | null;
  dialog: ExplorerDialog;

  /** Show a checked location: a new folder clears the selection, the
   *  anchor and the notice, then applies a matching arrival. */
  showLocation: (path: string, rootId: string) => void;
  /** No location (no visible root). */
  clearLocation: () => void;
  setLocationPending: (pending: boolean) => void;
  setArrival: (arrival: ExplorerArrival | null) => void;
  /** Apply an arrival for the folder already shown. */
  applyArrival: (arrival: ExplorerArrival) => void;
  setViewMode: (mode: ViewMode) => void;
  setSortField: (field: SortField) => void;
  setSortOrder: (order: SortOrder) => void;
  setSelectedPaths: (paths: string[]) => void;
  setVisiblePaths: (paths: string[]) => void;
  toggleSelection: (path: string, multi: boolean) => void;
  /** Shift-click range selection. `allPaths` is the visible entries in the
   *  current view's display order; the range is anchor→toPath inclusive.
   *  Without a prior anchor, falls back to single-select. */
  selectRange: (toPath: string, allPaths: string[]) => void;
  clearSelection: () => void;
  removeRelocated: (paths: string[], activeMove?: string[] | null) => void;
  togglePreview: () => void;
  setClipboard: (operation: "copy" | "cut", paths: string[]) => void;
  clearClipboard: () => void;
  beginClipboardTransfer: () => boolean;
  endClipboardTransfer: () => void;
  setTransferFailures: (failures: TransferFailure[], source: TransferFailureSource) => void;
  clearTransferFailures: () => void;
  setNotice: (notice: string | null) => void;
  setDialog: (dialog: ExplorerDialog) => void;
  /** The signed-in user or workspace changed (Appendix A, Identity): drop the
   *  location (and a pending one or arrival), selection, clipboard, open
   *  dialog, notice and pending transfers; keep view preferences (view mode,
   *  sort, preview). Browser history is the navigation-history store's. */
  reset: () => void;
}

/** What `reset()` restores: everything that belongs to one identity. */
const IDENTITY_STATE = {
  currentPath: null,
  currentRootId: null,
  locationPending: false,
  arrival: null,
  selectedPaths: [],
  moveBatch: null,
  visiblePaths: [],
  selectionAnchor: null,
  clipboard: { operation: null, paths: [] },
  clipboardTransferPending: false,
  transferFailures: [],
  transferFailureSource: null,
  notice: null,
  dialog: null,
} satisfies Partial<ExplorerState>;

export const useExplorerStore = create<ExplorerState>()(
  persist(
    (set, get) => ({
      currentPath: null,
      currentRootId: null,
      locationPending: false,
      arrival: null,
      viewMode: "details",
      sortField: "name",
      sortOrder: "asc",
      selectedPaths: [],
      moveBatch: null,
      visiblePaths: [],
      selectionAnchor: null,
      previewOpen: false,
      clipboard: { operation: null, paths: [] },
      clipboardTransferPending: false,
      transferFailures: [],
      transferFailureSource: null,
      notice: null,
      dialog: null,

      showLocation: (path, rootId) => {
        const state = get();
        if (state.currentPath !== path || state.currentRootId !== rootId) {
          // A dialog belongs to the folder it was opened in: it closes
          // rather than reopening on whatever is selected next (an arrival
          // below may open one for this folder).
          set({
            currentPath: path,
            currentRootId: rootId,
            selectedPaths: [],
            moveBatch: null,
            selectionAnchor: null,
            notice: null,
            dialog: null,
          });
        }
        const arrival = get().arrival;
        if (!arrival) return;
        if (arrival.rootId === rootId && arrival.path === path) get().applyArrival(arrival);
        else set({ arrival: null });
      },

      clearLocation: () => set({
        currentPath: null,
        currentRootId: null,
        selectedPaths: [],
        moveBatch: null,
        selectionAnchor: null,
        notice: null,
        arrival: null,
      }),

      setLocationPending: (pending) => {
        if (get().locationPending !== pending) set({ locationPending: pending });
      },

      setArrival: (arrival) => set({ arrival }),

      applyArrival: (arrival) => {
        const select = arrival.select;
        set({
          arrival: null,
          moveBatch: null,
          ...(select ? { selectedPaths: select, selectionAnchor: select[select.length - 1] ?? null } : {}),
          ...(arrival.dialog ? { dialog: arrival.dialog } : {}),
        });
      },


      setViewMode: (mode) => set({ viewMode: mode }),
      setSortField: (field) => set({ sortField: field }),
      setSortOrder: (order) => set({ sortOrder: order }),
      setSelectedPaths: (paths) => set({ selectedPaths: paths }),
      setVisiblePaths: (paths) => {
        const current = get().visiblePaths;
        if (
          current.length === paths.length &&
          current.every((path, index) => path === paths[index])
        ) return;
        set({ visiblePaths: paths });
      },

      toggleSelection: (path, multi) => set(toggleEntry(get(), path, multi)),
      selectRange: (path, paths) => set(entryRange(get(), path, paths)),
      clearSelection: () => set({ selectedPaths: [], selectionAnchor: null }),

      removeRelocated: (paths, activeMove) => {
        if (!paths.length) return;
        const state = get();
        const removed = new Set(paths);
        const remaining = state.selectedPaths.filter((path) => !removed.has(path));
        const anchorRemoved = state.selectionAnchor !== null && removed.has(state.selectionAnchor);
        if (remaining.length === state.selectedPaths.length) {
          if (anchorRemoved) set({ selectionAnchor: null });
          return;
        }
        set({
          selectedPaths: remaining,
          selectionAnchor: anchorRemoved || !remaining.length ? null : state.selectionAnchor,
          moveBatch: activeMove && remaining.length ? { original: activeMove, remaining } : null,
          // The page unmounts selection dialogs when their target goes away.
          // Clear their open flag too, or the next click reopens the dialog.
          dialog: !remaining.length && SELECTION_DIALOGS.has(state.dialog) ? null : state.dialog,
        });
      },

      togglePreview: () => set((s) => ({ previewOpen: !s.previewOpen })),
      setClipboard: (operation, paths) => set({ clipboard: { operation, paths } }),
      clearClipboard: () => set({ clipboard: { operation: null, paths: [] } }),
      beginClipboardTransfer: () => {
        if (get().clipboardTransferPending) return false;
        set({ clipboardTransferPending: true });
        return true;
      },
      endClipboardTransfer: () => set({ clipboardTransferPending: false }),
      setTransferFailures: (transferFailures, source) => set({
        transferFailures,
        transferFailureSource: transferFailures.length > 0 ? source : null,
      }),
      clearTransferFailures: () => set({ transferFailures: [], transferFailureSource: null }),
      setNotice: (notice) => set({ notice }),
      setDialog: (dialog) => set({ dialog, moveBatch: null }),
      reset: () => set({ ...IDENTITY_STATE }),
    }),
    {
      name: "filestor-explorer",
      partialize: (state) => ({
        viewMode: state.viewMode,
        sortField: state.sortField,
        sortOrder: state.sortOrder,
        previewOpen: state.previewOpen,
      }),
    }
  )
);
