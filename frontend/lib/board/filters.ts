import {
  BOARD_CLOSED_WINDOWS,
  BOARD_MEMBER_ID_PATTERN,
  BOARD_TOKEN_WORK_AVAILABLE,
  BOARD_PRIORITIES,
  BOARD_SEARCH_MAX,
  BOARD_STATE_ID_PATTERN,
  BOARD_STATE_LABELS,
  BOARD_STATES_MAX,
  BOARD_PR_ROLLUP_FILTERS,
  type BoardClosedWindow,
  type BoardIssueQuery,
  type BoardPrRollupFilter,
  type BoardPriority,
} from "@filestor/shared/boards";
import { PR_ROLLUP_LABELS } from "./pull-requests";
import { stateIdName, type BoardColumnState } from "./states";

/** The Board list's filters, kept in the URL (docs/design/board-native-ui.md
 *  § Commands and states). They change visibility only, never the order. */
export interface BoardListFilters {
  /** Board states by ID (docs/design/board-custom-states.md). Seeded IDs
   *  are the category codes, so links from before custom states still
   *  name the same columns. */
  readonly stateIds: readonly string[];
  readonly priorities: readonly BoardPriority[];
  /** `me`, `unassigned`, a member id, or null for anyone. */
  readonly assignee: string | null;
  readonly archived: boolean;
  readonly q: string;
  /** How the issue was last worked (docs/design/board-work-tracking.md
   *  § 5.3); `token` only once agents can work on boards (I1). */
  readonly lastWorkedVia: "session" | "token" | null;
  /** Only issues with an open question. */
  readonly awaitingInput: boolean;
  /** `YYYY-MM-DD`: Done or Canceled since that UTC date. */
  readonly closedSince: string | null;
  /** Linked pull requests (§ 5.3). */
  readonly prRollup: BoardPrRollupFilter | null;
  readonly sort: "rank" | "updated";
}

export const DEFAULT_BOARD_FILTERS: BoardListFilters = {
  stateIds: [], priorities: [], assignee: null, archived: false, q: "",
  lastWorkedVia: null, awaitingInput: false, closedSince: null, prRollup: null, sort: "rank",
};

/** The filters the UI calls them (it never claims a token was an agent). */
export const LAST_WORKED_VIA_LABELS = { session: "Browser", token: "API & agents" } as const;

/** Category names, shared with the server's seeded board states. */
export { BOARD_STATE_LABELS };

export const BOARD_PRIORITY_LABELS: Record<BoardPriority, string> = {
  0: "None", 1: "Urgent", 2: "High", 3: "Medium", 4: "Low",
};

/** Marks a link whose view is Board order with no filters, so it isn't read
 *  as one that names no view (docs/design/board-custom-states.md § Default
 *  view): `view=custom`. */
export const VIEW_MARKER = { name: "view", value: "custom" } as const;
/** The view's parameters: the filters except search, and the sort. A link
 *  with any of them, or the marker, names its view; one with none shows the
 *  board's default view. */
const VIEW_PARAMS = ["state", "priority", "assignee", "archived", "lastWorkedVia", "awaitingInput", "closedSince", "prRollup", "sort"] as const;
/** Parameters this module owns; everything else (layout) is left alone. */
const FILTER_PARAMS = [...VIEW_PARAMS, "q", VIEW_MARKER.name] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real `YYYY-MM-DD` date (no month 13 or day 32), else null. */
export function validDate(value: string | null): string | null {
  if (!value || !DATE.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value) ? value : null;
}

/** `days` before `now`, as the UTC date `closedSince` takes. */
export function daysAgoDate(days: number, now: number = Date.now()): string {
  return new Date(now - days * 86_400_000).toISOString().slice(0, 10);
}

/** The Closed window ("last N days") a `closedSince` date names today, or
 *  null for no date or a date none of them names. */
export function closedWindow(closedSince: string | null, now: number = Date.now()): BoardClosedWindow | null {
  return BOARD_CLOSED_WINDOWS.find((days) => daysAgoDate(days, now) === closedSince) ?? null;
}
/** `me`, `unassigned` or a member ID: what the API accepts (FIX-66). */
function assigneeFilter(value: string | null): string | null {
  if (value === "me" || value === "unassigned") return value;
  return value && BOARD_MEMBER_ID_PATTERN.test(value) ? value.toLowerCase() : null;
}

function listParam(value: string | null): string[] {
  return value ? value.split(",") : [];
}

/** Reads filters from a URL, dropping anything the API would refuse, so a
 *  hand-edited or stale link still opens the board. Orders sets canonically
 *  so equal filters share one cache entry. `state` names state IDs: a
 *  well-formed ID the board doesn't have stays and matches nothing, as the
 *  API answers. */
export function parseBoardFilters(params: { get(name: string): string | null }): BoardListFilters {
  const stateIds = [...new Set(listParam(params.get("state")).filter((id) => BOARD_STATE_ID_PATTERN.test(id)))].sort().slice(0, BOARD_STATES_MAX);
  const priorityValues = listParam(params.get("priority"));
  const priorities = BOARD_PRIORITIES.filter((value) => priorityValues.includes(String(value)));
  const assignee = assigneeFilter(params.get("assignee"));
  const sort = params.get("sort") === "updated" ? "updated" : "rank";
  const via = params.get("lastWorkedVia");
  return {
    stateIds,
    priorities,
    assignee,
    archived: params.get("archived") === "true",
    q: (params.get("q") ?? "").slice(0, BOARD_SEARCH_MAX),
    // A `token` link before agents can work on boards is dropped (W-08).
    lastWorkedVia: via === "session" || (via === "token" && BOARD_TOKEN_WORK_AVAILABLE) ? via : null,
    awaitingInput: params.get("awaitingInput") === "true",
    closedSince: validDate(params.get("closedSince")),
    prRollup: (BOARD_PR_ROLLUP_FILTERS as readonly string[]).includes(params.get("prRollup") ?? "") ? params.get("prRollup") as BoardPrRollupFilter : null,
    sort,
  };
}

/** The URL query for `filters`, keeping `base`'s other parameters. */
export function boardFiltersSearch(filters: BoardListFilters, base: URLSearchParams): string {
  const params = new URLSearchParams(base);
  for (const name of FILTER_PARAMS) params.delete(name);
  if (filters.stateIds.length) params.set("state", filters.stateIds.join(","));
  if (filters.priorities.length) params.set("priority", filters.priorities.join(","));
  if (filters.assignee) params.set("assignee", filters.assignee);
  if (filters.archived) params.set("archived", "true");
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.lastWorkedVia) params.set("lastWorkedVia", filters.lastWorkedVia);
  if (filters.awaitingInput) params.set("awaitingInput", "true");
  if (filters.closedSince) params.set("closedSince", filters.closedSince);
  if (filters.prRollup) params.set("prRollup", filters.prRollup);
  if (filters.sort !== "rank") params.set("sort", filters.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Whether the link names its view (else it shows the board's default). */
export function namesView(params: { has(name: string): boolean }): boolean {
  return VIEW_PARAMS.some((name) => params.has(name)) || params.has(VIEW_MARKER.name);
}

/** The URL query naming the whole view `filters` shows, search included,
 *  keeping `base`'s other parameters: a view with nothing to write gets
 *  the marker, so the link still names it. */
export function boardViewSearch(filters: BoardListFilters, base: URLSearchParams): string {
  const params = new URLSearchParams(boardFiltersSearch(filters, base));
  if (!namesView(params)) params.set(VIEW_MARKER.name, VIEW_MARKER.value);
  return `?${params.toString()}`;
}

/** The URL query showing the board's default view: `base` without the
 *  view's parameters, keeping search and the layout. */
export function defaultViewSearch(base: URLSearchParams): string {
  const params = new URLSearchParams(base);
  for (const name of [...VIEW_PARAMS, VIEW_MARKER.name]) params.delete(name);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Whether any filter hides issues (the sort hides nothing). */
export function hasActiveFilters(filters: BoardListFilters): boolean {
  return filters.stateIds.length > 0 || filters.priorities.length > 0 || filters.assignee !== null
    || filters.archived || filters.q.trim() !== ""
    || filters.lastWorkedVia !== null || filters.awaitingInput || filters.closedSince !== null || filters.prRollup !== null;
}

/** Every filter cleared, keeping the sort (Clear all). */
export function clearedFilters(filters: BoardListFilters): BoardListFilters {
  return { ...DEFAULT_BOARD_FILTERS, sort: filters.sort };
}

export interface BoardFilterChip {
  readonly key: string;
  readonly label: string;
  readonly without: BoardListFilters;
}

/** The filter's state IDs in board order (the layout's), any the layout
 *  doesn't have after them. */
export function stateIdsInBoardOrder(stateIds: readonly string[], states: readonly BoardColumnState[] | null): string[] {
  if (!states) return [...stateIds];
  const known = states.map((state) => state.id).filter((id) => stateIds.includes(id));
  return [...known, ...stateIds.filter((id) => !known.includes(id))];
}

/** One removable chip per active filter, in menu order; Status chips name
 *  the board's states once its layout is loaded. */
export function activeFilterChips(filters: BoardListFilters, assigneeName: (memberId: string) => string, states: readonly BoardColumnState[] | null = null): BoardFilterChip[] {
  const chips: BoardFilterChip[] = [];
  if (filters.q.trim()) chips.push({ key: "q", label: `Search: ${filters.q.trim()}`, without: { ...filters, q: "" } });
  for (const id of stateIdsInBoardOrder(filters.stateIds, states)) {
    chips.push({ key: `state-${id}`, label: `Status: ${stateIdName(states, id)}`, without: { ...filters, stateIds: filters.stateIds.filter((s) => s !== id) } });
  }
  if (filters.assignee !== null) {
    const name = filters.assignee === "me" ? "Me" : filters.assignee === "unassigned" ? "Unassigned" : assigneeName(filters.assignee);
    chips.push({ key: "assignee", label: `Assignee: ${name}`, without: { ...filters, assignee: null } });
  }
  for (const priority of filters.priorities) {
    chips.push({ key: `priority-${priority}`, label: `Priority: ${BOARD_PRIORITY_LABELS[priority]}`, without: { ...filters, priorities: filters.priorities.filter((p) => p !== priority) } });
  }
  if (filters.lastWorkedVia) {
    chips.push({ key: "via", label: `Last worked via: ${LAST_WORKED_VIA_LABELS[filters.lastWorkedVia]}`, without: { ...filters, lastWorkedVia: null } });
  }
  if (filters.awaitingInput) chips.push({ key: "input", label: "Needs input", without: { ...filters, awaitingInput: false } });
  if (filters.closedSince) chips.push({ key: "closed", label: `Closed since ${filters.closedSince}`, without: { ...filters, closedSince: null } });
  if (filters.prRollup) chips.push({ key: "prs", label: `Pull requests: ${PR_ROLLUP_LABELS[filters.prRollup]}`, without: { ...filters, prRollup: null } });
  if (filters.archived) chips.push({ key: "archived", label: "Archived shown", without: { ...filters, archived: false } });
  return chips;
}

/** The API query for one page of `filters`. */
export function boardIssueQuery(filters: BoardListFilters, cursor: string | null): BoardIssueQuery {
  return {
    stateIds: filters.stateIds,
    priorities: filters.priorities,
    assignee: filters.assignee ?? undefined,
    archived: filters.archived || undefined,
    q: filters.q.trim() || undefined,
    lastWorkedVia: filters.lastWorkedVia ?? undefined,
    awaitingInput: filters.awaitingInput || undefined,
    closedSince: filters.closedSince ?? undefined,
    prRollup: filters.prRollup ?? undefined,
    sort: filters.sort,
    cursor: cursor ?? undefined,
  };
}
