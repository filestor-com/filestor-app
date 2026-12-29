import type { BoardIssuePullRequests } from "@filestor/shared/board-github";
import { BOARD_PR_ROLLUP_FILTERS, type BoardPrRollupFilter } from "@filestor/shared/boards";

/** “3 PRs · 1 merged, 1 open, 1 draft”: an issue's linked pull requests in
 *  one line (docs/design/board-work-tracking.md § 6). */
export function pullRequestRollupText(rollup: BoardIssuePullRequests): string {
  const parts = ([["open", rollup.open], ["draft", rollup.draft], ["merged", rollup.merged], ["closed", rollup.closed]] as const)
    .filter(([, n]) => n > 0).map(([label, n]) => `${n} ${label}`);
  return `${rollup.total} ${rollup.total === 1 ? "PR" : "PRs"}${parts.length ? ` · ${parts.join(", ")}` : ""}`;
}

/** The Pull requests filter's choices (§ 5.3). */
export const PR_ROLLUP_LABELS: Record<BoardPrRollupFilter, string> = {
  open: "Open or draft",
  failing: "Failing checks",
  awaiting_review: "Awaiting review",
  merged_open_issue: "Merged, issue still open",
};

/** The choices the filter menus offer. `merged_open_issue` matched only
 *  imported GitHub copies, so since imports were removed it matches nothing:
 *  a link that still names it keeps working, but the menus don't offer it
 *  (docs/design/board-github-imports-removed.md, PR 5a). */
export const PR_ROLLUP_CHOICES: readonly BoardPrRollupFilter[] = BOARD_PR_ROLLUP_FILTERS.filter((value) => value !== "merged_open_issue");
