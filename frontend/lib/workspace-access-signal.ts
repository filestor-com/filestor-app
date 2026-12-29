import { ApiError } from "./api-error";

/**
 * Requests refused because the session has no usable workspace — the user
 * was removed from it, it was deleted, or a rejected switch cleared it
 * (docs/design/fix-39-no-active-workspace.md). The query client reports
 * every failed request here; the workspace shell listens and reloads the
 * session and the workspace list, so it can recover without a page reload.
 */

let refusals = 0;
const listeners = new Set<() => void>();

/** The API's 403 for a session with no usable workspace. */
export function isNoActiveWorkspaceError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === "NO_ACTIVE_ORGANIZATION";
}

/** Counts `error` when it is the no-workspace 403; ignores anything else. */
export function reportWorkspaceAccessError(error: unknown): void {
  if (!isNoActiveWorkspaceError(error)) return;
  refusals += 1;
  for (const listener of [...listeners]) listener();
}

export function subscribeWorkspaceAccessRefusals(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** How many no-workspace refusals there have been; a change means another. */
export function workspaceAccessRefusals(): number {
  return refusals;
}
