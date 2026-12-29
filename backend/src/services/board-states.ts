// Which board state a write lands in (docs/design/board-custom-states.md §
// Categories keep agents, the SDK and pull requests working). Pure: the
// write service reads the board's states in its transaction and passes them.
import type { BoardStateCode } from "@filestor/shared/boards";
import { BoardError } from "./board-errors";
import type { BoardStateRecord } from "./board-state-ports";

/** Shared with the UI, which reads state IDs from links. */
export { BOARD_STATE_ID_PATTERN } from "@filestor/shared/boards";

/** What a create, edit or move names: a state, a category, or both. */
export interface BoardStateChoice {
  stateId?: string;
  state?: BoardStateCode | null;
}

/** The first state of `category` in board order. Every category keeps one,
 *  so a missing one is a broken file, not a user error. */
export function firstStateOf(states: readonly BoardStateRecord[], category: BoardStateCode): BoardStateRecord {
  const first = states.find((s) => s.category === category);
  if (!first) throw new Error(`The board has no ${category} state`);
  return first;
}

/**
 * The state a write lands in, from the board's states in board order:
 * - `stateId` names it; an unknown one is BOARD_STATE_NOT_FOUND (usually a
 *   state a manager removed since the caller read the layout), and a
 *   `state` naming another category is BOARD_INVALID_INPUT;
 * - only `state` (a category): the first state of that category, except
 *   that an issue already in that category keeps its state, so re-sending
 *   an issue's own category changes nothing;
 * - neither: the first Todo state.
 */
export function chooseState(states: readonly BoardStateRecord[], choice: BoardStateChoice,
  current: { stateId: string; state: BoardStateCode } | null = null): BoardStateRecord {
  if (choice.stateId !== undefined) {
    const named = states.find((s) => s.id === choice.stateId);
    if (!named) throw new BoardError("BOARD_STATE_NOT_FOUND");
    if (choice.state != null && choice.state !== named.category) throw new BoardError("BOARD_INVALID_INPUT", "stateId and state name different categories");
    return named;
  }
  const category = choice.state ?? "todo";
  if (current !== null && current.state === category) {
    const kept = states.find((s) => s.id === current.stateId);
    if (kept) return kept;
  }
  return firstStateOf(states, category);
}
