// Linked pull request rules (docs/design/board-work-tracking.md § 3.2,
// § 3.4, § 3.5, § 3.8b). Pure: state, merge-state and length closing, URL
// acceptance, the reviewer rollup and the checks rollup over everything
// retrieved, and which rows are kept for display.
import type { GitHubCheckRun, GitHubCommitStatus, GitHubPullRequest, GitHubReview, GitHubUserRef } from "./board-github-ports";

export type PrState = "draft" | "open" | "merged" | "closed";
export type FamilyCoverage = "complete" | "partial" | "denied";

export function prState(pr: Pick<GitHubPullRequest, "state" | "draft" | "mergedAt">): PrState {
  if (pr.mergedAt !== null) return "merged";
  if (pr.state === "closed") return "closed";
  return pr.draft ? "draft" : "open";
}

const MERGEABLE = new Set(["clean", "blocked", "behind", "dirty", "unstable", "has_hooks", "draft", "unknown"]);
export type MergeableState = "clean" | "blocked" | "behind" | "dirty" | "unstable" | "has_hooks" | "draft" | "unknown";

/** GitHub's hint, closed into the stored set; anything else is unknown. */
export function mergeableState(raw: string | null): MergeableState {
  return raw !== null && MERGEABLE.has(raw) ? raw as MergeableState : "unknown";
}

/** At most `max` characters (by code point), ending in `…` when cut. */
export function cut(value: string, max: number): { value: string; truncated: boolean } {
  const chars = Array.from(value);
  if (chars.length <= max) return { value, truncated: false };
  return { value: `${chars.slice(0, max - 1).join("")}…`, truncated: true };
}

/** A check or status link: kept only as an https URL of at most 2,048 characters. */
export function httpsUrl(raw: string | null): string | null {
  if (raw === null || raw.length > 2_048) return null;
  try {
    return new URL(raw).protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}

// --- Reviews (§ 3.4) ---------------------------------------------------------

export type ReviewerState = "approved" | "changes_requested" | "dismissed" | "requested";
export interface ReviewerRow {
  key: string;
  login: string;
  state: ReviewerState;
  previousState: Exclude<ReviewerState, "requested"> | null;
  submittedAt: Date | null;
}
export interface ReviewRollup {
  rows: ReviewerRow[];
  approvals: number;
  changesRequested: number;
  pendingRequests: number;
  truncated: boolean;
}

const DECISIONS: Record<string, Exclude<ReviewerState, "requested">> = {
  APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", DISMISSED: "dismissed",
};
export const REVIEWER_ROWS = 50;

/**
 * Each user's latest decisive review (APPROVED, CHANGES_REQUESTED,
 * DISMISSED; COMMENTED never sets state and PENDING drafts are ignored); a
 * user currently requested is `requested`, keeping their last decision; a
 * requested team is `requested`. Counts cover every retrieved reviewer;
 * at most 50 rows are kept, requested and changes-requested first.
 */
export function reviewRollup(reviews: readonly GitHubReview[], requestedReviewers: readonly GitHubUserRef[], requestedTeams: ReadonlyArray<{ slug: string }>): ReviewRollup {
  const latest = new Map<number, { login: string; state: Exclude<ReviewerState, "requested">; submittedAt: Date | null }>();
  // GitHub lists reviews chronologically; order by submission to be sure.
  const ordered = [...reviews].sort((a, b) => (a.submittedAt?.getTime() ?? 0) - (b.submittedAt?.getTime() ?? 0));
  for (const review of ordered) {
    const decision = DECISIONS[review.state];
    if (!decision || !review.author) continue;
    latest.set(review.author.id, { login: review.author.login, state: decision, submittedAt: review.submittedAt });
  }
  const rows = new Map<string, ReviewerRow>();
  for (const [id, last] of latest) {
    rows.set(`user:${id}`, { key: `user:${id}`, login: last.login, state: last.state, previousState: null, submittedAt: last.submittedAt });
  }
  for (const user of requestedReviewers) {
    const before = latest.get(user.id);
    rows.set(`user:${user.id}`, { key: `user:${user.id}`, login: user.login, state: "requested", previousState: before?.state ?? null, submittedAt: before?.submittedAt ?? null });
  }
  for (const team of requestedTeams) {
    rows.set(`team:${team.slug}`, { key: `team:${team.slug}`, login: team.slug, state: "requested", previousState: null, submittedAt: null });
  }
  const all = [...rows.values()];
  const rank = (row: ReviewerRow) => (row.state === "requested" ? 0 : row.state === "changes_requested" ? 1 : 2);
  const kept = [...all].sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key)).slice(0, REVIEWER_ROWS);
  return {
    rows: kept,
    approvals: all.filter((row) => row.state === "approved").length,
    changesRequested: all.filter((row) => row.state === "changes_requested").length,
    pendingRequests: all.filter((row) => row.state === "requested").length,
    truncated: all.length > REVIEWER_ROWS,
  };
}

// --- Checks (§ 3.5) ---------------------------------------------------------

export type ChecksRollup = "none" | "passing" | "pending" | "failing" | "unknown";
export interface CheckRow {
  key: string;
  name: string;
  appSlug: string | null;
  status: string;
  conclusion: string | null;
  detailsUrl: string | null;
  completedAt: Date | null;
}
export interface ChecksSummary {
  rollup: ChecksRollup;
  /** Runs and statuses retrieved (the rollup's population). */
  total: number;
  failing: number;
  rows: CheckRow[];
  truncated: boolean;
  /** A stored check name was cut (recorded as `check_name`). */
  namesTruncated: boolean;
}

const FAILED_RUN = new Set(["failure", "timed_out", "cancelled", "action_required"]);
const FAILED_STATUS = new Set(["failure", "error"]);
const PASSED_RUN = new Set(["success", "neutral", "skipped"]);
export const CHECK_RUN_ROWS = 100;
export const STATUS_ROWS = 50;
export const CHECK_NAME_MAX = 255;

const runFailed = (run: GitHubCheckRun) => run.conclusion !== null && FAILED_RUN.has(run.conclusion);
const runPending = (run: GitHubCheckRun) => run.status !== "completed";
const statusFailed = (status: GitHubCommitStatus) => FAILED_STATUS.has(status.state);
const statusPending = (status: GitHubCommitStatus) => status.state === "pending";

/**
 * The rollup over every retrieved run and status, first match wins:
 * an observed failure; then either family incomplete → unknown; nothing →
 * none; anything still running → pending; a conclusion that isn't success,
 * neutral or skipped → unknown; otherwise passing. Storage keeps up to 100
 * runs and 50 statuses, failing first, then pending; it never changes the
 * rollup. `totals` are GitHub's reported counts, for truncation.
 */
export function checksSummary(runs: readonly GitHubCheckRun[], statuses: readonly GitHubCommitStatus[],
  coverage: { checks: FamilyCoverage; statuses: FamilyCoverage }, totals: { runs: number; statuses: number }): ChecksSummary {
  const failing = runs.filter(runFailed).length + statuses.filter(statusFailed).length;
  let rollup: ChecksRollup;
  if (failing > 0) rollup = "failing";
  else if (coverage.checks !== "complete" || coverage.statuses !== "complete") rollup = "unknown";
  else if (runs.length === 0 && statuses.length === 0) rollup = "none";
  else if (runs.some(runPending) || statuses.some(statusPending)) rollup = "pending";
  else if (runs.some((run) => run.conclusion === null || !PASSED_RUN.has(run.conclusion))) rollup = "unknown";
  else rollup = "passing";

  const order = (failed: boolean, pending: boolean) => (failed ? 0 : pending ? 1 : 2);
  const runRows = [...runs]
    .sort((a, b) => order(runFailed(a), runPending(a)) - order(runFailed(b), runPending(b)) || a.id - b.id)
    .slice(0, CHECK_RUN_ROWS)
    .map((run): CheckRow => ({
      key: `run:${run.id}`, name: cut(run.name, CHECK_NAME_MAX).value, appSlug: run.appSlug, status: run.status.slice(0, 32),
      conclusion: run.conclusion?.slice(0, 32) ?? null, detailsUrl: httpsUrl(run.detailsUrl), completedAt: run.completedAt,
    }));
  const statusRows = [...statuses]
    .sort((a, b) => order(statusFailed(a), statusPending(a)) - order(statusFailed(b), statusPending(b)) || a.context.localeCompare(b.context))
    .slice(0, STATUS_ROWS)
    .map((status): CheckRow => ({
      key: `status:${status.context}`, name: cut(status.context, CHECK_NAME_MAX).value, appSlug: null, status: status.state.slice(0, 32),
      conclusion: null, detailsUrl: httpsUrl(status.targetUrl), completedAt: null,
    }));
  return {
    rollup,
    total: runs.length + statuses.length,
    failing,
    rows: [...runRows, ...statusRows],
    namesTruncated: [...runs.slice(0, CHECK_RUN_ROWS).map((r) => r.name), ...statuses.slice(0, STATUS_ROWS).map((st) => st.context)]
      .some((name) => Array.from(name).length > CHECK_NAME_MAX),
    truncated: runs.length > CHECK_RUN_ROWS || statuses.length > STATUS_ROWS || totals.runs > runs.length || totals.statuses > statuses.length,
  };
}
