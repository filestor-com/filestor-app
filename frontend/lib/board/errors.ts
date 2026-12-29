import { ApiError } from "@/lib/api-error";

const MESSAGES: Record<string, string> = {
  BOARD_KEY_TAKEN: "This workspace already uses this key. Choose another key.",
  BOARD_BILLING_BLOCKED: "Changes are paused until the workspace's billing is updated.",
  SUBSCRIPTION_REQUIRED: "Changes are paused until the workspace's billing is updated.",
  BOARD_ARCHIVED: "This board is archived. Restore it before adding issues.",
  BOARD_NOT_ARCHIVED: "Archive the board before deleting it.",
  BOARD_SETTINGS_CONFLICT: "This board changed since you opened its settings. Its current settings are loaded; try again.",
  BOARD_FORBIDDEN: "You don't have permission to do that on this board.",
  BOARD_NOT_FOUND: "This board isn't available.",
  BOARD_INVALID_INPUT: "Check the highlighted values and try again.",
  BOARD_ASSIGNEE_INELIGIBLE: "That member can no longer be assigned. Choose someone else.",
  BOARD_STATE_NOT_FOUND: "That status was removed from this board. Choose another.",
  BOARD_LAYOUT_CHANGED: "This board's columns changed since you opened them. The current columns are loaded; make your changes again.",
  BOARD_STATE_CATEGORY_EMPTY: "Every category needs at least one column.",
  IDEMPOTENCY_KEY_REUSED: "This request conflicted with an earlier one. Try again.",
  BOARD_PULL_REQUEST_NOT_FOUND: "That pull request isn't on this board anymore.",
  BOARD_GITHUB_SYNC_UNAVAILABLE: "Linking pull requests needs GitHub webhooks, which aren't set up for this Filestor deployment.",
  BOARD_GITHUB_IMPORT_UNAVAILABLE: "Importing from GitHub isn't available yet.",
  BOARD_GITHUB_IMPORT_REMOVED: "Importing GitHub issues was removed. Pull requests still appear on the issue whose key they name.",
  BOARD_JOBS_UNAVAILABLE: "Background work isn't running right now. Try again in a few minutes.",
  BOARD_GITHUB_PREVIEW_CHANGED: "Who can see this board, or the removed issues, changed since you reviewed it. Review the import again.",
  BOARD_GITHUB_IMPORT_RUNNING: "An import from this repository is already running on this board.",
  BOARD_GITHUB_REPOSITORY_NOT_FOUND: "This GitHub account can't read that repository.",
  BOARD_GITHUB_ISSUES_DISABLED: "Issues are turned off for that repository on GitHub.",
  BOARD_GITHUB_BINDING_LIMIT: "This board already imports from the most repositories it can.",
  BOARD_GITHUB_BINDING_NOT_FOUND: "That GitHub import isn't on this board anymore.",
  BOARD_GITHUB_ACCOUNT_INACTIVE: "That GitHub account's installation is suspended or removed.",
  BOARD_GITHUB_ACCOUNT_NOT_FOUND: "That GitHub account isn't connected anymore.",
  BOARD_GITHUB_DISABLED: "GitHub isn't set up for this Filestor deployment.",
  BOARD_GITHUB_UNAVAILABLE: "GitHub didn't answer. Try again.",
  BOARD_GITHUB_RATE_LIMITED: "GitHub is limiting requests. Try again in a few minutes.",
};

function limitMessage(server: string): string {
  const text = server.trim();
  if (!text) return "This workspace has reached a board limit.";
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** The message for a definite refusal of a Board command. */
export function boardErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    // One code covers the board, issue and comment limits; the server's
    // message names the one that was hit (FIX-12).
    if (error.code === "BOARD_LIMIT") return limitMessage(error.message);
    if (error.code && MESSAGES[error.code]) return MESSAGES[error.code];
    if (error.status === 402) return MESSAGES.SUBSCRIPTION_REQUIRED;
    if (error.status === 403) return MESSAGES.BOARD_FORBIDDEN;
  }
  return fallback;
}
