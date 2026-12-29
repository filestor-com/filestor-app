"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, effectiveWorkspaceRole } from "@/lib/permissions";
import { useNotesWorkspaceData } from "./use-notes-workspace-data";
import { useNotesNavigation } from "./use-notes-navigation";
import { useNotesStore } from "@/lib/notes/store";
import type { NoteTab } from "@/lib/notes/types";
import { useNoteKind } from "./use-note-kind";
import { NoteTabs } from "./note-tabs";
import { useNoteEntryActions } from "./use-note-entry-actions";
import { NoteView } from "./note-view";
import { NotesSidePanel } from "./notes-side-panel";
import { GraphView } from "./graph-view";
import { CalendarView } from "./calendar-view";
import { JournalView } from "./journal-view";
import { VaultViewHeader } from "./vault-view-header";
import { BoardView } from "./board-view";
import { useNoteCreation } from "./use-note-creation";
import { DrawingView } from "./drawing-view";
import { EventCalendarView } from "./event-calendar-view";
import { useNoteAttachHandoff } from "./use-note-attach-handoff";
import { DecisionDialog } from "@/components/ui/decision-dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { Button } from "@/components/ui/button";
import { useNotesLocationCommands, useNotesLocationSync, type NotesLocationStatus } from "./use-notes-location";
import { useOpenNoteAccess } from "./use-open-note-access";
import { usePublishedNotes } from "./use-published-notes";
import { useNoteOutline } from "./use-note-outline";
import { NotesFolder } from "./notes-folder";
import { VaultTabs } from "./vault-tabs";
import type { HeadingJump } from "@/lib/notes/outline";

const BACKLINKS_MIN_WIDTH = 220;
const BACKLINKS_MAX_WIDTH = 560;

/**
 * The Notes page (docs/design/ui-refresh.md § 4.2, § 5.3): the note tabs
 * and the vault views of the location its URL names. The vaults and their
 * note trees are in the sidebar. Vault views are tabs here. This page shows
 * what they open, and keeps the editor's own commands (rename and delete
 * from the editor, creating a missing link's note, daily notes) and the
 * Explorer → Notes attach handoff.
 */
export function NotesWorkspace() {
  // The URL is the source of the vault, the view and the note in front (§ 4.2).
  const location = useNotesLocationSync();
  const { openNote } = useNotesLocationCommands();
  // Open notes re-check their access on focus (Appendix A, Identity).
  const access = useOpenNoteAccess();
  const appSession = useAppSession();
  const { data: session } = appSession;
  const role = effectiveWorkspaceRole(appSession);
  const canEdit = canEditFiles(role);

  const {
    currentRootId,
    activeView,
    viewMode,
    setViewMode,
    backlinksWidth,
    setBacklinksWidth,
    backlinksOpen,
    setBacklinksOpen,
    sidePanelView,
    setSidePanelView,
    scratchPad,
    setScratchPad,
    journalFolder,
    setJournalFolder,
    setTagFilter,
    activeTabPath,
    dirtyPaths,
    closeTab,
  } = useNotesStore();
  // The tabs follow the URL: choosing one navigates to it; closing one moves
  // the URL to its neighbour (`useNotesLocationSync`).
  const selectTab = useCallback((path: string) => {
    if (currentRootId) openNote({ path, rootId: currentRootId });
  }, [currentRootId, openNote]);
  const { isLost } = access;
  const editableTab = useCallback((tab: { rootId: string; path: string }) => canEdit && !isLost(tab), [canEdit, isLost]);

  const {
    roots, rootsLoading, rootsFetched, currentRoot,
    response, graph, graphLoading, graphFailed, retryGraph, notes, vaultTabs, activeTab,
    refreshGraphNow, scheduleGraphRefresh, titleForPath,
  } = useNotesWorkspaceData();
  const scratchStorageKey = useMemo(() => {
    const userId = session?.user?.id;
    const orgId = session?.session?.activeOrganizationId ?? currentRoot?.organizationId;
    if (!userId || !orgId || !currentRootId) return null;
    return `filestor-notes-scratch:${orgId}:${userId}:${currentRootId}`;
  }, [currentRoot?.organizationId, currentRootId, session?.session?.activeOrganizationId, session?.user?.id]);
  const [loadedScratchStorageKey, setLoadedScratchStorageKey] = useState<string | null>(null);
  const {
    pendingAttach, consumeAttach, retainAttachForLoadRetry, retainAttachForInsertRetry,
    error: handoffError, dismissError: dismissHandoffError,
  } = useNoteAttachHandoff(roots, rootsLoading, rootsFetched);

  useEffect(() => {
    setLoadedScratchStorageKey(null);
    if (!scratchStorageKey) {
      setScratchPad("");
      return;
    }
    let stored = "";
    try {
      stored = window.localStorage.getItem(scratchStorageKey) ?? "";
    } catch {
      stored = "";
    }
    setScratchPad(stored);
    setLoadedScratchStorageKey(scratchStorageKey);
  }, [scratchStorageKey, setScratchPad]);

  useEffect(() => {
    if (!scratchStorageKey || loadedScratchStorageKey !== scratchStorageKey) return;
    try {
      window.localStorage.setItem(scratchStorageKey, scratchPad);
    } catch {
      /* localStorage can be unavailable in private browsing or locked-down contexts */
    }
  }, [loadedScratchStorageKey, scratchPad, scratchStorageKey]);

  const resolveKind = useNoteKind(currentRoot?.path ?? null);
  // The properties row's Published, from the one live-pages query (§ 5.3).
  const isPublished = usePublishedNotes();
  const roleResolved = role !== null;

  // Creating a missing link's note and the daily notes; the sidebar's NOTES
  // section has its own New… commands.
  // The side panel's Outline: the headings of the plain note in front.
  const outlinePath = activeView === "notes" && activeTab && (!activeTab.kind || activeTab.kind === "note")
    ? activeTab.path
    : null;
  const outline = useNoteOutline(outlinePath);
  // A heading chosen in the Outline, for the note's view to bring into view.
  const [headingJump, setHeadingJump] = useState<HeadingJump | null>(null);
  // Numbered for the page's life, never from the last request (which is
  // dropped once carried out), so a note still mounted never takes a new
  // choice for one it already handled.
  const headingJumpSeq = useRef(0);
  const jumpToHeading = useCallback((index: number) => {
    const heading = outline?.[index];
    if (!outlinePath || !heading) return;
    const occurrence = outline.slice(0, index).filter((other) => other.text === heading.text).length;
    headingJumpSeq.current += 1;
    setHeadingJump({ path: outlinePath, text: heading.text, occurrence, seq: headingJumpSeq.current });
  }, [outline, outlinePath]);
  // Handed back by the note once carried out, so it never runs twice (a
  // remount, coming back to the note); a request for a note no longer in
  // front is dropped too.
  const headingJumpHandled = useCallback((seq: number) => {
    setHeadingJump((current) => (current?.seq === seq ? null : current));
  }, []);
  useEffect(() => {
    if (headingJump && headingJump.path !== outlinePath) setHeadingJump(null);
  }, [headingJump, outlinePath]);
  // The folder listing starts full width. Its toggle leaves the editor's
  // saved panel preference alone.
  const [folderPanelOpen, setFolderPanelOpen] = useState(false);
  const panelOpen = activeTab ? backlinksOpen : folderPanelOpen;
  const toggleSidePanel = useCallback(() => setBacklinksOpen(!backlinksOpen), [backlinksOpen, setBacklinksOpen]);

  const {
    createNoteAt, createFolder, dailyNotePathFor, ensureDailyNote,
    error: creationError, dismissError: dismissCreationError,
  } = useNoteCreation({ root: currentRoot, rootId: currentRootId, notes, journalFolder, canEdit });

  // Rename and delete from the editor's own menu.
  const {
    renameEntry, deleteEntry, decision: entryDecision, answerDecision: answerEntryDecision,
    error: entryError, dismissError: dismissEntryError,
  } = useNoteEntryActions(currentRoot, currentRootId);

  // Losing the effective edit permission in place (the role went unresolved,
  // or a demotion) cancels an open rename or delete question, so nothing
  // changes on a stale role (docs/design/role-resolved-least-privilege.md).
  // Access to the workspace ending (the roots answer 401/402/403/404, or
  // cannot be read) does the same: the notice replaces the whole page.
  const workspaceShown = location.status !== "lapsed" && location.status !== "denied" && location.status !== "error";
  const mayEdit = canEdit && workspaceShown;
  useEffect(() => {
    if (!mayEdit && entryDecision) answerEntryDecision(entryDecision.id, entryDecision.kind === "confirm" ? false : null);
  }, [mayEdit, entryDecision, answerEntryDecision]);

  const errors = [
    { key: "creation", message: creationError, dismiss: dismissCreationError },
    { key: "entry", message: entryError, dismiss: dismissEntryError },
    { key: "handoff", message: handoffError, dismiss: dismissHandoffError },
    { key: "access", message: access.notice, dismiss: access.dismissNotice },
  ].filter((e): e is { key: string; message: string; dismiss: () => void } => Boolean(e.message));
  // The access notice replaces the banners too (they name notes and
  // operations of the workspace), and access coming back shows none again.
  const { dismissNotice } = access;
  useEffect(() => {
    if (workspaceShown) return;
    for (const dismiss of [dismissCreationError, dismissEntryError, dismissHandoffError, dismissNotice]) dismiss();
  }, [workspaceShown, dismissCreationError, dismissEntryError, dismissHandoffError, dismissNotice]);

  const handleCreateMissing = useCallback(
    (target: string) => {
      if (currentRoot) void createNoteAt(currentRoot.path, target);
    },
    [currentRoot, createNoteAt],
  );

  // --- Daily notes (Calendar + Journal) -----------------------------------

  const { openByPath, openDailyNote } = useNotesNavigation(
    currentRootId, resolveKind, titleForPath, ensureDailyNote,
  );

  /** Render the full note editor for a given note path — shared by the Notes
   *  view (active tab) and the Journal view (selected day). */
  const renderNoteEditor = useCallback(
    (tab: NoteTab, headingLevel: 1 | 2 = 1) => (
      <NoteView
        key={tab.path}
        tab={tab}
        graph={graph}
        canEdit={editableTab(tab)}
        headingLevel={headingLevel}
        rootPath={currentRoot?.path ?? null}
        vaultName={currentRoot?.name ?? null}
        entry={notes.find((candidate) => candidate.path === tab.path) ?? null}
        published={isPublished(tab.path)}
        roleResolved={roleResolved}
        accessLost={isLost(tab)}
        // The Journal shows no side panel, so its notes get no toggle.
        sidePanel={headingLevel === 1 ? { open: backlinksOpen, onToggle: toggleSidePanel } : null}
        headingJump={headingJump?.path === tab.path ? headingJump : null}
        onHeadingJumpHandled={headingJumpHandled}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        onOpenPath={openByPath}
        onCreateMissing={handleCreateMissing}
        onFollowTag={(tag) => setTagFilter(tag)}
        onSaved={scheduleGraphRefresh}
        onRenameNote={() =>
          renameEntry(tab.path, tab.path.slice(tab.path.lastIndexOf("/") + 1), false, tab.title)
        }
        onDeleteNote={() => deleteEntry(tab.path, false, tab.title)}
        pendingAttach={
          pendingAttach && pendingAttach.notePath === tab.path
            ? {
                files: pendingAttach.files,
                forceCopy: pendingAttach.forceCopy,
                caretAtEnd: pendingAttach.caretAtEnd,
              }
            : null
        }
        onPendingAttachConsumed={consumeAttach}
        onPendingAttachLoadFailed={retainAttachForLoadRetry}
        onPendingAttachInsertFailed={retainAttachForInsertRetry}
      />
    ),
    [
      graph, notes, isPublished, roleResolved, isLost, backlinksOpen, toggleSidePanel, headingJump, headingJumpHandled, editableTab, currentRoot, viewMode, setViewMode, openByPath,
      handleCreateMissing, setTagFilter, scheduleGraphRefresh, renameEntry, deleteEntry,
      pendingAttach, consumeAttach, retainAttachForLoadRetry, retainAttachForInsertRetry,
    ],
  );

  const renderEditorForPath = useCallback(
    (path: string) =>
      currentRootId ? renderNoteEditor({ path, title: titleForPath(path), rootId: currentRootId }, 2) : null,
    [currentRootId, renderNoteEditor, titleForPath],
  );

  return (
    // The workspace shell supplies the page's one `<main>` and the sidebar
    // (docs/design/ui-refresh.md § 4.1); this fills the page area.
    <div className="flex h-full flex-col bg-bg-primary">
      {workspaceShown && errors.length > 0 && (
        <div className="space-y-2 border-b border-border px-3 py-2">
          {errors.map((e) => (
            <ErrorBanner key={e.key} onDismiss={e.dismiss}>{e.message}</ErrorBanner>
          ))}
        </div>
      )}
      {location.status !== "ready" ? (
        // The URL's location is not shown yet (a note's kind is being read,
        // the vaults are loading), there is no vault, or access ended:
        // nothing of the location shown before.
        <NotesLocationStatusView status={location.status} onRetry={location.retry} />
      ) : (
        <VaultTabs location={location.location!}>
          <div className="relative flex min-w-0 flex-1 flex-col">
            {activeView === "notes" && (
              <NoteTabs
                tabs={vaultTabs}
                activeTabPath={activeTabPath}
                dirtyPaths={dirtyPaths}
                onSelect={selectTab}
                onClose={closeTab}
                empty={
                  <NotesFolder
                    location={location.location!}
                    index={response}
                    failed={graphFailed}
                    retry={retryGraph}
                    role={role}
                    creation={mayEdit ? { createNoteAt, createFolder } : undefined}
                    sidePanelOpen={folderPanelOpen}
                    onToggle={() => setFolderPanelOpen((open) => !open)}
                  />
                }
              >
                {activeTab && (
                  activeTab.kind === "board" ? (
                    <BoardView
                      key={activeTab.path}
                      path={activeTab.path}
                      title={activeTab.title}
                      vault={currentRoot}
                      rootId={currentRoot?.id ?? null}
                      notes={notes}
                      canEdit={editableTab(activeTab)}
                      roleResolved={roleResolved}
                      sidePanel={{ open: backlinksOpen, onToggle: toggleSidePanel }}
                      onOpenPath={openByPath}
                      onChanged={() => void refreshGraphNow()}
                    />
                  ) : activeTab.kind === "drawing" ? (
                    <DrawingView
                      key={activeTab.path}
                      path={activeTab.path}
                      title={activeTab.title}
                      vault={currentRoot}
                      canEdit={editableTab(activeTab)}
                      roleResolved={roleResolved}
                      sidePanel={{ open: backlinksOpen, onToggle: toggleSidePanel }}
                      onChanged={() => void refreshGraphNow()}
                    />
                  ) : activeTab.kind === "calendar" ? (
                    <EventCalendarView
                      key={activeTab.path}
                      path={activeTab.path}
                      title={activeTab.title}
                      vault={currentRoot}
                      canEdit={editableTab(activeTab)}
                      roleResolved={roleResolved}
                      sidePanel={{ open: backlinksOpen, onToggle: toggleSidePanel }}
                      onChanged={() => void refreshGraphNow()}
                    />
                  ) : (
                    renderNoteEditor(activeTab)
                  )
                )}
              </NoteTabs>
            )}

            {activeView === "graph" && (
              <>
                <VaultViewHeader
                  view="graph"
                  vault={currentRoot}
                  meta={graph ? `${countOf(graph.nodes.length, "note")} · ${countOf(graph.edges.length, "link")}` : undefined}
                />
                {graphFailed ? (
                  // The index could not be read: never "no notes".
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <p role="alert" className="text-body text-text-secondary">Couldn&apos;t load this vault&apos;s notes.</p>
                    <Button variant="secondary" size="sm" onClick={retryGraph}>Retry</Button>
                  </div>
                ) : !graph && graphLoading ? (
                  <p className="px-6 py-4 text-body text-text-muted max-md:px-4">Loading…</p>
                ) : graph && graph.nodes.length > 0 ? (
                  <div className="relative flex min-h-0 flex-1 flex-col">
                    <GraphView graph={graph} onOpenPath={openByPath} embedded />
                    {graph.edges.length === 0 && (
                      // Nodes but no edges renders as bare floating dots; tell the
                      // user why instead of leaving them to guess. Non-blocking so
                      // it never intercepts a graph pan/drag.
                      <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center px-4">
                        <p className="rounded-full border border-border bg-bg-titlebar/90 px-3 py-1 text-center text-meta text-text-secondary shadow">
                          These notes aren’t linked yet — add [[wikilinks]] to connect them.
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-1 items-center justify-center px-6 text-center text-body text-text-muted">
                    No notes in this vault yet — create a note to start your graph.
                  </div>
                )}
              </>
            )}

            {activeView === "calendar" && (
              <CalendarView
                notes={notes}
                vault={currentRoot}
                journalFolder={journalFolder}
                onSetJournalFolder={setJournalFolder}
                onOpenDay={(d) => void openDailyNote(d)}
                canEdit={canEdit}
                roleResolved={roleResolved}
              />
            )}

            {activeView === "journal" && (
              <JournalView
                vault={currentRoot}
                journalFolder={journalFolder}
                dailyNotePathFor={dailyNotePathFor}
                ensureDailyNote={ensureDailyNote}
                renderEditor={renderEditorForPath}
                canEdit={canEdit}
                roleResolved={roleResolved}
              />
            )}
          </div>

          {activeView === "notes" && (
            <>
              {panelOpen && (
                <PanelResizer
                  label="Resize side panel"
                  value={backlinksWidth}
                  min={BACKLINKS_MIN_WIDTH}
                  max={BACKLINKS_MAX_WIDTH}
                  side="right"
                  onChange={setBacklinksWidth}
                  className="hidden md:block"
                />
              )}
              {panelOpen && (
                <aside
                  aria-label="Side panel"
                  className="hidden shrink-0 border-l border-border bg-bg-titlebar md:block"
                  style={{ width: backlinksWidth }}
                >
                  <NotesSidePanel
                    activeView={sidePanelView}
                    onSelectView={setSidePanelView}
                    scratchPad={scratchPad}
                    onChangeScratchPad={setScratchPad}
                    activeTabPath={activeTab?.path ?? null}
                    graph={graph}
                    onOpenPath={openByPath}
                    noteInFront={outlinePath !== null}
                    outline={outline}
                    onJumpToHeading={jumpToHeading}
                  />
                </aside>
              )}
            </>
          )}
        </VaultTabs>
      )}

      <DecisionDialog decision={mayEdit ? entryDecision : null} onAnswer={answerEntryDecision} />
    </div>
  );
}

/** What Notes shows while the URL's location is not (yet) the one shown:
 *  nothing of the location shown before. */
function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function NotesLocationStatusView({ status, onRetry }: { status: Exclude<NotesLocationStatus, "ready">; onRetry: () => void }) {
  if (status === "error") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p role="alert" className="text-sm text-text-secondary">Couldn&apos;t load your vaults.</p>
        <Button variant="secondary" size="sm" onClick={onRetry}>Retry</Button>
      </div>
    );
  }
  const message = status === "lapsed"
    ? "Notes are unavailable until this workspace's billing is resolved."
    : status === "denied"
      ? "You no longer have access to this workspace's notes."
      : status === "empty"
        ? "No vaults available. Add a storage root in Storage."
        : "Loading…";
  return (
    <div className="flex flex-1 items-center justify-center p-8 text-center">
      <p role="status" className="text-sm text-text-muted">{message}</p>
    </div>
  );
}
