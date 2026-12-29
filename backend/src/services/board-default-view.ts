// A board's default view (docs/design/board-custom-states.md § Default view):
// the rules `PUT /api/boards/:b/default-view` applies, and how a stored view
// reads back. Pure: the layout service validates a request before its write
// and checks its states inside the write.
import {
  BOARD_CLOSED_WINDOWS, BOARD_MEMBER_ID_PATTERN, BOARD_PRIORITIES, BOARD_PR_ROLLUP_FILTERS, BOARD_SORTS, BOARD_STATE_ID_PATTERN, BOARD_STATES_MAX,
  type BoardClosedWindow, type BoardDefaultViewFilters, type BoardPriority, type BoardPrRollupFilter, type BoardSort,
} from "@filestor/shared/boards";
import { BoardError } from "./board-errors";
import type { BoardDefaultViewRecord } from "./board-state-ports";

/** A board's default view until a manager sets one: Board order, no filters. */
export const BOARD_DEFAULT_VIEW: BoardDefaultViewRecord = { sort: "rank", filters: {} };

/** The toolbar's filters except search, the only ones a default view holds. */
const FILTER_KEYS: ReadonlySet<string> = new Set<keyof BoardDefaultViewFilters>([
  "stateIds", "priorities", "assignee", "archived", "lastWorkedVia", "awaitingInput", "closedWithinDays", "prRollup",
]);

function invalid(message: string): never {
  throw new BoardError("BOARD_INVALID_INPUT", message);
}

/** Room for repeats, as a link may carry them; the deduplicated list is capped. */
const LIST_MAX = BOARD_STATES_MAX * 5;

function list(value: unknown, name: string): unknown[] {
  if (!Array.isArray(value) || value.length > LIST_MAX) invalid(`${name} must be a list of at most ${LIST_MAX} values`);
  return value as unknown[];
}

function flag(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") invalid(`${name} must be true or false`);
  return value as boolean;
}

/**
 * A view's sort and filters in their domains, as the issue list takes them:
 * state IDs well formed (at most BOARD_STATES_MAX once deduplicated),
 * priorities 0–4, `assignee` `me`, `unassigned` or a member ID, a
 * `closedWithinDays` of 7, 30 or 90 (rolling: the toolbar's Closed windows)
 * and a known `lastWorkedVia` and `prRollup`. An unknown
 * filter is refused. Answers the canonical view: only the filters that are
 * on, lists deduplicated and sorted, a member ID in lower case.
 */
export function validateDefaultView(input: { sort: unknown; filters: unknown }): BoardDefaultViewRecord {
  if (!(BOARD_SORTS as readonly unknown[]).includes(input.sort)) invalid("sort must be rank or updated");
  const raw = input.filters;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) invalid("filters must be an object");
  const given = raw as Record<string, unknown>;
  const unknownKey = Object.keys(given).find((key) => !FILTER_KEYS.has(key));
  if (unknownKey !== undefined) invalid(`A default view can't filter by ${unknownKey}`);
  const filters: BoardDefaultViewFilters = {};
  if (given.stateIds !== undefined) {
    const ids = list(given.stateIds, "stateIds");
    if (!ids.every((id) => typeof id === "string" && BOARD_STATE_ID_PATTERN.test(id))) invalid("Invalid state ID");
    const unique = [...new Set(ids as string[])].sort();
    if (unique.length > BOARD_STATES_MAX) invalid(`A default view names at most ${BOARD_STATES_MAX} states`);
    if (unique.length) filters.stateIds = unique;
  }
  if (given.priorities !== undefined) {
    const values = list(given.priorities, "priorities");
    if (!values.every((p) => (BOARD_PRIORITIES as readonly unknown[]).includes(p))) invalid("Unknown priority");
    const unique = [...new Set(values as BoardPriority[])].sort();
    if (unique.length) filters.priorities = unique;
  }
  if (given.assignee !== undefined) {
    const value = given.assignee;
    if (value !== "me" && value !== "unassigned" && !(typeof value === "string" && BOARD_MEMBER_ID_PATTERN.test(value))) {
      invalid("assignee must be me, unassigned or a member ID");
    }
    filters.assignee = (value as string).toLowerCase();
  }
  if (given.archived !== undefined && flag(given.archived, "archived")) filters.archived = true;
  if (given.lastWorkedVia !== undefined) {
    if (given.lastWorkedVia !== "session" && given.lastWorkedVia !== "token") invalid("lastWorkedVia must be session or token");
    filters.lastWorkedVia = given.lastWorkedVia;
  }
  if (given.awaitingInput !== undefined && flag(given.awaitingInput, "awaitingInput")) filters.awaitingInput = true;
  if (given.closedWithinDays !== undefined) {
    if (!(BOARD_CLOSED_WINDOWS as readonly unknown[]).includes(given.closedWithinDays)) {
      invalid(`closedWithinDays must be ${BOARD_CLOSED_WINDOWS.join(", ")}`);
    }
    filters.closedWithinDays = given.closedWithinDays as BoardClosedWindow;
  }
  if (given.prRollup !== undefined) {
    if (!(BOARD_PR_ROLLUP_FILTERS as readonly unknown[]).includes(given.prRollup)) {
      invalid("prRollup must be open, failing, awaiting_review or merged_open_issue");
    }
    filters.prRollup = given.prRollup as BoardPrRollupFilter;
  }
  return { sort: input.sort as BoardSort, filters };
}

/** The view without the states the board doesn't have: a default view
 *  that names a removed state drops that state. */
export function withBoardStates(view: BoardDefaultViewRecord, stateIds: ReadonlySet<string>): BoardDefaultViewRecord {
  const { stateIds: named, ...rest } = view.filters;
  const kept = (named ?? []).filter((id) => stateIds.has(id));
  return { sort: view.sort, filters: kept.length ? { ...rest, stateIds: kept } : rest };
}

/** A stored view as the board shows it: the default until one is saved
 *  (or when the stored value is unreadable), without removed states. */
export function readDefaultView(stored: unknown, stateIds: ReadonlySet<string>): BoardDefaultViewRecord {
  if (stored === null || typeof stored !== "object") return BOARD_DEFAULT_VIEW;
  const value = stored as { sort?: unknown; filters?: unknown };
  try {
    return withBoardStates(validateDefaultView({ sort: value.sort, filters: value.filters }), stateIds);
  } catch {
    return BOARD_DEFAULT_VIEW;
  }
}
