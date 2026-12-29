"use client";

import type { Board } from "@filestor/shared/boards";
import { boardErrorMessage } from "@/lib/board/errors";
import type { BoardListFilters } from "@/lib/board/filters";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Select } from "@/components/ui/select";
import { BoardFilterFields } from "./board-filter-fields";
import { CommandOutcome } from "./command-outcome";
import { isLayoutChanged } from "./use-board-columns-settings";
import type { BoardDefaultViewSettings } from "./use-board-default-view-settings";

/**
 * Board settings' Default view section (docs/design/board-custom-states.md
 * § Board settings), for managers: the sort and the toolbar's filters
 * except search, which the board shows when its link names no view. **Use
 * current view** copies what the board page shows (`currentView`, absent
 * outside the page); changes stay a draft until Save. An archived board's
 * default view is read-only.
 */
export function BoardDefaultViewSection({ board, settings, currentView }: {
  board: Board;
  /** Owned by the dialog, so a pending save keeps it open. */
  settings: BoardDefaultViewSettings;
  currentView: BoardListFilters | null;
}) {
  const editable = board.archivedAt === null;
  const busy = settings.save.busy;
  const view = settings.view;
  return (
    <section aria-labelledby="board-default-view" className="flex flex-col gap-2">
      <h3 id="board-default-view" className="text-control font-medium text-text-primary">Default view</h3>
      <p className="text-control text-text-muted">
        {editable
          ? "The sort and filters the board opens with when its link has none. Search isn't part of it. Changes apply when you save."
          : "Restore the board to change its default view."}
      </p>
      {settings.status === "loading" && <p role="status" className="text-control text-text-muted">Loading the default view…</p>}
      {settings.status === "error" && (
        <ErrorBanner>The default view couldn&apos;t be loaded. <Button size="sm" onClick={settings.retry}>Retry</Button></ErrorBanner>
      )}
      {view && (
        // A disabled fieldset disables every control in it.
        <fieldset disabled={!editable || busy} aria-label="Default view" className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
          <Select label="Sort" value={view.sort} fieldSize="sm" onChange={(event) => settings.set({ sort: event.target.value as BoardListFilters["sort"] })}>
            <option value="rank">Board order</option>
            <option value="updated">Recently updated</option>
          </Select>
          <BoardFilterFields filters={view} states={settings.states} assignees={settings.assignees} set={settings.set} />
        </fieldset>
      )}
      {editable && view && currentView && (
        <div><Button size="sm" disabled={busy} onClick={() => settings.copyView(currentView)}>Use current view</Button></div>
      )}
      {settings.droppedClosedSince && (
        <p role="status" className="text-meta text-text-muted">The board&apos;s Closed date wasn&apos;t copied: a default view can only use the last 7, 30 or 90 days.</p>
      )}
      <CommandOutcome status={settings.save.status} subject="change" onCheckAgain={settings.save.checkAgain} />
      {settings.save.status === "failed" && (
        <ErrorBanner onDismiss={settings.save.dismissError}>
          {isLayoutChanged(settings.save.error)
            ? "This board's columns or default view changed since you opened them. The current default view is loaded; make your changes again."
            : boardErrorMessage(settings.save.error, "The default view couldn't be saved.")}
        </ErrorBanner>
      )}
      {editable && settings.dirty && (
        <div className="flex gap-2">
          <Button variant="primary" disabled={busy} onClick={settings.submit}>{settings.save.status === "saving" ? "Saving…" : "Save default view"}</Button>
          <Button disabled={busy} onClick={settings.cancel}>Cancel</Button>
        </div>
      )}
    </section>
  );
}
