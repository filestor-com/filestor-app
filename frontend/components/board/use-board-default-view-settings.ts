"use client";

// Board settings' Default view (docs/design/board-custom-states.md § Board
// settings): the manager's draft of the board's default sort and filters and
// the Save command that sends it as one `PUT default-view`. The draft starts
// at the first change (or Use current view) and lasts until Save succeeds or
// Cancel; until then the section shows the saved default. Save sends one
// request key per submission and stores the answered layout, so a board
// page whose link names no view shows the new default at once. A stale
// draft (409 BOARD_LAYOUT_CHANGED) is dropped and the layout reread.
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { BoardAssignee, BoardDefaultView, BoardLayout, BoardState, SetBoardDefaultViewRequest } from "@filestor/shared/boards";
import { defaultViewFilters, sameView, toDefaultView } from "@/lib/board/default-view";
import type { BoardListFilters } from "@/lib/board/filters";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardLayoutKey } from "./board-query-keys";
import type { BoardLoadStatus } from "./use-board-directory";
import { useBoardAssignees } from "./use-board-assignees";
import { isLayoutChanged } from "./use-board-columns-settings";
import { useBoardLayout } from "./use-board-layout";
import { useIdempotentCommand, type IdempotentCommand } from "./use-idempotent-command";

export interface BoardDefaultViewSettings {
  readonly status: BoardLoadStatus;
  /** The view the section shows: the draft once editing has started, else
   *  the saved default; null until the layout is read. Search is always empty. */
  readonly view: BoardListFilters | null;
  /** The board's states, for the Status choices. */
  readonly states: readonly BoardState[] | null;
  readonly assignees: readonly BoardAssignee[];
  /** Whether the draft differs from the saved default. */
  readonly dirty: boolean;
  readonly save: IdempotentCommand<SetBoardDefaultViewRequest>;
  retry(): void;
  /** Changes the draft's sort or filters. */
  set(patch: Partial<BoardListFilters>): void;
  /** Use current view: the draft becomes what the board page shows, search
   *  aside. A Closed date none of the windows names isn't copied. */
  copyView(filters: BoardListFilters): void;
  /** Whether the last Use current view left out a Closed date that isn't
   *  one of the windows (a default's Closed filter is "last N days"). */
  readonly droppedClosedSince: boolean;
  /** Sends the draft. */
  submit(): void;
  /** Discards the draft. */
  cancel(): void;
}

export function useBoardDefaultViewSettings(boardId: string, canWrite: boolean): BoardDefaultViewSettings {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  const client = useQueryClient();
  const layoutModel = useBoardLayout(boardId);
  const layout = layoutModel.layout;
  const assignees = useBoardAssignees(boardId, canWrite);
  // The draft is kept as a default view, so a Closed window stays rolling
  // however long editing takes, with the layout revision it started from,
  // so a layout that changed meanwhile is refused as stale rather than
  // overwritten (Codex review on #848).
  const [draft, setDraftState] = useState<{ view: BoardDefaultView; rev: string } | null>(null);
  const [droppedClosedSince, setDroppedClosedSince] = useState(false);
  const setDraft = (next: { view: BoardDefaultView; rev: string } | null, dropped = false) => {
    setDraftState(next);
    setDroppedClosedSince(dropped);
  };

  const save = useIdempotentCommand(
    (input: SetBoardDefaultViewRequest, key: string) => boards.setDefaultView(boardId, input, key),
    (result: BoardLayout) => {
      // A layout read that started before the save must not land after it
      // and bring the old default back: cancel it (awaited, since a
      // cancelled read reverts its query) before storing the answer.
      const key = boardLayoutKey(identity, boardId);
      void client.cancelQueries({ queryKey: key }).then(() => {
        client.setQueryData(key, result);
        setDraft(null);
      });
    },
    {
      onFailure: (error) => {
        if (!isLayoutChanged(error)) return;
        // Another manager changed the columns or the default: drop the draft and show theirs.
        setDraft(null);
        void client.invalidateQueries({ queryKey: boardLayoutKey(identity, boardId) });
      },
    },
  );

  const saved = useMemo(() => (layout ? defaultViewFilters(layout.defaultView) : null), [layout]);
  // The draft shown with its Closed window resolved to today's date.
  const drafted = useMemo(() => (draft ? defaultViewFilters(draft.view) : null), [draft]);
  const view = drafted ?? saved;
  const edit = (next: BoardListFilters, dropped = false, keepClosed = false) => {
    if (save.busy || !layout) return;
    save.dismissError();
    // Converted at once, while a Closed date still names its window. A change
    // to anything else keeps the window as it is: the shown date may be from
    // before midnight and no longer name it.
    const { sort, filters } = toDefaultView({ ...next, q: "" });
    if (keepClosed) {
      const window = (draft?.view ?? layout.defaultView).filters.closedWithinDays;
      if (window === undefined) delete filters.closedWithinDays;
      else filters.closedWithinDays = window;
    }
    setDraft({ view: { sort, filters }, rev: draft?.rev ?? layout.rev }, dropped);
  };

  return {
    status: layoutModel.status,
    view,
    states: layoutModel.states,
    assignees,
    dirty: drafted !== null && saved !== null && !sameView(drafted, saved),
    save,
    retry: layoutModel.retry,
    set: (patch) => { if (view) edit({ ...view, ...patch }, false, !("closedSince" in patch)); },
    copyView: (filters) => {
      // A link may name a state the board no longer has, or a Closed date
      // that isn't one of the windows: neither is copied.
      const stateIds = filters.stateIds.filter((id) => layoutModel.states?.some((s) => s.id === id) ?? true);
      const dropped = toDefaultView(filters).droppedClosedSince;
      edit({ ...filters, stateIds, closedSince: dropped ? null : filters.closedSince }, dropped);
    },
    droppedClosedSince,
    submit: () => {
      if (!draft) return;
      save.submit({ expectedRev: draft.rev, sort: draft.view.sort, filters: draft.view.filters });
    },
    cancel: () => { setDraft(null); save.dismissError(); },
  };
}
