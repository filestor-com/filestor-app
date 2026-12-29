"use client";

import { BOARD_TOKEN_WORK_AVAILABLE } from "@filestor/shared/boards";
import type { BoardListFilters } from "@/lib/board/filters";
import type { BoardColumnState } from "@/lib/board/states";
import { workCountFilters, type PrCount, type WorkCount } from "@/lib/board/work";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { cx, focusRing } from "@/components/ui/styles";
import type { WorkSummaryModel } from "./use-board-work-summary";

const COUNT_LABELS: Record<WorkCount | PrCount, string> = {
  inProgressLastViaToken: "In progress · last via API & agents",
  awaitingInput: "Needs input",
  withOpenPrs: "With open PRs",
  withFailingChecks: "Failing checks",
};
const PR_COUNTS: PrCount[] = ["withOpenPrs", "withFailingChecks"];
/** Every tile is one fixed width, the board columns' width, so the strip lines
 *  up with the columns below it and doesn't change with its labels (FIX-30);
 *  full width below 768 px, like the one column shown there. */
const TILE_WIDTH = "w-72 shrink-0 max-md:w-full";

/** One count's value: loading, failed (never shown as 0) or known. */
type CountValue = { kind: "loading" } | { kind: "error" } | { kind: "ok"; value: number };

/**
 * The work summary strip (docs/design/board-work-tracking.md § 5.2, § 6;
 * Canvas: AgentData 1–6). Each count applies its filter within the other
 * filters; 0 isn't clickable. Loading keeps placeholder sizes; a failed
 * group shows "—" with Retry, never 0, and the work and pull request groups
 * fail independently. The agent count shows only once agents can work on
 * boards (W-08); the pull request counts show only on a board with a GitHub
 * binding.
 */
export function BoardWorkStrip({ model, filters, states, onApply }: {
  model: WorkSummaryModel;
  filters: BoardListFilters;
  /** The board's states, which the In progress count filters by. */
  states: readonly BoardColumnState[] | null;
  onApply: (next: BoardListFilters) => void;
}) {
  const workCounts: WorkCount[] = BOARD_TOKEN_WORK_AVAILABLE ? ["inProgressLastViaToken", "awaitingInput"] : ["awaitingInput"];
  if (model.status === "error") {
    return (
      <ErrorBanner tone="info">
        <span role="status">Counts unavailable right now. Issues below are up to date.</span>{" "}
        <Button size="sm" onClick={model.retry}>Retry</Button>
      </ErrorBanner>
    );
  }
  const work = model.summary?.work ?? null;
  const prs = model.summary?.pullRequests ?? null;
  const workValue = (count: WorkCount): CountValue => (work === null ? { kind: "loading" } : work.status === "error" ? { kind: "error" } : { kind: "ok", value: work[count] });
  const prValue = (count: PrCount): CountValue => (prs === null ? { kind: "loading" } : prs.status === "ok" ? { kind: "ok", value: prs[count] } : { kind: "error" });
  const showPrs = prs !== null && prs.status !== "not_applicable";
  return (
    <div className="flex flex-col gap-1">
      <ul aria-label="Work summary" aria-busy={model.status === "loading"} className="flex flex-wrap gap-3">
        {workCounts.map((count) => <CountTile key={count} count={count} value={workValue(count)} filters={filters} states={states} onApply={onApply} />)}
        {showPrs && PR_COUNTS.map((count) => <CountTile key={count} count={count} value={prValue(count)} filters={filters} states={states} onApply={onApply} />)}
      </ul>
      {work?.status === "error" && (
        <p className="flex items-center gap-2 text-meta text-text-muted">
          Work counts couldn&apos;t load. <Button size="sm" onClick={model.retry}>Retry</Button>
        </p>
      )}
      {prs?.status === "error" && (
        <p className="flex items-center gap-2 text-meta text-text-muted">
          Pull request counts couldn&apos;t load. <Button size="sm" onClick={model.retry}>Retry</Button>
        </p>
      )}
    </div>
  );
}

function CountTile({ count, value, filters, states, onApply }: {
  count: WorkCount | PrCount;
  value: CountValue;
  filters: BoardListFilters;
  states: readonly BoardColumnState[] | null;
  onApply: (next: BoardListFilters) => void;
}) {
  const label = COUNT_LABELS[count];
  const box = "flex flex-col gap-1 rounded-[var(--radius-panel)] border border-border-subtle px-3 py-2";
  if (value.kind === "loading") {
    return (
      <li className={cx(box, TILE_WIDTH)}>
        <span className="h-5 w-6 animate-pulse rounded bg-bg-hover" aria-hidden="true" />
        <span className="text-meta text-text-muted">{label}</span>
      </li>
    );
  }
  if (value.kind === "error") {
    return (
      <li aria-label={`${label}: unavailable`} className={cx(box, TILE_WIDTH)}>
        <span className="text-h2 text-text-muted" aria-hidden="true">—</span>
        <span className="text-meta text-text-muted">{label}</span>
      </li>
    );
  }
  const next = workCountFilters(count, filters, states);
  const warn = (count === "awaitingInput" || count === "withFailingChecks") && value.value > 0;
  const content = (
    <>
      <span className={cx("text-h2", warn ? (count === "withFailingChecks" ? "text-danger" : "text-warning") : "text-text-primary")}>{value.value}</span>
      <span className="text-meta text-text-muted">{label}</span>
    </>
  );
  return (
    <li className={TILE_WIDTH}>
      {value.value > 0 && next ? (
        <button type="button" onClick={() => onApply(next)} aria-label={`${label}: ${value.value}. Show these issues`}
          className={cx(box, "w-full items-start text-left hover:bg-bg-hover", focusRing)}>
          {content}
        </button>
      ) : (
        <div className={cx(box, "w-full")}>{content}</div>
      )}
    </li>
  );
}
