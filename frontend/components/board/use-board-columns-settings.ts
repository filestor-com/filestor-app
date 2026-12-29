"use client";

// Board settings' Columns (docs/design/board-custom-states.md § Board
// settings): the manager's draft of the board's states and the Save command
// that sends it as one `PUT states`. The draft starts at the first edit and
// lasts until Save succeeds or Cancel; until then the columns follow the
// board's layout. Save sends one request key per submission. Success stores
// the new layout and rereads the board's issues (removals move them); a
// stale draft (409 BOARD_LAYOUT_CHANGED) is dropped and the layout reread.
import { useCallback, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { BoardLayout, BoardStateCode, ReplaceBoardStatesRequest } from "@filestor/shared/boards";
import { ApiError } from "@/lib/api-error";
import {
  addColumn, addProblem, destinations, draftFrom, draftIssueCount, isDirty, moveColumn, nameProblem, needsDestination,
  removeColumn, removeProblem, renameColumn, toRequest, type ColumnDraft, type DraftColumn, type DraftRemoval,
} from "@/lib/board/column-draft";
import { useBoardActions, useWorkspaceIdentity } from "@/lib/hooks";
import { boardIssuesPrefix, boardLayoutKey } from "./board-query-keys";
import type { BoardLoadStatus } from "./use-board-directory";
import { useBoardLayout } from "./use-board-layout";
import { useIdempotentCommand, type IdempotentCommand } from "./use-idempotent-command";

/** A column as the section shows it. */
export interface ColumnRow extends DraftColumn {
  /** Issues it will hold once saved, moves from removed columns included. */
  readonly issueCountAfter: number;
  /** Why it can't be removed, or null. */
  readonly removeProblem: string | null;
  /** Whether Remove asks where its issues go. */
  readonly needsDestination: boolean;
  /** Where its issues can go when it is removed. */
  readonly destinations: readonly DraftColumn[];
  readonly first: boolean;
  readonly last: boolean;
}

export interface BoardColumnsSettings {
  readonly status: BoardLoadStatus;
  readonly rows: readonly ColumnRow[];
  /** Saved columns the draft removes, with where their issues go. */
  readonly removals: readonly DraftRemoval[];
  /** Whether there are unsaved changes. */
  readonly dirty: boolean;
  /** Why no column can be added, or null. */
  readonly addProblem: string | null;
  readonly save: IdempotentCommand<ReplaceBoardStatesRequest>;
  retry(): void;
  /** Why a name can't be used (for a column being renamed, its key), or null. */
  nameProblem(name: string, exceptKey?: string): string | null;
  moveUp(key: string): void;
  moveDown(key: string): void;
  /** Applies a valid name; answers why not otherwise. */
  rename(key: string, name: string): string | null;
  /** Adds a valid column after the last of its category; answers why not otherwise. */
  add(name: string, category: BoardStateCode): string | null;
  /** Removes a column; one that holds issues needs `moveTo`. */
  remove(key: string, moveTo?: string): void;
  /** Sends the draft. */
  submit(): void;
  /** Discards the draft. */
  cancel(): void;
}

export function isLayoutChanged(error: unknown): boolean {
  return error instanceof ApiError && error.code === "BOARD_LAYOUT_CHANGED";
}

export function useBoardColumnsSettings(boardId: string): BoardColumnsSettings {
  const identity = useWorkspaceIdentity();
  const boards = useBoardActions();
  const client = useQueryClient();
  const layoutModel = useBoardLayout(boardId);
  const layout = layoutModel.layout;
  const [draft, setDraft] = useState<ColumnDraft | null>(null);

  const save = useIdempotentCommand(
    (input: ReplaceBoardStatesRequest, key: string) => boards.replaceStates(boardId, input, key),
    (result: BoardLayout) => {
      // A layout read that started before the save must not land after it
      // and bring the old columns back: cancel it (awaited, since a
      // cancelled read reverts its query) before storing the answer (Codex
      // review on #847).
      const key = boardLayoutKey(identity, boardId);
      void client.cancelQueries({ queryKey: key }).then(() => {
        client.setQueryData(key, result);
        setDraft(null);
      });
      // Removed columns moved their issues: reread every issue view.
      void client.invalidateQueries({ queryKey: boardIssuesPrefix(identity, boardId) });
    },
    {
      onFailure: (error) => {
        if (!isLayoutChanged(error)) return;
        // Another manager changed the columns: drop the draft and show theirs.
        setDraft(null);
        void client.invalidateQueries({ queryKey: boardLayoutKey(identity, boardId) });
      },
    },
  );

  // The draft once editing has started, else the board's layout as it is.
  const current = useMemo(() => draft ?? (layout ? draftFrom(layout) : null), [draft, layout]);
  const edit = useCallback((change: (base: ColumnDraft) => ColumnDraft) => {
    if (!current || save.busy) return;
    save.dismissError();
    setDraft(change(current));
  }, [current, save]);

  const rows = useMemo<ColumnRow[]>(() => (current?.columns ?? []).map((column, index, all) => ({
    ...column,
    issueCountAfter: draftIssueCount(current!, column.key),
    removeProblem: removeProblem(current!, column.key),
    needsDestination: needsDestination(current!, column.key),
    destinations: destinations(current!, column.key),
    first: index === 0,
    last: index === all.length - 1,
  })), [current]);

  return {
    status: layoutModel.status,
    rows,
    removals: current?.removals ?? [],
    dirty: draft !== null && layout !== null && isDirty(draft, layout),
    addProblem: current ? addProblem(current) : null,
    save,
    retry: layoutModel.retry,
    nameProblem: (name, exceptKey) => (current ? nameProblem(current, name, exceptKey ?? null) : null),
    moveUp: (key) => edit((base) => moveColumn(base, key, -1)),
    moveDown: (key) => edit((base) => moveColumn(base, key, 1)),
    rename: (key, name) => {
      const problem = current ? nameProblem(current, name, key) : null;
      if (!problem) edit((base) => renameColumn(base, key, name));
      return problem;
    },
    add: (name, category) => {
      const problem = current ? addProblem(current) ?? nameProblem(current, name) : null;
      if (!problem) edit((base) => addColumn(base, name, category));
      return problem;
    },
    remove: (key, moveTo) => {
      if (!current || removeProblem(current, key)) return;
      if (needsDestination(current, key) && !destinations(current, key).some((c) => c.id === moveTo)) return;
      edit((base) => removeColumn(base, key, moveTo));
    },
    submit: () => { if (draft) save.submit(toRequest(draft)); },
    cancel: () => { setDraft(null); save.dismissError(); },
  };
}
