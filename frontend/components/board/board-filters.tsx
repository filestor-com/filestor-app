"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { BOARD_PRIORITIES, BOARD_SEARCH_MAX, BOARD_TOKEN_WORK_AVAILABLE, type BoardAssignee, type BoardPrRollupFilter } from "@filestor/shared/boards";
import { PR_ROLLUP_CHOICES, PR_ROLLUP_LABELS } from "@/lib/board/pull-requests";
import {
  BOARD_PRIORITY_LABELS, LAST_WORKED_VIA_LABELS, activeFilterChips, clearedFilters, daysAgoDate, hasActiveFilters,
  type BoardListFilters,
} from "@/lib/board/filters";
import type { BoardColumnState } from "@/lib/board/states";
import { Button } from "@/components/ui/button";
import { Menu, MenuCheckboxItem, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuSub } from "@/components/ui/menu";
import { cx, fieldClasses, focusRing } from "@/components/ui/styles";
import { Dialog } from "@/components/ui/dialog";
import { useMediaQuery } from "@/lib/use-media-query";
import { BoardFilterFields, CLOSED_WINDOWS, closedChoice, toggle } from "./board-filter-fields";

const SEARCH_DELAY_MS = 300;

/**
 * The Board toolbar (docs/design/board-native-ui.md § Commands;
 * docs/design/board-work-tracking.md § 6): search, one **Filters** menu
 * (Status, Assignee, Priority, Last worked via, Closed, Needs input, Show
 * archived), the sort, and a removable chip per active filter with Clear
 * all. Every choice goes to the URL through `onChange`; filters change
 * visibility, never the order. Last worked via offers "API & agents" only
 * once agents can work on boards (I1). Status lists the board's states
 * in board order (docs/design/board-custom-states.md), by ID.
 * **Reset to default** shows while the page gives `onResetToDefault`: the
 * view differs from the board's default view.
 *
 * One row (docs/design/board-toolbar-one-row.md): the page's `leading`
 * control (List | Board) on the left; search, Filters, Sort and the page's
 * `trailing` control (Activity) on the right, wrapping as a group.
 */
export function BoardFilters({ filters, states, assignees, onChange, onResetToDefault, leading, trailing }: {
  filters: BoardListFilters;
  /** The board's states; null while they load. */
  states: readonly BoardColumnState[] | null;
  assignees: readonly BoardAssignee[];
  onChange: (next: BoardListFilters) => void;
  /** Returns to the board's default view; absent while the view is the default. */
  onResetToDefault?: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  const [query, setQuery] = useState(filters.q);
  const searchHelpId = useId();
  const latest = useRef({ filters, onChange });
  latest.current = { filters, onChange };

  // A URL change made elsewhere (Back, Clear all) replaces the text.
  useEffect(() => { setQuery(filters.q); }, [filters.q]);
  useEffect(() => {
    if (query === latest.current.filters.q) return;
    const timer = setTimeout(() => latest.current.onChange({ ...latest.current.filters, q: query }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const set = (patch: Partial<BoardListFilters>) => onChange({ ...filters, ...patch });
  const memberName = (memberId: string) => assignees.find((member) => member.memberId === memberId)?.name ?? "Member";
  const chips = activeFilterChips(filters, memberName, states);
  const stateOrder = (states ?? []).map((state) => state.id);
  const menuCount = chips.filter((chip) => chip.key !== "q").length;
  // Below 768 px the Filters menu opens as a sheet (board-work-tracking § 6).
  const narrow = useMediaQuery("(max-width: 767px)");
  const [sheetOpen, setSheetOpen] = useState(false);
  const closedValue = closedChoice(filters);
  const active = hasActiveFilters(filters);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {leading}
        {/* Content-sized basis (flex-auto, not flex-1): the group wraps below
            the toggle as a unit when it doesn't fit beside it. */}
        <div className="flex min-w-0 flex-auto flex-wrap items-center justify-end gap-2">
          <div className="flex min-w-0 flex-auto flex-wrap items-center justify-end gap-2" role="group" aria-label="Filters">
            <div className="relative min-w-0 grow basis-48 sm:max-w-64">
              <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                type="search"
                aria-label="Search issues"
                aria-describedby={searchHelpId}
                placeholder="Search…"
                value={query}
                maxLength={BOARD_SEARCH_MAX}
                onChange={(event) => setQuery(event.target.value)}
                className={cx(fieldClasses, "h-8 w-full pl-8")}
              />
              <span id={searchHelpId} className="sr-only">
                Matches an issue key, part of a title in any language, or whole words in titles and descriptions.
              </span>
            </div>
            {narrow ? (
              <Button size="sm" onClick={() => setSheetOpen(true)}>
                <SlidersHorizontal size={14} aria-hidden="true" />
                {menuCount ? `Filters · ${menuCount}` : "Filters"}
              </Button>
            ) : (
            <Menu trigger={(
              <Button size="sm">
                <SlidersHorizontal size={14} aria-hidden="true" />
                {menuCount ? `Filters · ${menuCount}` : "Filters"}
                <ChevronDown size={14} aria-hidden="true" />
              </Button>
            )}>
              <MenuSub label={filters.stateIds.length ? `Status · ${filters.stateIds.length}` : "Status"}>
                {states === null && <MenuItem disabled>Loading…</MenuItem>}
                {states?.map((state) => (
                  <MenuCheckboxItem key={state.id} checked={filters.stateIds.includes(state.id)}
                    onCheckedChange={(on) => set({ stateIds: toggle(filters.stateIds, state.id, on, stateOrder) })}>
                    {state.name}
                  </MenuCheckboxItem>
                ))}
              </MenuSub>
              <MenuSub label={filters.assignee === null ? "Assignee" : "Assignee · 1"}>
                <MenuRadioGroup aria-label="Assignee" value={filters.assignee ?? "any"}
                  onValueChange={(value) => set({ assignee: value === "any" ? null : value })}>
                  <MenuRadioItem value="any">Anyone</MenuRadioItem>
                  <MenuRadioItem value="me">Me</MenuRadioItem>
                  <MenuRadioItem value="unassigned">Unassigned</MenuRadioItem>
                  {assignees.map((member) => <MenuRadioItem key={member.memberId} value={member.memberId}>{member.name}</MenuRadioItem>)}
                </MenuRadioGroup>
              </MenuSub>
              <MenuSub label={filters.priorities.length ? `Priority · ${filters.priorities.length}` : "Priority"}>
                {BOARD_PRIORITIES.map((value) => (
                  <MenuCheckboxItem key={value} checked={filters.priorities.includes(value)}
                    onCheckedChange={(on) => set({ priorities: toggle(filters.priorities, value, on, BOARD_PRIORITIES) })}>
                    {BOARD_PRIORITY_LABELS[value]}
                  </MenuCheckboxItem>
                ))}
              </MenuSub>
              <MenuSub label={filters.lastWorkedVia ? "Last worked via · 1" : "Last worked via"}>
                <MenuRadioGroup aria-label="Last worked via" value={filters.lastWorkedVia ?? "any"}
                  onValueChange={(value) => set({ lastWorkedVia: value === "any" ? null : value as "session" | "token" })}>
                  <MenuRadioItem value="any">Any</MenuRadioItem>
                  <MenuRadioItem value="session">{LAST_WORKED_VIA_LABELS.session}</MenuRadioItem>
                  {/* W-08: only the agent option waits for I1. */}
                  {BOARD_TOKEN_WORK_AVAILABLE && <MenuRadioItem value="token">{LAST_WORKED_VIA_LABELS.token}</MenuRadioItem>}
                </MenuRadioGroup>
              </MenuSub>
              <MenuSub label={filters.closedSince ? "Closed · 1" : "Closed"}>
                <MenuRadioGroup aria-label="Closed" value={closedValue}
                  onValueChange={(value) => set({ closedSince: value === "any" ? null : value === "custom" ? filters.closedSince : daysAgoDate(Number(value)) })}>
                  <MenuRadioItem value="any">Any time</MenuRadioItem>
                  {CLOSED_WINDOWS.map((days) => <MenuRadioItem key={days} value={String(days)}>Closed in the last {days} days</MenuRadioItem>)}
                  {closedValue === "custom" && <MenuRadioItem value="custom">Closed since {filters.closedSince}</MenuRadioItem>}
                </MenuRadioGroup>
              </MenuSub>
              <MenuSub label={filters.prRollup ? "Pull requests · 1" : "Pull requests"}>
                <MenuRadioGroup aria-label="Pull requests" value={filters.prRollup ?? "any"}
                  onValueChange={(value) => set({ prRollup: value === "any" ? null : value as BoardPrRollupFilter })}>
                  <MenuRadioItem value="any">Any</MenuRadioItem>
                  {PR_ROLLUP_CHOICES.map((value) => <MenuRadioItem key={value} value={value}>{PR_ROLLUP_LABELS[value]}</MenuRadioItem>)}
                </MenuRadioGroup>
              </MenuSub>
              <MenuSeparator />
              <MenuCheckboxItem checked={filters.awaitingInput} onCheckedChange={(awaitingInput) => set({ awaitingInput })}>Needs input</MenuCheckboxItem>
              <MenuCheckboxItem checked={filters.archived} onCheckedChange={(archived) => set({ archived })}>Show archived</MenuCheckboxItem>
            </Menu>
            )}
            <Menu trigger={(
              <Button size="sm">{filters.sort === "rank" ? "Sort · Board order" : "Sort · Recently updated"} <ChevronDown size={14} aria-hidden="true" /></Button>
            )}>
              <MenuRadioGroup aria-label="Sort" value={filters.sort} onValueChange={(value) => set({ sort: value as BoardListFilters["sort"] })}>
                <MenuRadioItem value="rank">Board order</MenuRadioItem>
                <MenuRadioItem value="updated">Recently updated</MenuRadioItem>
              </MenuRadioGroup>
            </Menu>
          </div>
          {trailing}
        </div>
      </div>
      {sheetOpen && narrow && (
        <FiltersSheet filters={filters} states={states} assignees={assignees} set={set} onClear={() => onChange(clearedFilters(filters))} onClose={() => setSheetOpen(false)} />
      )}
      {(active || onResetToDefault) && (
        <ul aria-label="Active filters" className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <li key={chip.key}>
              <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-bg-secondary py-0.5 pl-2.5 pr-1 text-meta text-text-secondary">
                {chip.label}
                <button type="button" aria-label={`Remove ${chip.label}`} onClick={() => onChange(chip.without)}
                  className={cx("inline-flex size-5 items-center justify-center rounded-full hover:bg-bg-hover max-md:size-7", focusRing)}>
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
          {active && (
            <li>
              <Button size="sm" variant="ghost" onClick={() => onChange(clearedFilters(filters))}>Clear all</Button>
            </li>
          )}
          {onResetToDefault && (
            <li>
              <Button size="sm" variant="ghost" onClick={onResetToDefault}>Reset to default</Button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** The Filters menu as a full-width sheet below 768 px: the same choices as
 *  native checkboxes and radios, applied as they change. */
function FiltersSheet({ filters, states, assignees, set, onClear, onClose }: {
  filters: BoardListFilters;
  states: readonly BoardColumnState[] | null;
  assignees: readonly BoardAssignee[];
  set: (patch: Partial<BoardListFilters>) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onClose={onClose} title="Filters" restoreFocus containKeys className="w-full max-w-full">
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-auto">
        <BoardFilterFields filters={filters} states={states} assignees={assignees} set={set} />
      </div>
      <div className="mt-3 flex justify-between gap-2 border-t border-border-subtle pt-3">
        <Button variant="ghost" onClick={onClear}>Clear all</Button>
        <Button variant="primary" onClick={onClose}>Done</Button>
      </div>
    </Dialog>
  );
}

