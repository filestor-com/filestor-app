"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import { relativeToRoot, storageBasename } from "@filestor/shared/paths";
import { APP_ADMIN_PATH, canOpenAppAdmin } from "@/lib/app-admin";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, effectiveWorkspaceRole } from "@/lib/permissions";
import {
  useCreateEntry,
  useFileActions,
  useListingReveal,
  useNotesActions,
  useRoots,
  useSearchPaletteResults,
  type SearchIdentity,
  type SearchScope,
} from "@/lib/hooks";
import type { StorageRoot } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { findOwningRoot } from "@/lib/roots";
import { shapeSearchResults, type SearchHit } from "@/lib/search-results";
import { useExplorerStore } from "@/lib/store";
import { useNotesStore } from "@/lib/notes/store";
import { useNotesLocationCommands } from "@/components/notes/use-notes-location";
import type { NoteKind } from "@/lib/notes/types";
import { ensureMarkdownExt, noteDestination, splitTargetPath } from "@/lib/notes/path";
import { ensureFolders } from "@/lib/notes/ensure-folders";
import { useSettingsSections } from "@/components/settings/use-settings-sections";
import { useExplorerNavigation } from "@/components/explorer/use-explorer-location";
import { cacheWriteTicket, identityTicket } from "@/lib/identity-epoch";
import { useBoardSearch, type BoardMatch } from "./use-board-search";

/** Wait this long after the last keystroke before searching. */
export const SEARCH_DEBOUNCE_MS = 150;

/** The page that mounts the palette. */
export type SearchPaletteOrigin = "explorer" | "notes" | "settings";

/**
 * The page supplies the targets for creation and upload. Search is
 * workspace-wide unless the opener explicitly requests the page scope.
 */
export type PaletteContext =
  | { kind: "folder"; root: StorageRoot; folderPath: string }
  | { kind: "vault"; root: StorageRoot }
  /** The page shows a folder or vault, but no volume the caller can see
   *  owns it any more (deleted, or access revoked). It is never widened to
   *  an unscoped search on its own (docs/design/ui-refresh.md § 5.5). */
  | { kind: "unavailable"; what: "folder" | "vault"; label: string }
  | { kind: "none" };

export type PaletteOption =
  | { key: string; type: "hit"; hit: SearchHit }
  | BoardMatch
  | { key: "action:new-note"; type: "new-note"; label: string; detail: string }
  | { key: "action:upload"; type: "upload"; label: string; detail: string }
  | { key: string; type: "vault"; root: StorageRoot; label: string; detail: string }
  | { key: "app-admin"; type: "app-admin"; href: string; label: string; detail: string }
  | { key: `settings:${string}`; type: "settings"; href: string; label: string; detail: string };

export interface PaletteGroup {
  id: "notes" | "files" | "boards" | "issues" | "actions" | "vaults";
  label: string;
  options: PaletteOption[];
}

export type PaletteStatus =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "error"; message: string }
  | { kind: "ready"; count: number }
  /** The page's folder or vault no longer exists; nothing is searched until
   *  the user chooses Search everywhere. */
  | { kind: "unavailable"; message: string };

const NO_SCOPE: SearchScope = { rootId: null, path: null };
const NO_CONTEXT: PaletteContext = { kind: "none" };
const MD_EXT = /\.(md|markdown)$/i;

function folderLabel(root: StorageRoot, path: string): string {
  const relative = relativeToRoot(root.path, path);
  return relative ? `${root.name} / ${relative}` : root.name;
}

/**
 * The page's folder or vault. `waiting` is true while the page has one (a
 * persisted Explorer path or Notes vault) but the volumes needed to resolve
 * it have not loaded. Page-scoped searches and creation actions wait until
 * that target resolves. A workspace query can run independently.
 */
function usePaletteContext(origin: SearchPaletteOrigin, roots: StorageRoot[], rootsLoaded: boolean): { context: PaletteContext; waiting: boolean } {
  // Explorer's folder is the one its URL names, once checked (§ 4.2): while
  // the URL is still being checked or replaced, the palette waits.
  const { explorerPath, explorerRootId, explorerPending } = useExplorerStore(useShallow((state) => ({
    explorerPath: state.currentPath,
    explorerRootId: state.currentRootId,
    explorerPending: state.locationPending,
  })));
  const vaultId = useNotesStore((state) => state.currentRootId);
  const explorerWaiting = origin === "explorer" && explorerPending;
  const hasPageContext = (origin === "explorer" && !!explorerPath) || (origin === "notes" && !!vaultId);
  const context = useMemo<PaletteContext>(() => {
    if (origin === "explorer" && explorerPath) {
      // The folder's own root, else the longest-prefix owner, as every
      // Explorer dialog resolves it.
      const shown = explorerRootId ? roots.find((candidate) => candidate.id === explorerRootId) : undefined;
      const root = shown && relativeToRoot(shown.path, explorerPath) !== null ? shown : findOwningRoot(roots, explorerPath);
      if (root) return { kind: "folder", root, folderPath: explorerPath };
      if (rootsLoaded) return { kind: "unavailable", what: "folder", label: `${storageBasename(explorerPath) || explorerPath} (unavailable)` };
    }
    if (origin === "notes" && vaultId) {
      const root = roots.find((candidate) => candidate.id === vaultId);
      if (root) return { kind: "vault", root };
      if (rootsLoaded) return { kind: "unavailable", what: "vault", label: "Vault (unavailable)" };
    }
    return { kind: "none" };
  }, [origin, explorerPath, explorerRootId, vaultId, roots, rootsLoaded]);
  return { context: explorerWaiting ? { kind: "none" } : context, waiting: explorerWaiting || (hasPageContext && !rootsLoaded) };
}

/** Whether every word of `term` starts a word of an action label,
 *  so "aud", "log" and "settings" find Audit log, and "p" finds nothing. */
function matchesAction(term: string, label: string): boolean {
  const words = label.toLowerCase().split(/\s+/);
  const typed = term.toLowerCase().split(/\s+/).filter(Boolean);
  return typed.length > 0 && typed.every((part) => words.some((word) => word.startsWith(part)));
}

function searchErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === "SEARCH_UNAVAILABLE") return "Search is temporarily unavailable.";
  return "Search failed.";
}

/**
 * The search palette's ViewModel: the query (debounced, keyed by identity,
 * scope and term, aborted when superseded or closed), pending/error/retry
 * state, result grouping, the active option, and every activation workflow
 * (open a note or file, start an upload, create a note). The View renders
 * this and maps keys and pointer input onto its commands.
 */
export function useSearchPalette({ origin, onClose, initialTerm = "", scopeToPage = false }: {
  origin: SearchPaletteOrigin;
  onClose: () => void;
  initialTerm?: string;
  scopeToPage?: boolean;
}) {
  const router = useRouter();
  const appSession = useAppSession();
  const { data: session } = appSession;
  // The looked-up workspace role, or null until it resolves: an unresolved
  // base `admin` gets no creation actions
  // (docs/design/role-resolved-least-privilege.md).
  const role = effectiveWorkspaceRole(appSession);
  const identity: SearchIdentity = useMemo(() => ({
    userId: session?.user?.id ?? null,
    organizationId: session?.session?.activeOrganizationId ?? null,
    role,
  }), [session?.user?.id, session?.session?.activeOrganizationId, role]);
  const rootsQuery = useRoots();
  const rootData = rootsQuery.data as StorageRoot[] | undefined;
  const roots = useMemo(() => rootData ?? [], [rootData]);
  const rootsLoaded = rootData !== undefined;
  const { context: pageContext, waiting } = usePaletteContext(origin, roots, rootsLoaded);
  const canEdit = canEditFiles(identity.role) && !waiting;
  // The same permission-filtered list as the Settings navigation (§ 5.5).
  const showAppAdmin = canOpenAppAdmin(appSession);
  const { sections: settingsSections } = useSettingsSections();
  const createEntry = useCreateEntry();
  const files = useFileActions();
  const revealInListing = useListingReveal();
  const notesActions = useNotesActions();
  // Explorer's folders open through their URL; the selection or the upload
  // dialog applies once the folder is shown (§ 4.2).
  const { open: openExplorerFolder } = useExplorerNavigation();
  // Notes open through their URL too, which reads a note's kind from its
  // content when its folder suggests a board, drawing or calendar.
  const { openNote: openNoteLocation } = useNotesLocationCommands();

  const [term, setTermState] = useState(initialTerm);
  const [debouncedTerm, setDebouncedTerm] = useState("");
  const [scopeCleared, setScopeCleared] = useState(!scopeToPage);
  // Choosing Search everywhere on an unavailable folder or vault is the
  // user's explicit widening; the palette then works as if opened from
  // nowhere in particular.
  const context: PaletteContext = pageContext.kind === "unavailable" && scopeCleared ? NO_CONTEXT : pageContext;
  const unavailable = context.kind === "unavailable";
  const [activeKey, setActiveKey] = useState<string | null>(null);
  /** The name of a note waiting for its vault (opened with no context). */
  const [pendingNoteName, setPendingNoteName] = useState<string | null>(null);
  /** Creating a note or verifying a selected search result. */
  const [busy, setBusy] = useState<"creating" | "opening" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const busyRef = useRef(false);
  /** Bumped on unmount: a workflow that finishes afterwards never navigates. */
  const generation = useRef(0);
  /** Cancels both metadata checks and paged folder reads. */
  const revealAbort = useRef<AbortController | null>(null);
  /** The term an early Enter was pressed for, before its results arrived. */
  const queuedEnter = useRef<string | null>(null);

  useEffect(() => () => {
    generation.current += 1;
    revealAbort.current?.abort();
  }, []);

  // A different user or workspace while open: close, so nothing typed or
  // found under one identity carries over to the next. A role change only
  // re-keys the query and recomputes the actions.
  const identityKey = `${identity.userId}\u0000${identity.organizationId}`;
  const openedIdentity = useRef(identityKey);
  useEffect(() => {
    if (identityKey !== openedIdentity.current) onClose();
  }, [identityKey, onClose]);

  const trimmed = term.trim();
  useEffect(() => {
    if (!trimmed) {
      setDebouncedTerm("");
      return;
    }
    const timer = setTimeout(() => setDebouncedTerm(trimmed), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed]);

  const contextScope: SearchScope = context.kind === "folder"
    ? { rootId: context.root.id, path: context.folderPath }
    : context.kind === "vault"
      ? { rootId: context.root.id, path: null }
      : NO_SCOPE;
  const scope = scopeCleared ? NO_SCOPE : contextScope;
  const scopeLabel = scopeCleared || context.kind === "none"
    ? null
    : context.kind === "unavailable" ? context.label
      : context.kind === "folder" ? folderLabel(context.root, context.folderPath) : context.root.name;

  const blocked = (waiting && !scopeCleared) || unavailable;
  // History navigation can change the scoped folder or vault without
  // closing Search. Invalidate the old activation in the same commit.
  useLayoutEffect(() => {
    revealAbort.current?.abort();
    setActionError(null);
  }, [scope.rootId, scope.path, blocked]);
  const query = useSearchPaletteResults({ term: debouncedTerm, scope, identity, enabled: identity.userId !== null && !blocked });

  const resultData = trimmed && !blocked && !query.isError ? query.data : undefined;
  const hits = useMemo(() => shapeSearchResults(resultData ?? [], roots), [resultData, roots]);
  // Drop board rows immediately on a keystroke. A scoped file search
  // never reads unrelated boards, even when the directory is cached.
  const boardSearch = useBoardSearch(identity, !blocked && !scope.rootId && trimmed === debouncedTerm ? trimmed : "");
  const boardHits = boardSearch.data;
  const fileCount = hits.notes.length + hits.files.length;
  const count = fileCount + (boardHits?.boards.length ?? 0)
    + (boardHits?.issues.filter((item) => item.type === "issue").length ?? 0);

  let status: PaletteStatus;
  if (unavailable) {
    status = {
      kind: "unavailable",
      message: context.what === "folder" ? "This folder is no longer available." : "This vault is no longer available.",
    };
  }
  else if (!trimmed) status = { kind: "idle" };
  else if (waiting && !scopeCleared) {
    // The page's folder or vault can't be resolved: say so rather than
    // searching everywhere.
    status = rootsQuery.isError && !rootsQuery.isFetching
      ? { kind: "error", message: "Couldn't load your volumes." }
      : { kind: "pending" };
  }
  else if (debouncedTerm !== trimmed) status = { kind: "pending" };
  else if (query.isError) status = query.isFetching || boardSearch.pending ? { kind: "pending" } : { kind: "error", message: searchErrorMessage(query.error) };
  else if (query.isPending || query.isPlaceholderData) status = { kind: "pending" };
  else if (!fileCount && boardSearch.pending) status = { kind: "pending" };
  else if (!count && boardSearch.incomplete) status = { kind: "error", message: "Board search is unavailable." };
  else status = { kind: "ready", count };

  // The chooser needs a vault to offer; if the last one goes away, it ends.
  const choosingVault = pendingNoteName !== null && roots.length > 0;
  const groups = useMemo<PaletteGroup[]>(() => {
    if (choosingVault) {
      return [{
        id: "vaults",
        label: `Choose a vault for “${pendingNoteName}”`,
        options: roots.map((root) => ({ key: `vault:${root.id}`, type: "vault", root, label: root.name, detail: "New note at the top of this vault" })),
      }];
    }
    const list: PaletteGroup[] = [];
    const toOptions = (items: SearchHit[]): PaletteOption[] => items.map((hit) => ({ key: hit.key, type: "hit", hit }));
    if (hits.notes.length > 0) list.push({ id: "notes", label: "Notes", options: toOptions(hits.notes) });
    if (hits.files.length > 0) list.push({ id: "files", label: "Files", options: toOptions(hits.files) });
    if (boardHits?.boards.length) list.push({ id: "boards", label: "Boards", options: boardHits.boards });
    if (boardHits?.issues.length) list.push({ id: "issues", label: "Issues", options: boardHits.issues });
    const actions: PaletteOption[] = [];
    // Nothing while the page's folder or vault is still resolving, and no New
    // note without a vault to put it in.
    if (canEdit && trimmed && noteDestination(trimmed) && !blocked && (context.kind !== "none" || roots.length > 0)) {
      actions.push({
        key: "action:new-note",
        type: "new-note",
        label: `New note named “${trimmed.includes("/") ? noteDestination(trimmed) : trimmed}”`,
        detail: context.kind === "folder"
          ? `In ${folderLabel(context.root, context.folderPath)}`
          : context.kind === "vault" ? `In ${context.root.name}` : "Choose a vault",
      });
    }
    if (canEdit && (context.kind === "folder" || context.kind === "vault")) {
      const target = context.kind === "folder" ? context.folderPath : context.root.path;
      const name = relativeToRoot(context.root.path, target) ? storageBasename(target) : context.root.name;
      actions.push({
        key: "action:upload",
        type: "upload",
        label: `Upload files to “${name}”`,
        detail: context.kind === "folder" ? folderLabel(context.root, target) : context.root.name,
      });
    }
    // Settings sections the user may use, when what they typed names one.
    // These don't depend on the folder, so they stay while it's unavailable.
    for (const section of settingsSections) {
      if (!matchesAction(trimmed, `${section.label} settings`)) continue;
      actions.push({
        key: `settings:${section.id}` as const,
        type: "settings",
        href: section.href,
        label: `${section.label} settings`,
        detail: "Go to this Settings section",
      });
    }
    if (showAppAdmin && matchesAction(trimmed, "App Admin")) {
      actions.push({ key: "app-admin", type: "app-admin", href: APP_ADMIN_PATH, label: "App Admin", detail: "Manage platform operations" });
    }
    if (actions.length > 0) list.push({ id: "actions", label: "Actions", options: actions });
    return list;
  }, [choosingVault, pendingNoteName, roots, hits, boardHits, canEdit, trimmed, blocked, context, settingsSections, showAppAdmin]);

  const options = useMemo(() => groups.flatMap((group) => group.options), [groups]);
  // The active option follows its key, so results arriving under it never
  // move the highlight onto something else. With no choice yet it is the
  // first option, except while results are still loading: then nothing is
  // highlighted, so Enter cannot open a result for an earlier term.
  let activeIndex = activeKey === null ? -1 : options.findIndex((option) => option.key === activeKey);
  const resultsLoading = status.kind === "pending" && !choosingVault;
  if (activeIndex < 0 && activeKey === null && !resultsLoading && options.length > 0) activeIndex = 0;
  const active = activeIndex >= 0 ? options[activeIndex] : null;

  const openNote = useCallback((tab: { path: string; title: string; rootId: string; kind?: NoteKind }) => {
    openNoteLocation(tab);
  }, [openNoteLocation]);

  const showInExplorer = useCallback((folder: string, rootId: string, arrival: { select?: string[]; dialog?: "upload" }) => {
    openExplorerFolder(folder, rootId, arrival);
  }, [openExplorerFolder]);

  const createNote = useCallback(async (rawName: string, root: StorageRoot, directory: string) => {
    const { folders, name } = splitTargetPath(rawName);
    if (!noteDestination(rawName) || busyRef.current) return;
    busyRef.current = true;
    const run = generation.current;
    const ticket = identityTicket();
    setBusy("creating");
    setActionError(null);
    try {
      const create = (body: { parentPath: string; name: string; type: "file" | "directory" }) => createEntry.mutateAsync(body);
      const parent = await ensureFolders(create, directory, folders, files.info);
      if (!ticket.current()) return;
      const fileName = ensureMarkdownExt(name);
      const entry = await create({ parentPath: parent, name: fileName, type: "file" });
      if (!ticket.current()) return;
      // The note exists now, so the vault's notes graph (its sidebar tree) is
      // reconciled even if the palette closed meanwhile; only navigation is
      // tied to this opening. A failed refresh only delays the tree, so it
      // doesn't fail the create.
      const graphRefreshed = notesActions.refreshGraph(root.id).catch(() => undefined);
      if (run !== generation.current) return;
      await graphRefreshed;
      if (run !== generation.current || !ticket.current()) return;
      openNote({ path: entry.path, title: fileName.replace(MD_EXT, ""), rootId: root.id, kind: "note" });
      onClose();
    } catch (error) {
      if (ticket.current() && run === generation.current) setActionError(error instanceof ApiError ? error.message : "Couldn't create the note.");
    } finally {
      busyRef.current = false;
      if (ticket.current() && run === generation.current) setBusy(null);
    }
  }, [createEntry, files, notesActions, openNote, onClose]);

  /** A result may have disappeared while the palette was open. Notes
   *  needs a current file, Explorer needs a current listing up to its row. */
  const openHit = useCallback(async (hit: SearchHit) => {
    if (busyRef.current) return;
    busyRef.current = true;
    const run = generation.current;
    const ticket = cacheWriteTicket();
    setBusy("opening");
    setActionError(null);
    const abort = new AbortController();
    revealAbort.current = abort;
    const current = () => run === generation.current && ticket.current() && !abort.signal.aborted;
    try {
      if (hit.kind === "note") {
        const entry = await files.info(hit.path, { signal: abort.signal });
        if (!current()) return;
        if (entry.path !== hit.path || entry.type !== "file") {
          setActionError("This note is no longer at that path. Search again.");
          return;
        }
        // Only Notes can determine the document kind from the content.
        openNote({ path: hit.path, title: hit.title, rootId: hit.rootId });
        onClose();
        return;
      }
      const { sortField, sortOrder } = useExplorerStore.getState();
      const outcome = await revealInListing({ folder: hit.parentPath, rootId: hit.rootId, path: hit.path, sort: sortField, order: sortOrder, signal: abort.signal });
      if (!current() || outcome === "cancelled") return;
      if (outcome === "missing") {
        setActionError(`“${hit.title}” is no longer in its folder.`);
        return;
      }
      if (outcome === "beyond-limit") {
        setActionError(`“${hit.title}” is too far down its folder to show here. Open the folder and use Load more.`);
        return;
      }
      showInExplorer(hit.parentPath, hit.rootId, { select: [hit.path] });
      onClose();
    } catch (error) {
      if (!current()) return;
      if (hit.kind === "note") {
        setActionError(error instanceof ApiError && (error.status === 403 || error.status === 404)
          ? "This note is no longer available to you here. Search again."
          : "Couldn't check this note. Try again.");
      } else {
        setActionError(error instanceof ApiError ? error.message : `Couldn't open “${hit.title}”.`);
      }
    } finally {
      if (revealAbort.current === abort) revealAbort.current = null;
      busyRef.current = false;
      if (run === generation.current) setBusy(null);
    }
  }, [files, openNote, revealInListing, showInExplorer, onClose]);

  const activate = useCallback((option: PaletteOption | null | undefined) => {
    if (!option || busyRef.current) return;
    switch (option.type) {
      case "hit":
        void openHit(option.hit);
        return;
      case "upload": {
        if (context.kind !== "folder" && context.kind !== "vault") return;
        showInExplorer(context.kind === "folder" ? context.folderPath : context.root.path, context.root.id, { dialog: "upload" });
        onClose();
        return;
      }
      case "new-note": {
        if (!trimmed) return;
        if (context.kind === "folder") void createNote(trimmed, context.root, context.folderPath);
        else if (context.kind === "vault") void createNote(trimmed, context.root, context.root.path);
        else if (context.kind === "none") {
          setPendingNoteName(trimmed);
          setActiveKey(null);
        }
        return;
      }
      case "vault": {
        if (pendingNoteName) void createNote(pendingNoteName, option.root, option.root.path);
        return;
      }
      case "board":
      case "issue":
      case "more-issues":
      case "app-admin":
      case "settings": {
        router.push(option.href);
        onClose();
        return;
      }
    }
  }, [openHit, showInExplorer, router, onClose, context, trimmed, createNote, pendingNoteName]);

  // An Enter pressed before the current term's results arrived opens the
  // first result once they do. It never runs a creation action, and it is
  // dropped if the term changes first.
  useEffect(() => {
    const queued = queuedEnter.current;
    if (queued === null) return;
    if (queued !== trimmed) {
      queuedEnter.current = null;
      return;
    }
    if (status.kind === "pending") return;
    queuedEnter.current = null;
    const first = options[0];
    if (first?.type === "hit" || first?.type === "board" || first?.type === "issue") activate(first);
  }, [status.kind, trimmed, options, activate]);

  const setTerm = useCallback((value: string) => {
    revealAbort.current?.abort();
    setTermState(value);
    setActiveKey(null);
    setPendingNoteName(null);
    setActionError(null);
  }, []);

  const clearScope = useCallback(() => {
    revealAbort.current?.abort();
    setActionError(null);
    setScopeCleared(true);
    setActiveKey(null);
  }, []);

  const moveActive = useCallback((delta: number) => {
    if (options.length === 0) return;
    const next = activeIndex < 0
      ? (delta > 0 ? 0 : options.length - 1)
      : (activeIndex + delta + options.length) % options.length;
    setActiveKey(options[next].key);
  }, [options, activeIndex]);

  const activateActive = useCallback(() => {
    // While results load, Enter waits for them whatever is highlighted: it
    // can then only open the current term's first result, never an earlier
    // term's dimmed one and never a creation action (§ 5.5 amendment).
    if (resultsLoading) {
      if (trimmed) queuedEnter.current = trimmed;
      return;
    }
    if (active) activate(active);
  }, [active, activate, resultsLoading, trimmed]);

  const activateOption = useCallback((key: string) => {
    const option = options.find((candidate) => candidate.key === key);
    // A dimmed result belongs to an earlier term; it can't be opened.
    if (resultsLoading && option?.type === "hit") return;
    activate(option);
  }, [activate, options, resultsLoading]);

  const retry = useCallback(() => {
    // While the page's folder or vault is unresolved or gone, Retry looks for
    // its volume again rather than searching.
    if (blocked) void rootsQuery.refetch();
    else {
      if (query.isError) void query.refetch();
      if (boardSearch.incomplete) void boardSearch.retry();
    }
  }, [blocked, rootsQuery, query, boardSearch]);

  return {
    term,
    setTerm,
    scopeLabel,
    clearScope,
    groups,
    options,
    activeIndex,
    setActiveKey,
    moveActive,
    activateActive,
    activateOption,
    status,
    boardNotice: choosingVault ? null
      : boardSearch.tooLong ? "Shorten your search to include boards and issues."
      : boardSearch.pending && status.kind === "ready" ? "Searching boards…"
      : boardSearch.incomplete && (count || query.isError) ? "Some Board results are unavailable." : null,
    retryBoards: boardSearch.incomplete && !choosingVault,
    /** Previous results stay visible, dimmed, while the next ones load. */
    stale: resultsLoading && options.some((option) => option.type === "hit"),
    retry,
    /** Any workflow in flight (activation is refused meanwhile). */
    busy: busy !== null,
    creating: busy === "creating",
    opening: busy === "opening",
    actionError,
    choosingVault,
  };
}
