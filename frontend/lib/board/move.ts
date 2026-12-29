import type { BoardIssue } from "@filestor/shared/boards";
import type { BoardColumnState } from "./states";

/** Where a move puts an issue: before `beforeIssueId` in `state` (a board
 *  state, docs/design/board-custom-states.md), or at the end when null.
 *  Drag and the Move menu produce the same target. */
export interface MoveTarget {
  readonly state: BoardColumnState;
  readonly beforeIssueId: string | null;
}

/** One column as loaded: its issues in board order, and whether every page
 *  has been read (so "after the last card" is the column's end). */
export interface LoadedColumn {
  readonly state: BoardColumnState;
  readonly items: readonly BoardIssue[];
  readonly complete: boolean;
}

/** Move up: before the previous visible card. Null at the top. */
export function moveUpTarget(column: LoadedColumn, issueId: string): MoveTarget | null {
  const index = column.items.findIndex((item) => item.id === issueId);
  if (index <= 0) return null;
  return { state: column.state, beforeIssueId: column.items[index - 1].id };
}

/** Move down: after the next visible card, which is before the one after
 *  it, or the column's end once every page is loaded. Null at the bottom
 *  or when the next card is the last loaded of an incomplete column. */
export function moveDownTarget(column: LoadedColumn, issueId: string): MoveTarget | null {
  const index = column.items.findIndex((item) => item.id === issueId);
  if (index < 0 || index >= column.items.length - 1) return null;
  const after = column.items[index + 2];
  if (after) return { state: column.state, beforeIssueId: after.id };
  return column.complete ? { state: column.state, beforeIssueId: null } : null;
}

/** Dropping on a card puts the dragged issue before it; dropping on the
 *  column's end zone appends. Null when it would not move. */
export function dropTarget(state: BoardColumnState, beforeIssue: BoardIssue | null, dragged: BoardIssue, manualOrder = true): MoveTarget | null {
  if (beforeIssue?.id === dragged.id) return null;
  // Sorted by Updated, the board order isn't shown, so it can't be changed:
  // only a move to another state (at its end) is allowed.
  if (!manualOrder && (state.id === dragged.stateId || beforeIssue !== null)) return null;
  return { state, beforeIssueId: beforeIssue?.id ?? null };
}

/**
 * The column after an optimistic move: the issue taken out of every
 * column and put at its target. An end move into a column whose later
 * pages are unread is left to the next read, since it belongs after them.
 */
export function placeInColumn(column: LoadedColumn, issue: BoardIssue, target: MoveTarget): BoardIssue[] {
  const without = column.items.filter((item) => item.id !== issue.id);
  if (column.state.id !== target.state.id) return without;
  const moved = { ...issue, state: target.state.category, stateId: target.state.id };
  if (target.beforeIssueId === null) return column.complete ? [...without, moved] : without;
  const index = without.findIndex((item) => item.id === target.beforeIssueId);
  if (index < 0) return without;
  return [...without.slice(0, index), moved, ...without.slice(index)];
}
