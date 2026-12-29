import { BOARD_TOKEN_WORK_AVAILABLE, boardClientDisplayName, type BoardFeedItem, type BoardIssue } from "@filestor/shared/boards";
import { formatTimeAgo } from "@/lib/format";
import type { BoardListFilters } from "./filters";
import type { BoardColumnState } from "./states";

/**
 * The card's work line (docs/design/board-work-tracking.md § 6): "Last
 * change: <member> via <client> · <time>" when the last work came through an
 * API token. The client is the allowlisted display name ("API" otherwise);
 * nothing renders before agents can work on boards (I1, W-08). The last
 * worker never replaces the assignee.
 */
export function cardWorkLine(issue: BoardIssue, now: number = Date.now()): string | null {
  const work = issue.lastWork;
  if (!BOARD_TOKEN_WORK_AVAILABLE || !work || work.origin !== "token") return null;
  const who = work.by?.name ?? "A former member";
  return `Last change: ${who} via ${boardClientDisplayName(work.client) ?? "API"} · ${formatTimeAgo(work.at, now)}`;
}

export type WorkCount = "inProgressLastViaToken" | "awaitingInput";
/** The pull request group's counts (P3b). */
export type PrCount = "withOpenPrs" | "withFailingChecks";

/**
 * The filters a summary count applies (board-work-tracking § 5.2): the base
 * filters stay, the count-defining ones are replaced by the count's own,
 * and the In progress count's states (every state in that category,
 * docs/design/board-custom-states.md) intersect the base states. Null when
 * the intersection is empty (that count is 0 and not clickable), or while
 * the board's states aren't loaded.
 */
export function workCountFilters(count: WorkCount | PrCount, filters: BoardListFilters, states: readonly BoardColumnState[] | null): BoardListFilters | null {
  const base = { ...filters, lastWorkedVia: null, awaitingInput: false, prRollup: null };
  if (count === "awaitingInput") return { ...base, awaitingInput: true };
  if (count === "withOpenPrs") return { ...base, prRollup: "open" };
  if (count === "withFailingChecks") return { ...base, prRollup: "failing" };
  if (!states) return null;
  const inProgress = states.filter((state) => state.category === "in_progress" && (filters.stateIds.length === 0 || filters.stateIds.includes(state.id)));
  if (inProgress.length === 0) return null;
  return { ...base, stateIds: inProgress.map((state) => state.id), lastWorkedVia: "token" };
}

/** Who an activity row names: the member, "GitHub" for a row GitHub sync
 *  wrote (it never has an actor), or "A former member" when the actor left. */
export function activityActorName(row: Pick<BoardFeedItem, "actor" | "origin">): string {
  return row.actor?.name ?? (row.origin === "github_sync" ? "GitHub" : "A former member");
}

const FEED_FIELD_LABELS: Record<string, string> = {
  linkedTickets: "linked issues",
  title: "title", description: "description", state: "status", priority: "priority", assignee: "assignee",
  assigneeMemberId: "assignee", dueDate: "due date", due_date: "due date",
};

/** What a board activity row says, before its issue key: content-free,
 *  never the values before or after. */
export function feedText(item: BoardFeedItem): string {
  const who = activityActorName(item);
  switch (item.action) {
    case "created": return `${who} created`;
    case "fields_updated": {
      const fields = [...new Set(item.fields.map((field) => FEED_FIELD_LABELS[field] ?? field))];
      return `${who} changed ${fields.length ? fields.join(", ") : "details"} on`;
    }
    case "moved": return `${who} moved`;
    case "archived": return `${who} archived`;
    case "restored": return `${who} restored`;
    case "comment_created": return `${who} commented on`;
    case "comment_updated": return `${who} edited a comment on`;
    case "comment_redacted": return `${who} removed a comment on`;
    case "question_answered": return `${who} marked the question answered on`;
    case "source_closed": return "The GitHub issue was closed for";
    case "source_reopened": return "The GitHub issue was reopened for";
    case "pr_linked": return "A pull request was linked to";
    case "pr_unlinked": return "A pull request was unlinked from";
    case "pr_state_changed": return "A linked pull request changed state on";
    case "pr_checks_failing": return "Checks started failing for";
    case "pr_checks_recovered": return "Checks recovered for";
    case "pr_hidden": return `${who} hid a pull request on`;
  }
}

/** The row's origin note: "browser", "sync", or the allowlisted client for
 *  token work (only once agents can work on boards). */
export function feedOrigin(item: BoardFeedItem): string {
  if (item.origin === "github_sync") return "sync";
  if (item.origin === "token") return BOARD_TOKEN_WORK_AVAILABLE ? `via ${item.client ?? "API"}` : "";
  return "browser";
}
