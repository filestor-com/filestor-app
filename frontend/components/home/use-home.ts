"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import { relativeToRoot, storageBasename } from "@filestor/shared/paths";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, canManageMembers, canManageRoots, canReadAuditLog } from "@/lib/permissions";
import {
  agentStateFor,
  useAgentStatuses,
  useCreateEntry,
  useFileActions,
  useListingReveal,
  useNotesActions,
  useRecentActivity,
  useRootVersioning,
  useWorkspaceIdentity,
  useRoots,
  type WorkspaceIdentity,
} from "@/lib/hooks";
import type { AuditEvent, StorageRoot } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { useExplorerStore } from "@/lib/store";
import { useNotesStore } from "@/lib/notes/store";
import type { NoteKind } from "@/lib/notes/types";
import { BOARD_FOLDER, noteKindForPath } from "@/lib/notes/kind";
import { emptyBoard } from "@/lib/notes/board";
import { ensureMarkdownExt, noteNameError, splitTargetPath } from "@/lib/notes/path";
import { ensureFolders } from "@/lib/notes/ensure-folders";
import { IdentityChangedError, identityTicket } from "@/lib/identity-epoch";
import { parentInRoot } from "@/lib/explorer-location";
import { findOwningRoot } from "@/lib/roots";
import { useExplorerNavigation } from "@/components/explorer/use-explorer-location";
import { useRecentItems, type RecentEntry } from "./use-recent-items";
import { resolveNoteKind } from "@/components/notes/use-note-kind";

/** A volume's agent, for agent-backed volumes only; `unknown` when the
 *  status read failed. */
export type AgentState = "online" | "offline" | "unknown";

/** A volume's bucket versioning, shown to managers only. */
export type VersioningSummary = "on" | "suspended" | "off" | "unsupported" | "unknown";

export interface HomeVolume {
  readonly root: StorageRoot;
  readonly restricted: boolean;
  /** null for R2/S3 volumes, and while the first status read is pending. */
  readonly agent: AgentState | null;
  /** null for non-managers (never requested) and while loading. */
  readonly versioning: VersioningSummary | null;
}

export type HomeCreateKind = "note" | "board";

const MD_EXT = /\.(md|markdown)$/i;

/** Rejects the remaining steps of a create whose identity has changed. */
const STALE_CREATE = new Error("The signed-in identity changed");

/**
 * Home's ViewModel (docs/design/ui-refresh.md § 5.1). Every query is keyed
 * by the signed-in user, workspace and role (Appendix A, Identity), and the
 * role-dependent ones are enabled from the role on every render, so a role
 * change adds or removes a section without a reload and nothing a role may
 * not read is requested (Appendix A, Data visibility):
 *
 * - volumes for everyone; agent status only when a visible volume is
 *   agent-backed, and shown only for those volumes;
 * - versioning only for managers (`canManageRoots`);
 * - recent activity only for owners and admins (`canReadAuditLog`).
 *
 * Commands that move to another page (opening a recent item, creating a note
 * or board, starting an upload) belong to the identity that started them: a
 * change of identity, or leaving Home, abandons one still in flight.
 */
export function useHome() {
  const router = useRouter();
  const { data: session } = useAppSession();
  const userName = session?.user?.name ?? null;
  // The role is the looked-up workspace role, or null until it resolves (or
  // if the lookup failed): manager sections and requests wait for it.
  const identity: WorkspaceIdentity = useWorkspaceIdentity();
  const { userId, organizationId, role } = identity;
  const identityKey = `${userId}\n${organizationId}\n${role}`;

  const canCreate = canEditFiles(role);
  const isManager = canManageRoots(role);
  const canInvite = canManageMembers(role);
  const canSeeActivity = canReadAuditLog(role);

  // --- data ---------------------------------------------------------------
  const rootsQuery = useRoots();
  const roots = rootsQuery.data;
  const rootsLoaded = rootsQuery.isSuccess;
  const recent = useRecentItems({ roots, rootsLoaded });

  const hasAgentVolume = !!roots?.some((root) => root.provider === "agent");
  const agents = useAgentStatuses(identity, hasAgentVolume);
  const versioning = useRootVersioning(identity, roots ?? [], isManager);
  const activity = useRecentActivity(identity, canSeeActivity);

  const volumes: HomeVolume[] = useMemo(() => (roots ?? []).map((root) => {
    // A failed refresh makes the last status stale: never shown as live.
    const agent: AgentState | null = root.provider === "agent" ? agentStateFor(agents, root.agentId) : null;
    let summary: VersioningSummary | null = null;
    if (isManager) {
      if (root.provider === "agent") summary = "unsupported";
      else {
        const probe = versioning[root.id];
        if (probe?.failed) summary = "unknown";
        else if (probe?.state) {
          const { supported, status } = probe.state;
          summary = !supported ? "unsupported" : status === "Enabled" ? "on" : status === "Suspended" ? "suspended" : "off";
        }
      }
    }
    return { root, restricted: root.readMode === "restricted", agent, versioning: summary };
  }), [roots, agents.data, agents.isError, versioning, isManager]);

  const activityRows: AuditEvent[] = canSeeActivity ? activity.data?.rows ?? [] : [];

  // --- navigation commands -----------------------------------------------
  const { open: openInExplorer } = useExplorerNavigation();
  const { setCurrentRootId, openTab, setActiveView } = useNotesStore(useShallow((state) => ({
    setCurrentRootId: state.setCurrentRootId,
    openTab: state.openTab,
    setActiveView: state.setActiveView,
  })));
  const revealInListing = useListingReveal();
  const createEntry = useCreateEntry();
  const files = useFileActions();
  const notesActions = useNotesActions();

  /** Bumped on every identity change and on unmount: a command started under
   *  an earlier value never navigates or reports. */
  const generation = useRef(0);
  const identityKeyRef = useRef(identityKey);
  identityKeyRef.current = identityKey;
  const pendingOpen = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    generation.current += 1;
    pendingOpen.current?.abort();
    pendingOpen.current = null;
    setOpening(null);
    setOpenError(null);
    setCreating(false);
    setCreateError(null);
    return () => {
      generation.current += 1;
      pendingOpen.current?.abort();
      pendingOpen.current = null;
    };
  }, [identityKey]);

  const openNote = useCallback((tab: { path: string; title: string; rootId: string; kind: NoteKind }) => {
    if (useNotesStore.getState().currentRootId !== tab.rootId) setCurrentRootId(tab.rootId);
    openTab(tab);
    setActiveView("notes");
    router.push("/notes");
  }, [openTab, router, setActiveView, setCurrentRootId]);

  /** Opens a folder in Explorer through its URL (§ 4.2). The arrival always
   *  sets the selection — none, or the file opened — so Explorer never keeps
   *  a selection from an earlier visit, even when the folder and volume are
   *  the ones it last showed. */
  const showFolder = useCallback((folder: string, rootId: string, arrival: { select?: string[]; dialog?: "upload" } = {}) => {
    openInExplorer(folder, rootId, { select: [], ...arrival });
  }, [openInExplorer]);

  /** Opens a checked recent item: a note in Notes, a folder in Explorer, a
   *  file selected in its Explorer folder (after paging that folder's listing
   *  to it, as the search palette does). */
  const openRecent = useCallback(async (entry: RecentEntry) => {
    if (entry.status !== "ready" || pendingOpen.current) return;
    const { item, root } = entry;
    setOpenError(null);
    if (item.kind === "note") {
      const title = storageBasename(item.path).replace(MD_EXT, "");
      // A note under Boards/, Drawings/ or Calendar/ is only a candidate for
      // that editor: confirm its frontmatter as Notes navigation does, so a
      // plain note there never opens in (and is saved by) a typed editor.
      if (noteKindForPath(item.path, root.path) === "note") {
        openNote({ path: item.path, title, rootId: root.id, kind: "note" });
        return;
      }
      const run = generation.current;
      const abort = new AbortController();
      pendingOpen.current = abort;
      setOpening(entry.key);
      try {
        const kind = await resolveNoteKind(notesActions.noteText, item.path, root.path);
        // Read for an earlier identity, or after leaving Home: open nothing.
        if (run !== generation.current || abort.signal.aborted) return;
        openNote({ path: item.path, title, rootId: root.id, kind });
      } finally {
        if (pendingOpen.current === abort) pendingOpen.current = null;
        if (run === generation.current) setOpening(null);
      }
      return;
    }
    if (item.kind === "folder") {
      showFolder(item.path, root.id);
      return;
    }
    const run = generation.current;
    const abort = new AbortController();
    pendingOpen.current = abort;
    setOpening(entry.key);
    try {
      const folder = parentInRoot(root, item.path) ?? root.path;
      const { sortField, sortOrder } = useExplorerStore.getState();
      const outcome = await revealInListing({ folder, rootId: root.id, path: item.path, sort: sortField, order: sortOrder, signal: abort.signal });
      if (run !== generation.current || outcome === "cancelled") return;
      if (outcome === "missing") {
        setOpenError(`“${entry.name}” is no longer in its folder.`);
        return;
      }
      if (outcome === "beyond-limit") {
        setOpenError(`“${entry.name}” is too far down its folder to show here. Open the folder and use Load more.`);
        return;
      }
      showFolder(folder, root.id, { select: [item.path] });
    } catch (error) {
      if (run === generation.current) setOpenError(error instanceof ApiError ? error.message : `Couldn't open “${entry.name}”.`);
    } finally {
      if (pendingOpen.current === abort) pendingOpen.current = null;
      if (run === generation.current) setOpening(null);
    }
  }, [openNote, showFolder, revealInListing, notesActions]);

  /** Creates a note (or a board under the vault's `Boards/`) in `rootId` and
   *  opens it in Notes. Resolves true when it opened. */
  const create = useCallback(async ({ rootId, name, kind }: { rootId: string; name: string; kind: HomeCreateKind }): Promise<boolean> => {
    if (!canCreate || creating) return false;
    const root = roots?.find((candidate) => candidate.id === rootId);
    if (!root) {
      setCreateError("That vault is no longer available.");
      return false;
    }
    const trimmed = name.trim();
    if (!trimmed) return false;
    const problem = kind === "note" && noteNameError(trimmed);
    if (problem) {
      setCreateError(problem);
      return false;
    }
    const run = generation.current;
    // Every step runs for the identity that started the create: after a
    // change of user or workspace (the shell's identity epoch,
    // `identityTicket()`) or of this page's resolved role, nothing more is
    // written (a nested note's file, a board's seed, the graph refresh), on
    // Home or not.
    const ticket = identityTicket();
    const startedFor = identityKeyRef.current;
    const stale = () => !ticket.current() || identityKeyRef.current !== startedFor;
    const step = <T,>(work: () => Promise<T>): Promise<T> => (stale() ? Promise.reject(STALE_CREATE) : work());
    setCreating(true);
    setCreateError(null);
    try {
      const make = (body: { parentPath: string; name: string; type: "file" | "directory" }) => step(() => createEntry.mutateAsync(body));
      let path: string;
      let fileName: string;
      if (kind === "note") {
        const { folders, name: base } = splitTargetPath(trimmed);
        if (!base) return false;
        const parent = await ensureFolders(make, root.path, folders, files.info);
        fileName = ensureMarkdownExt(base);
        path = (await make({ parentPath: parent, name: fileName, type: "file" })).path;
      } else {
        const parent = await ensureFolders(make, root.path, [BOARD_FOLDER], files.info);
        fileName = ensureMarkdownExt(trimmed);
        const created = (await make({ parentPath: parent, name: fileName, type: "file" })).path;
        try {
          await step(() => files.updateText(created, emptyBoard()));
        } catch (error) {
          // An unseeded board is an empty note that would block a retry with
          // the same name: remove it, for the identity that created it only.
          if (error !== STALE_CREATE && !(error instanceof IdentityChangedError) && !stale()) await files.deleteEntry({ path: created }).catch(() => undefined);
          throw error;
        }
        path = created;
      }
      // The note exists now, so its vault's notes graph is reconciled even if
      // Home is left meanwhile; a failed refresh only delays the tree.
      // refreshGraph seeds the shared graph cache only while its
      // `cacheWriteTicket()` is current (no identity or role change since
      // the read began); a graph seeded before a later change is evicted by
      // the shell's identity reset or role refresh (#518).
      // The note belongs to the volume the server stored it under — a more
      // specific volume nested in the chosen vault owns a path inside it
      // (`findOwningRoot` mirrors the backend) — so that volume's graph is
      // refreshed and its tab opened.
      const owner = findOwningRoot(roots ?? [], path) ?? root;
      const openedKind: NoteKind = kind === "board" && noteKindForPath(path, owner.path) !== "board" ? "note" : kind;
      await step(() => notesActions.refreshGraph(owner.id)).catch(() => undefined);
      if (run !== generation.current || stale()) return false;
      openNote({ path, title: fileName.replace(MD_EXT, ""), rootId: owner.id, kind: openedKind });
      return true;
    } catch (error) {
      if (run === generation.current && error !== STALE_CREATE && !(error instanceof IdentityChangedError)) setCreateError(error instanceof ApiError ? error.message : `Couldn't create the ${kind}.`);
      return false;
    } finally {
      if (run === generation.current) setCreating(false);
    }
  }, [canCreate, creating, roots, createEntry, files, notesActions, openNote]);

  /** Opens Explorer's upload dialog at `relativePath` in `rootId`. */
  const startUpload = useCallback((rootId: string, relativePath: string) => {
    if (!canCreate) return;
    const root = roots?.find((candidate) => candidate.id === rootId);
    if (!root) return;
    const target = relativePath ? `${root.path.replace(/\/$/, "")}/${relativePath}` : root.path;
    showFolder(target, root.id, { dialog: "upload" });
  }, [canCreate, roots, showFolder]);

  /** Opens a volume's top folder in Explorer. */
  const openVolume = useCallback((root: StorageRoot) => {
    showFolder(root.path, root.id);
  }, [showFolder]);

  return {
    /** Changes with the signed-in user, workspace or role; the View closes
     *  its dialogs then, so none outlives the identity it was opened for. */
    identityKey,
    userName,
    canCreate,
    isManager,
    canInvite,
    canSeeActivity,
    roots: roots ?? [],
    volumesStatus: rootsQuery.isPending ? "loading" as const : rootsQuery.isError ? "error" as const : "ready" as const,
    retryVolumes: () => void rootsQuery.refetch(),
    volumes,
    openVolume,
    recent: recent.entries,
    recheckRecent: recent.recheck,
    openRecent,
    opening,
    openError,
    dismissOpenError: () => setOpenError(null),
    create,
    creating,
    createError,
    dismissCreateError: () => setCreateError(null),
    startUpload,
    activity: activityRows,
    activityStatus: !canSeeActivity ? "hidden" as const : activity.isPending ? "loading" as const : activity.isError ? "error" as const : "ready" as const,
    retryActivity: () => void activity.refetch(),
  };
}
