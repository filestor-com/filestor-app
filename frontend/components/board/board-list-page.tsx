"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Columns3, List, Lock, Plus, Settings, SquareKanban } from "lucide-react";
import type { Board, BoardIssue } from "@filestor/shared/boards";
import { clearedFilters, hasActiveFilters } from "@/lib/board/filters";
import { BOARD_DIRECTORY_PATH, issueHref } from "@/lib/board/location";
import { PageHeader } from "@/components/shell/page-header";
import { useStorageCrumb } from "@/components/shell/use-storage-crumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { cx, focusRing } from "@/components/ui/styles";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { BoardColumns } from "./board-columns";
import { BoardFilters } from "./board-filters";
import { BoardIssueTable, issueRowId } from "./board-issue-table";
import { CreateIssueDialog } from "./create-issue-dialog";
import { useBoardFilterUrl } from "./use-board-filter-url";
import { BoardActivity } from "./board-activity";
import { BoardWorkStrip } from "./board-work-strip";
import { useBoardWorkSummary } from "./use-board-work-summary";
import { useBoardList } from "./use-board-list";
import { useBoardLayout } from "./use-board-layout";
import { BoardStatesError } from "./board-states-error";
import { BoardSettingsDialog } from "./board-settings-dialog";

type BoardLayout = "list" | "board";

const LAYOUTS = [
  { value: "list", label: "List", icon: <List size={14} aria-hidden="true" /> },
  { value: "board", label: "Board", icon: <Columns3 size={14} aria-hidden="true" /> },
] as const;

function issueCount(total: number): string {
  return `${total.toLocaleString()} ${total === 1 ? "issue" : "issues"}`;
}

/**
 * `/board/:id` (docs/design/board-native-ui.md): the header, List | Board
 * in `?layout` (list when absent), the URL-backed filters, the issue table
 * or the columns, and Create issue for writers. Loading, no matches, unavailable and failed
 * reads are distinct states; an unavailable board shows nothing cached. A
 * link that names no view opens on the board's default view
 * (docs/design/board-custom-states.md § Default view).
 */
export function BoardListPage({ boardId }: { boardId: string }) {
  // The board's states (columns, Status choices and names) and its default view.
  const stateLayout = useBoardLayout(boardId);
  const view = useBoardFilterUrl(stateLayout.defaultView);
  const { params, filters, setFilters, updateParams } = view;
  const layout: BoardLayout = params.get("layout") === "board" ? "board" : "list";
  // A link without a view waits for the default before reading issues.
  const model = useBoardList(boardId, filters, { listLayout: layout === "list", viewReady: !view.viewPending });
  // Create issue's starting state: a column's, or null for the first Todo.
  const [creating, setCreating] = useState<{ stateId: string | null } | null>(null);
  const { board, created, dismissCreated, createIssue } = model;
  const storageCrumb = useStorageCrumb("board", board);
  const summary = useBoardWorkSummary(boardId, filters, model.boardStatus === "ready" && !view.viewPending);
  const [activityOpen, setActivityOpen] = useState(false);
  // Board settings stay mounted, with the board they opened on, while the
  // board turns unavailable: a deletion whose answer was lost is still
  // resent and can still be checked (Codex review on #696).
  const [settingsOpenedOn, setSettingsOpenedOn] = useState<Board | null>(null);
  const settingsBoard = settingsOpenedOn && (board ?? settingsOpenedOn);
  // Default view's Use current view copies what the page shows, once known.
  const settings = settingsBoard && (
    <BoardSettingsDialog board={settingsBoard} currentView={view.viewPending ? null : filters} onClose={() => setSettingsOpenedOn(null)} />
  );
  // Issue pages return to this exact view (filters and layout).
  const search = params.toString();
  const hrefFor = useCallback((issue: BoardIssue) => issueHref(boardId, issue.id, search ? `?${search}` : ""), [boardId, search]);

  const setLayout = (next: BoardLayout) => updateParams((params) => {
    if (next === "list") params.delete("layout");
    else params.set("layout", next);
  });

  // A created issue that this view shows takes focus, once the dialog has
  // closed: while it is open the page is inert, and its close returns focus
  // to Create issue first.
  useEffect(() => {
    if (layout === "list" && creating === null && created?.shown) document.getElementById(issueRowId(created.issue.id))?.focus();
  }, [created, creating, layout]);

  const openCreate = (stateId: string | null = null) => {
    createIssue.reset();
    dismissCreated();
    setCreating({ stateId });
  };
  const closeCreate = () => {
    // An unconfirmed create may have been saved: read the list again.
    if (createIssue.status === "unknown") model.retryIssues();
    createIssue.reset();
    setCreating(null);
  };
  useEffect(() => {
    if (created) setCreating(null);
  }, [created]);

  // The settings dialog keeps its place (the fragment's second child) whatever
  // the content shows, so React keeps its state.
  if (model.boardStatus === "notFound") {
    return <>{(
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-6 sm:px-10">
        <PageHeader title="Board unavailable" />
        <p className="text-control text-text-secondary">This board doesn&apos;t exist or you no longer have access to it.</p>
        <Link href={BOARD_DIRECTORY_PATH} className={cx("w-fit text-control text-accent underline", focusRing)}>Back to Board</Link>
      </div>
    )}{settings}</>;
  }

  const canWrite = board?.capabilities.write === true && board.archivedAt === null;
  const filtered = hasActiveFilters(filters);
  return <>{(
    <div className={cx("mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 sm:px-10", layout === "board" ? "2xl:max-w-[1600px]" : "xl:max-w-[1440px]")}>
      <PageHeader
        crumbs={[storageCrumb]}
        title={board?.name ?? (model.boardStatus === "error" ? "Unavailable" : "Loading…")}
        icon={<SquareKanban size={20} aria-hidden="true" />}
        meta={board && (
          <span className="flex flex-wrap items-center gap-2">
            <span>{board.key}</span>
            {layout === "list" && model.total !== null && <span>· {issueCount(model.total)}{filtered ? " match" : ""}</span>}
            {board.readMode === "restricted" && <Badge><Lock size={12} aria-hidden="true" /> Restricted</Badge>}
            {board.archivedAt && <Badge>Archived</Badge>}
          </span>
        )}
        actions={(canWrite || board?.capabilities.manage) && (
          <span className="flex flex-wrap gap-2">
            {board?.capabilities.manage && (
              <Button onClick={() => setSettingsOpenedOn(board)}><Settings size={16} aria-hidden="true" /> Board settings</Button>
            )}
            {canWrite && <Button variant="primary" onClick={() => openCreate()}><Plus size={16} aria-hidden="true" /> Create issue</Button>}
          </span>
        )}
        toolbar={board && (
          <BoardFilters filters={filters} states={stateLayout.states} assignees={model.assignees} onChange={setFilters}
            onResetToDefault={view.differsFromDefault ? view.resetToDefault : undefined}
            leading={<SegmentedControl<BoardLayout> aria-label="Layout" size="sm" value={layout} onChange={setLayout} options={LAYOUTS} />}
            // Where the activity rail doesn't show, this opens it as a panel.
            trailing={<Button size="sm" className={layout === "board" ? "2xl:hidden" : "xl:hidden"} onClick={() => setActivityOpen(true)}>Activity</Button>} />
        )}
      />

      {board && <BoardWorkStrip model={summary} filters={filters} states={stateLayout.states} onApply={setFilters} />}
      <div className="flex items-start gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
      {model.boardStatus === "loading" && <p role="status" className="text-control text-text-muted">Loading board…</p>}
      {model.boardStatus === "error" && (
        <ErrorBanner>This board couldn&apos;t be loaded. <Button size="sm" onClick={model.retryBoard}>Retry</Button></ErrorBanner>
      )}
      {board?.archivedAt && <ErrorBanner tone="info">This board is archived. Its issues are read-only.</ErrorBanner>}

      {created && (
        <ErrorBanner tone="info" onDismiss={dismissCreated}>
          <span role="status">
            Created {created.issue.key}.
            {!created.placing && !created.shown && (filtered ? " The current filters hide it." : " It's further down.")}
          </span>
          <Link href={hrefFor(created.issue)} className={cx("ml-2 text-control text-accent underline", focusRing)}>Open issue</Link>
          {!created.placing && !created.shown && filtered && (
            <Button size="sm" className="ml-2" onClick={() => setFilters(clearedFilters(filters))}>Show all issues</Button>
          )}
        </ErrorBanner>
      )}

      {board && layout === "board" && (
        <BoardColumns boardId={boardId} layout={stateLayout} filters={filters} canWrite={canWrite} hrefFor={hrefFor} onAddIssue={openCreate}
          focusIssue={creating === null && created?.shown ? created.issue : null}
          onShowAllStates={() => setFilters({ ...filters, stateIds: [] })} />
      )}
      {board && layout === "list" && <BoardStatesError layout={stateLayout} />}
      {board && layout === "list" && model.issueStatus === "loading" && <p role="status" className="text-control text-text-muted">Loading issues…</p>}
      {board && layout === "list" && model.issueStatus === "error" && (
        <ErrorBanner>Issues couldn&apos;t be loaded. <Button size="sm" onClick={model.retryIssues}>Retry</Button></ErrorBanner>
      )}
      {board && layout === "list" && model.issueStatus === "ready" && model.issues.length === 0 && (
        filtered ? (
          <div className="flex flex-col items-start gap-2 py-6">
            <p className="text-control text-text-secondary">No issues match these filters.</p>
            <Button size="sm" onClick={() => setFilters(clearedFilters(filters))}>Clear filters</Button>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2 py-6">
            <h2 className="text-h2 font-medium text-text-primary">{canWrite ? "Create your first issue" : "No issues yet"}</h2>
            {canWrite && <Button variant="primary" onClick={() => openCreate()}>Create issue</Button>}
          </div>
        )
      )}
      {layout === "list" && model.issues.length > 0 && (
        <BoardIssueTable issues={model.issues} states={stateLayout.states} caption={`${board?.name ?? "Board"} issues`} hrefFor={hrefFor} />
      )}
      {layout === "list" && model.hasMore && (
        <div>
          <Button onClick={model.loadMore} disabled={model.loadingMore}>{model.loadingMore ? "Loading…" : "Load more"}</Button>
        </div>
      )}
      </div>
      {board && (
        // A right rail from 1280 px in the list; in the board layout from
        // 1536 px, so all five columns still fit at 1280 px (design
        // amendment in board-work-tracking.md § 6).
        <aside aria-label="Board activity" className={cx("hidden w-80 shrink-0", layout === "board" ? "2xl:block" : "xl:block")}>
          <BoardActivity boardId={boardId} />
        </aside>
      )}
      </div>
      {activityOpen && (
        <Dialog open onClose={() => setActivityOpen(false)} title="Activity" restoreFocus className="h-full max-h-[100dvh] w-[480px] max-w-full">
          <BoardActivity boardId={boardId} headingLevel={3} />
          {/* Touch screens have no Escape key: an explicit way out. */}
          <div className="mt-3 flex justify-end border-t border-border-subtle pt-3">
            <Button onClick={() => setActivityOpen(false)}>Close</Button>
          </div>
        </Dialog>
      )}
      {creating !== null && <CreateIssueDialog command={createIssue} states={stateLayout.states} initialStateId={creating.stateId} onClose={closeCreate} />}
    </div>
  )}{settings}</>;
}
