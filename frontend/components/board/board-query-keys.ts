import type { WorkspaceIdentity } from "@/lib/hooks";
import type { BoardListFilters } from "@/lib/board/filters";

/** Every Board query starts with this, keyed by user, workspace and role, so
 *  one identity's boards never paint for another (ui-refresh Appendix A). */
export function boardQueryPrefix(identity: WorkspaceIdentity) {
  return ["boards", identity.userId, identity.organizationId, identity.role] as const;
}

export function boardKey(identity: WorkspaceIdentity, boardId: string) {
  return [...boardQueryPrefix(identity), "board", boardId] as const;
}

/** The board's states and default view: outside the issues prefix, so
 *  rereading issues after a move or create doesn't reread it. */
export function boardLayoutKey(identity: WorkspaceIdentity, boardId: string) {
  return [...boardKey(identity, boardId), "layout"] as const;
}

/** Every issue read of one board (list pages and columns) sits under this,
 *  so one invalidation refreshes both layouts. */
export function boardIssuesPrefix(identity: WorkspaceIdentity, boardId: string) {
  return [...boardKey(identity, boardId), "issues"] as const;
}

export function boardListKey(identity: WorkspaceIdentity, boardId: string, filters: BoardListFilters) {
  return [...boardIssuesPrefix(identity, boardId), "list", filters] as const;
}

/** One column: a board state, by ID. */
export function boardColumnKey(identity: WorkspaceIdentity, boardId: string, stateId: string, filters: BoardListFilters) {
  return [...boardIssuesPrefix(identity, boardId), "column", stateId, filters] as const;
}

/** One issue and its threads; under the issues prefix, so creates and
 *  moves mark it stale too. */
export function boardIssueKey(identity: WorkspaceIdentity, boardId: string, issueId: string) {
  return [...boardIssuesPrefix(identity, boardId), "issue", issueId] as const;
}
