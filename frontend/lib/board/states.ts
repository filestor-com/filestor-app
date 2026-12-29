import { BOARD_STATE_CODES, BOARD_STATE_LABELS, type BoardIssue, type BoardState, type BoardStateCode } from "@filestor/shared/boards";

/** A board state as the columns, pickers and moves use it. */
export type BoardColumnState = Pick<BoardState, "id" | "name" | "category">;

function isCategory(id: string): id is BoardStateCode {
  return (BOARD_STATE_CODES as readonly string[]).includes(id);
}

/**
 * A state ID's name (docs/design/board-custom-states.md): from the layout
 * once it is loaded; a seeded ID (a category code) reads as its category
 * until then. A state the loaded layout doesn't have was removed.
 */
export function stateIdName(states: readonly BoardColumnState[] | null, id: string): string {
  const found = states?.find((state) => state.id === id);
  if (found) return found.name;
  if (states) return "Removed state";
  return isCategory(id) ? BOARD_STATE_LABELS[id] : "State";
}

/** An issue's state name, or its category's while the layout loads (or
 *  when the layout read is older than the issue). */
export function issueStateName(states: readonly BoardColumnState[] | null, issue: Pick<BoardIssue, "state" | "stateId">): string {
  return states?.find((state) => state.id === issue.stateId)?.name ?? BOARD_STATE_LABELS[issue.state];
}

/** The first state of `category` in board order, where a write naming
 *  only the category lands. */
export function firstStateOf(states: readonly BoardColumnState[] | null, category: BoardStateCode): BoardColumnState | null {
  return states?.find((state) => state.category === category) ?? null;
}

/** Create issue's destination: the chosen state while the board still has
 *  it (or while its states load), else the first Todo state; null leaves the
 *  choice to the server (its first Todo state). */
export function createDestination(states: readonly BoardColumnState[] | null, chosenStateId: string | null): string | null {
  const kept = chosenStateId !== null && (states === null || states.some((state) => state.id === chosenStateId));
  return kept ? chosenStateId : firstStateOf(states, "todo")?.id ?? null;
}
