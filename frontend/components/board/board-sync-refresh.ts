import type { BoardIssue } from "@filestor/shared/boards";

/** How often an issue page whose pull requests follow GitHub reads them
 *  again (PRLINK L2), besides on focus. */
export const SYNC_REFRESH_MS = 60_000;

/** A board issue whose pull requests follow GitHub by key while its board
 *  links a repository's pull requests (PRLINK L2): its summary is non-null. */
export function followsPullRequests(issue: BoardIssue | undefined): boolean {
  return issue !== undefined && issue.pullRequests != null;
}

/** refetchInterval for an issue page: while its pull requests follow GitHub. */
export function issueSyncInterval(query: { state: { data?: BoardIssue } }): number | false {
  return followsPullRequests(query.state.data) ? SYNC_REFRESH_MS : false;
}
