// A board's default view on its page (docs/design/board-custom-states.md §
// Default view): what a link that names no view shows, and how the page's
// filters compare with it. Pure; search is never part of a view. A default's
// Closed filter is a rolling window (`closedWithinDays`), resolved to a date
// whenever the view is applied.
import type { BoardDefaultView, BoardDefaultViewFilters } from "@filestor/shared/boards";
import { DEFAULT_BOARD_FILTERS, boardFiltersSearch, closedWindow, daysAgoDate, namesView, parseBoardFilters, type BoardListFilters } from "./filters";

/** A board's default view until a manager sets one: Board order, no filters. */
export const BUILT_IN_DEFAULT_VIEW: BoardDefaultView = { sort: "rank", filters: {} };

/** The page's filters for a default view, with no search and its Closed
 *  window as of `now`. They pass the link parser, so they are what a link
 *  naming the same view shows. */
export function defaultViewFilters(view: BoardDefaultView, now: number = Date.now()): BoardListFilters {
  const f = view.filters;
  const filters: BoardListFilters = {
    ...DEFAULT_BOARD_FILTERS,
    stateIds: f.stateIds ?? [],
    priorities: f.priorities ?? [],
    assignee: f.assignee ?? null,
    archived: f.archived === true,
    lastWorkedVia: f.lastWorkedVia ?? null,
    awaitingInput: f.awaitingInput === true,
    closedSince: f.closedWithinDays ? daysAgoDate(f.closedWithinDays, now) : null,
    prRollup: f.prRollup ?? null,
    sort: view.sort,
  };
  return parseBoardFilters(new URLSearchParams(boardFiltersSearch(filters, new URLSearchParams())));
}

/**
 * The default view the page's filters show (their search left out): only
 * the filters that are on, as the server stores it. A Closed date that one
 * of the windows names today becomes that window; any other date can't be
 * part of a default view and is left out (`droppedClosedSince`).
 */
export function toDefaultView(filters: BoardListFilters, now: number = Date.now()): BoardDefaultView & { droppedClosedSince: boolean } {
  const f: BoardDefaultViewFilters = {};
  if (filters.stateIds.length) f.stateIds = [...filters.stateIds];
  if (filters.priorities.length) f.priorities = [...filters.priorities];
  if (filters.assignee !== null) f.assignee = filters.assignee;
  if (filters.archived) f.archived = true;
  if (filters.lastWorkedVia !== null) f.lastWorkedVia = filters.lastWorkedVia;
  if (filters.awaitingInput) f.awaitingInput = true;
  const window = closedWindow(filters.closedSince, now);
  if (window !== null) f.closedWithinDays = window;
  if (filters.prRollup !== null) f.prRollup = filters.prRollup;
  return { sort: filters.sort, filters: f, droppedClosedSince: filters.closedSince !== null && window === null };
}

/** Whether two sets of filters show the same view, search aside: Closed
 *  compares the dates (a default's window as resolved), lists as sets. */
export function sameView(a: BoardListFilters, b: BoardListFilters): boolean {
  const key = (filters: BoardListFilters) => JSON.stringify([
    [...filters.stateIds].sort(), [...filters.priorities].sort(), filters.assignee, filters.archived, filters.lastWorkedVia,
    filters.awaitingInput, filters.closedSince, filters.prRollup, filters.sort,
  ]);
  return key(a) === key(b);
}

/**
 * The filters a link shows: the ones it names, or, when it names no view,
 * the board's default view with the link's search. Null while the default
 * isn't known yet (`defaultView` null), so nothing is read unfiltered first.
 */
export function linkFilters(params: URLSearchParams, defaultView: BoardDefaultView | null): BoardListFilters | null {
  const named = parseBoardFilters(params);
  if (namesView(params)) return named;
  return defaultView ? { ...defaultViewFilters(defaultView), q: named.q } : null;
}
