"use client";

import { useId } from "react";
import { BOARD_CLOSED_WINDOWS, BOARD_PRIORITIES, BOARD_TOKEN_WORK_AVAILABLE, type BoardAssignee, type BoardPrRollupFilter } from "@filestor/shared/boards";
import { PR_ROLLUP_CHOICES, PR_ROLLUP_LABELS } from "@/lib/board/pull-requests";
import { BOARD_PRIORITY_LABELS, LAST_WORKED_VIA_LABELS, closedWindow, daysAgoDate, type BoardListFilters } from "@/lib/board/filters";
import type { BoardColumnState } from "@/lib/board/states";

/** Closed-since choices, as days back from today (shared with the server's
 *  default view, docs/design/board-custom-states.md). */
export const CLOSED_WINDOWS = BOARD_CLOSED_WINDOWS;

/** The Closed choice `filters` shows: any time, one of the windows, or a
 *  date none of them names (`custom`). */
export function closedChoice(filters: BoardListFilters): string {
  return filters.closedSince === null ? "any" : String(closedWindow(filters.closedSince) ?? "custom");
}

export function toggle<T>(values: readonly T[], value: T, on: boolean, order: readonly T[]): T[] {
  const next = on ? [...values, value] : values.filter((item) => item !== value);
  return order.filter((item) => next.includes(item));
}

/**
 * The toolbar's filters except search as native checkboxes and radios, one
 * group each (Status, Assignee, Priority, Last worked via, Closed, Pull
 * requests), then Needs input and Show archived. Each choice applies
 * through `set` as it changes. The Filters sheet below 768 px and Board
 * settings' Default view (docs/design/board-custom-states.md) both use it.
 */
export function BoardFilterFields({ filters, states, assignees, set }: {
  filters: BoardListFilters;
  /** The board's states; null while they load. */
  states: readonly BoardColumnState[] | null;
  assignees: readonly BoardAssignee[];
  set: (patch: Partial<BoardListFilters>) => void;
}) {
  // Radio groups are named per instance: two forms may be on one page.
  const name = useId();
  const closedValue = closedChoice(filters);
  const group = "flex flex-col gap-1 border-b border-border-subtle pb-3";
  const legend = "mb-1 text-control font-medium text-text-primary";
  const option = "flex min-h-11 items-center gap-2 text-control";
  return (
    <>
      <fieldset className={group}>
        <legend className={legend}>Status</legend>
        {states === null && <p className="text-control text-text-muted">Loading…</p>}
        {states?.map((state) => (
          <label key={state.id} className={option}>
            <input type="checkbox" checked={filters.stateIds.includes(state.id)}
              onChange={(event) => set({ stateIds: toggle(filters.stateIds, state.id, event.target.checked, states.map((s) => s.id)) })} />
            {state.name}
          </label>
        ))}
      </fieldset>
      <fieldset className={group}>
        <legend className={legend}>Assignee</legend>
        {[{ value: "any", label: "Anyone" }, { value: "me", label: "Me" }, { value: "unassigned", label: "Unassigned" },
          ...assignees.map((member) => ({ value: member.memberId, label: member.name }))].map((choice) => (
          <label key={choice.value} className={option}>
            <input type="radio" name={`${name}-assignee`} checked={(filters.assignee ?? "any") === choice.value}
              onChange={() => set({ assignee: choice.value === "any" ? null : choice.value })} />
            {choice.label}
          </label>
        ))}
      </fieldset>
      <fieldset className={group}>
        <legend className={legend}>Priority</legend>
        {BOARD_PRIORITIES.map((value) => (
          <label key={value} className={option}>
            <input type="checkbox" checked={filters.priorities.includes(value)} onChange={(event) => set({ priorities: toggle(filters.priorities, value, event.target.checked, BOARD_PRIORITIES) })} />
            {BOARD_PRIORITY_LABELS[value]}
          </label>
        ))}
      </fieldset>
      <fieldset className={group}>
        <legend className={legend}>Last worked via</legend>
        {[{ value: "any", label: "Any" }, { value: "session", label: LAST_WORKED_VIA_LABELS.session },
          ...(BOARD_TOKEN_WORK_AVAILABLE ? [{ value: "token", label: LAST_WORKED_VIA_LABELS.token }] : [])].map((choice) => (
          <label key={choice.value} className={option}>
            <input type="radio" name={`${name}-via`} checked={(filters.lastWorkedVia ?? "any") === choice.value}
              onChange={() => set({ lastWorkedVia: choice.value === "any" ? null : choice.value as "session" | "token" })} />
            {choice.label}
          </label>
        ))}
      </fieldset>
      <fieldset className={group}>
        <legend className={legend}>Closed</legend>
        {[{ value: "any", label: "Any time" }, ...CLOSED_WINDOWS.map((days) => ({ value: String(days), label: `Closed in the last ${days} days` })),
          ...(closedValue === "custom" ? [{ value: "custom", label: `Closed since ${filters.closedSince}` }] : [])].map((choice) => (
          <label key={choice.value} className={option}>
            <input type="radio" name={`${name}-closed`} checked={closedValue === choice.value}
              onChange={() => set({ closedSince: choice.value === "any" ? null : choice.value === "custom" ? filters.closedSince : daysAgoDate(Number(choice.value)) })} />
            {choice.label}
          </label>
        ))}
      </fieldset>
      <fieldset className={group}>
        <legend className={legend}>Pull requests</legend>
        {[{ value: "any", label: "Any" }, ...PR_ROLLUP_CHOICES.map((value) => ({ value, label: PR_ROLLUP_LABELS[value] }))].map((choice) => (
          <label key={choice.value} className={option}>
            <input type="radio" name={`${name}-prs`} checked={(filters.prRollup ?? "any") === choice.value}
              onChange={() => set({ prRollup: choice.value === "any" ? null : choice.value as BoardPrRollupFilter })} />
            {choice.label}
          </label>
        ))}
      </fieldset>
      <label className={option}>
        <input type="checkbox" checked={filters.awaitingInput} onChange={(event) => set({ awaitingInput: event.target.checked })} />
        Needs input
      </label>
      <label className={option}>
        <input type="checkbox" checked={filters.archived} onChange={(event) => set({ archived: event.target.checked })} />
        Show archived
      </label>
    </>
  );
}
