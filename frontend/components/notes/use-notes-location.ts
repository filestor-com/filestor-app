"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import { relativeToRoot } from "@filestor/shared/paths";
import { isBillingLapsed, isWorkspaceAccessEnded, useNotesActions, useNotesGraph, useRoots } from "@/lib/hooks";
import type { StorageRoot } from "@/lib/api";
import { identityTicket } from "@/lib/identity-epoch";
import { hrefKey, navigationKey } from "@/lib/navigation-history";
import {
  NOTES_ROUTE,
  isNotesLocationView,
  noteTitleFromPath,
  notesHref,
  notesViewTitle,
  parseNotesLocation,
  resolveNotesLocation,
  type NotesLocationView,
} from "@/lib/notes/location";
import { rememberedNoteFor, useNotesStore } from "@/lib/notes/store";
import type { NoteKind, NoteTab } from "@/lib/notes/types";
import { resolveNoteKind } from "./use-note-kind";

/** `lapsed`: the workspace's billing lapsed (402); `denied`: the roots read
 *  says the caller may no longer see the workspace's files (401/403/404). */
export type NotesLocationStatus = "pending" | "error" | "lapsed" | "denied" | "empty" | "ready";

export interface NotesLocation {
  root: StorageRoot;
  view: NotesLocationView;
  folder: string;
  flat: boolean;
  /** The note in front (note tabs only), or null. */
  path: string | null;
}

export interface NotesLocationModel {
  /** `ready` once the URL's location is the one the store shows. */
  readonly status: NotesLocationStatus;
  /** The location shown, while `ready`. */
  readonly location: NotesLocation | null;
  /** The location's name for display in Notes: the note,
   *  the vault, or the vault view ("Graph · Team handbook"). */
  readonly title: string | null;
  /** Retry loading the volumes after `error`. */
  readonly retry: () => void;
}

/** The store's view as a URL view (retired rail views are the note tabs). */
function urlView(view: string): NotesLocationView {
  return isNotesLocationView(view) ? view : "notes";
}

/**
 * The Notes location ViewModel (docs/design/ui-refresh.md § 4.2): the URL
 * (`/notes?root=&path=&view=`) is the source of the vault, the vault view
 * and the note in front. On load, reload, in-app navigation and
 * Back/Forward it checks the URL against the visible roots and only then
 * shows it in the Notes store; a URL without a vault, with a vault that is
 * gone, with a note path the vault does not own, or in another spelling is
 * replaced first (`resolveNotesLocation`). A note the URL names that has no
 * tab yet gets one, its kind read from its content when its folder suggests
 * a board, drawing or calendar (`resolveNoteKind`).
 *
 * The tabs follow the URL: when the note in front loses its tab (closed,
 * renamed, moved, deleted, no longer accessible) the URL is replaced with
 * the vault's next note, or the vault alone; a note, vault or view brought
 * to the front through the store by anything else is pushed as a new
 * history entry, so the URL never lags behind what is shown. Mounted once,
 * by the Notes page.
 */
export function useNotesLocationSync(): NotesLocationModel {
  const router = useRouter();
  const searchParams = useSearchParams();
  const roots = useRoots();
  const notesActions = useNotesActions();
  const search = searchParams?.toString() ?? "";
  const requested = useMemo(() => parseNotesLocation(new URLSearchParams(search)), [search]);
  const resolution = useMemo(() => {
    const state = useNotesStore.getState();
    return resolveNotesLocation(
      requested,
      roots.data,
      { rootId: state.currentRootId, view: urlView(state.activeView) },
      (rootId) => rememberedNoteFor(useNotesStore.getState(), rootId),
    );
    // The landing and remembered note are read when the URL arrives, not
    // followed afterwards.
  }, [requested, roots.data]);
  const { openTabs, currentRootId, activeView, activeTabPath } = useNotesStore(useShallow((state) => ({
    openTabs: state.openTabs,
    currentRootId: state.currentRootId,
    activeView: state.activeView,
    activeTabPath: state.activeTabPath,
  })));
  const graph = useNotesGraph(resolution.kind === "ok" ? resolution.root.id : null);

  /** The navigation already asked for, so a re-render never repeats it. */
  const navigating = useRef<string | null>(null);
  const navigate = useCallback((href: string, mode: "push" | "replace") => {
    if (navigating.current === href) return;
    navigating.current = href;
    if (mode === "push") router.push(href, { scroll: false });
    else router.replace(href, { scroll: false });
  }, [router]);
  useLayoutEffect(() => {
    navigating.current = null;
    // A new arrival is applied afresh, even at a URL shown before (Back).
    appliedRef.current = null;
  }, [search]);

  /** The href whose location the store shows. It is applied once per
   *  arrival: afterwards the store may move on (a closed tab), and the URL
   *  follows it rather than the other way round. */
  const [applied, setApplied] = useState<string | null>(null);
  const appliedRef = useRef<string | null>(null);
  /** The note whose kind is being read for its new tab. */
  const opening = useRef<string | null>(null);

  // Before paint: a location whose roots are cached (and whose tab is open)
  // shows in the same frame as its URL.
  const titleIn = graph.data?.notes;
  useLayoutEffect(() => {
    if (resolution.kind === "replace") {
      navigate(resolution.href, "replace");
      return;
    }
    if (resolution.kind !== "ok") return;
    const { root, view, path, href } = resolution;
    if (appliedRef.current === href) return;
    const state = useNotesStore.getState();
    const show = () => {
      useNotesStore.getState().showLocation({ rootId: root.id, view, path });
      appliedRef.current = href;
      setApplied(href);
    };
    if (!path || state.openTabs.some((tab) => tab.rootId === root.id && tab.path === path)) {
      opening.current = null;
      show();
      return;
    }
    if (opening.current === href) return;
    opening.current = href;
    const ticket = identityTicket();
    const title = titleIn?.find((note) => note.path === path)?.title ?? noteTitleFromPath(path);
    void resolveNoteKind(notesActions.noteText, path, root.path).then((kind: NoteKind) => {
      // Another identity signed in, or the URL moved on, meanwhile.
      if (!ticket.current() || opening.current !== href) return;
      opening.current = null;
      useNotesStore.getState().ensureTab({ path, title, rootId: root.id, kind });
      show();
    });
  }, [resolution, navigate, notesActions, titleIn]);

  // A location that needs no kind read (a view, the vault, a note whose tab
  // is open) is shown by the layout effect above before this render paints,
  // so it counts as shown already: the page never unmounts for a frame
  // (which would lose focus) on the way.
  const showableNow = resolution.kind === "ok"
    && (!resolution.path || openTabs.some((tab) => tab.rootId === resolution.root.id && tab.path === resolution.path));
  const ready = resolution.kind === "ok" && (applied === resolution.href || showableNow);

  // The vault index names its notes: a tab opened before it arrived (an
  // uncached direct load) takes its indexed title then.
  const indexedRootId = resolution.kind === "ok" ? resolution.root.id : null;
  useEffect(() => {
    if (!indexedRootId || !titleIn) return;
    useNotesStore.getState().retitleTabs(indexedRootId, new Map(titleIn.map((note) => [note.path, note.title])));
  }, [indexedRootId, titleIn, openTabs]);

  // The tabs follow the URL, and the URL follows the tabs.
  useEffect(() => {
    if (!ready || resolution.kind !== "ok") return;
    const { root, view, path } = resolution;
    const state = useNotesStore.getState();
    if (view === "notes" && path && !state.openTabs.some((tab) => tab.rootId === root.id && tab.path === path)) {
      // The note in front lost its tab: the vault's next note, or the vault.
      navigate(notesHref(root.id, { path: rememberedNoteFor(state, root.id) }), "replace");
      return;
    }
    if (state.currentRootId && state.currentRootId !== root.id) {
      const nextView = urlView(state.activeView);
      navigate(notesHref(state.currentRootId, {
        view: nextView,
        path: nextView === "notes" ? rememberedNoteFor(state, state.currentRootId) : null,
      }), "push");
      return;
    }
    const storeView = urlView(state.activeView);
    if (storeView !== view) {
      navigate(notesHref(root.id, { view: storeView, path: storeView === "notes" ? state.activeTabPath : null }), "push");
      return;
    }
    if (view === "notes" && state.activeTabPath && state.activeTabPath !== path
      && state.openTabs.some((tab) => tab.rootId === root.id && tab.path === state.activeTabPath)) {
      navigate(notesHref(root.id, { path: state.activeTabPath }), "push");
    }
  }, [ready, resolution, navigate, openTabs, currentRootId, activeView, activeTabPath]);

  let status: NotesLocationStatus;
  if (isBillingLapsed(roots.error)) status = "lapsed";
  else if (isWorkspaceAccessEnded(roots.error)) status = "denied";
  else if (ready) status = "ready";
  else if (resolution.kind === "empty") status = "empty";
  else if (roots.isError && !roots.data) status = "error";
  else status = "pending";

  const relativeNote = resolution.kind === "ok" && resolution.path
    ? relativeToRoot(resolution.root.path, resolution.path) : null;
  const location = status === "ready" && resolution.kind === "ok"
    ? {
        root: resolution.root, view: resolution.view, path: resolution.path,
        folder: relativeNote ? relativeNote.substring(0, relativeNote.lastIndexOf("/")) : requested.folder ?? "",
        flat: !resolution.path && requested.folder !== undefined && requested.flat === true,
      }
    : null;
  const tabTitle = location?.path
    ? openTabs.find((tab) => tab.rootId === location.root.id && tab.path === location.path)?.title ?? noteTitleFromPath(location.path)
    : null;
  const title = !location
    ? null
    : location.view !== "notes"
      ? `${notesViewTitle(location.view)} · ${location.root.name}`
      : tabTitle ?? location.root.name;
  const { refetch } = roots;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  return { status, location, title, retry };
}

/**
 * Notes navigation commands (§ 4.2): every change of vault, vault view or
 * note in front goes through the router as a URL — from the tree, the tabs,
 * the views, links between notes, the search palette and the Explorer →
 * Notes handoff — so the browser's history, reload and a shared link all
 * reach the same place. A note opened with its kind already known gets its
 * tab first, so the URL shows it without reading its content again.
 */
export function useNotesLocationCommands() {
  const router = useRouter();
  const pathname = usePathname();
  const onNotes = pathname === NOTES_ROUTE;

  /** Bring a note to the front (`replace` instead of a new history entry). */
  const openNote = useCallback((tab: { path: string; rootId: string; title?: string; kind?: NoteKind }, { replace = false }: { replace?: boolean } = {}) => {
    const state = useNotesStore.getState();
    if (tab.kind) {
      const known: NoteTab = { path: tab.path, rootId: tab.rootId, title: tab.title ?? noteTitleFromPath(tab.path), kind: tab.kind };
      state.ensureTab(known);
    }
    const href = notesHref(tab.rootId, { path: tab.path });
    // Already the URL: no second history entry for the same note.
    if (onNotes && hrefKey(href) === navigationKey(window.location.pathname, window.location.search)) return;
    if (replace) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }, [onNotes, router]);

  /** Show a vault's directory, remembered note or a vault view. */
  const showVault = useCallback((rootId: string, view: NotesLocationView | "all" = "notes") => {
    const path = view === "notes" ? rememberedNoteFor(useNotesStore.getState(), rootId) : null;
    router.push(notesHref(rootId, view === "all" ? { folder: "" } : { view, path }), { scroll: false });
  }, [router]);

  return { openNote, showVault, onNotes };
}
