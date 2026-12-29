// Board domain errors. Every Board failure carries a stable `code`; the HTTP
// mapping (middleware/domain-error-response.ts) returns { error, code,
// conflict? }, the repository-wide error shape.
import { DomainError } from "./errors";

export type BoardErrorCode =
  | "BOARD_NOT_FOUND"
  | "BOARD_ISSUE_NOT_FOUND"
  | "BOARD_FORBIDDEN"
  | "BOARD_INVALID_QUERY"
  | "BOARD_INVALID_CURSOR"
  | "BOARD_INVALID_INPUT"
  | "BOARD_IDEMPOTENCY_KEY_REQUIRED"
  | "IDEMPOTENCY_KEY_REUSED"
  | "BOARD_KEY_TAKEN"
  | "BOARD_LIMIT"
  | "BOARD_SETTINGS_CONFLICT"
  | "BOARD_ARCHIVED"
  | "BOARD_NOT_ARCHIVED"
  | "BOARD_BILLING_BLOCKED"
  | "BOARD_JOBS_UNAVAILABLE"
  | "BOARD_ISSUE_ARCHIVED"
  | "BOARD_FIELD_CONFLICT"
  | "BOARD_ANCHOR_CHANGED"
  | "BOARD_ORDER_DENSE"
  | "BOARD_ASSIGNEE_INELIGIBLE"
  | "BOARD_STATE_NOT_FOUND"
  | "BOARD_LAYOUT_CHANGED"
  | "BOARD_STATE_CATEGORY_EMPTY"
  | "BOARD_COMMENT_NOT_FOUND"
  | "BOARD_COMMENT_REDACTED"
  | "BOARD_SOURCE_NOT_FOUND"
  | "BOARD_SOURCE_NOT_BOARD"
  | "BOARD_SOURCE_LIMIT"
  | "BOARD_SOURCE_UNAVAILABLE"
  | "BOARD_SOURCE_CHANGED"
  | "BOARD_QUESTION_CHANGED"
  | "BOARD_UPLOADS_DISABLED"
  | "BOARD_IMAGE_BUSY"
  | "BOARD_UPLOAD_TIMEOUT"
  | "BOARD_IMAGE_UNSUPPORTED"
  | "BOARD_IMAGE_INVALID"
  | "BOARD_IMAGE_TOO_LARGE"
  | "BOARD_ASSET_QUOTA"
  | "BOARD_ASSET_PENDING"
  | "BOARD_ASSET_FAILED"
  | "BOARD_ASSET_NOT_FOUND"
  | "BOARD_ASSET_STORE_UNAVAILABLE"
  | "BOARD_GITHUB_DISABLED"
  | "BOARD_GITHUB_ACCOUNT_NOT_FOUND"
  | "BOARD_GITHUB_FLOW_NOT_FOUND"
  | "BOARD_GITHUB_ACCOUNT_INACTIVE"
  | "BOARD_GITHUB_UNAVAILABLE"
  | "BOARD_STORAGE_BUSY"
  | "BOARD_STORAGE_UNAVAILABLE"
  | "BOARD_STORAGE_CORRUPT"
  | "BOARD_STORAGE_FULL"
  | "BOARD_GITHUB_RATE_LIMITED"
  | "BOARD_GITHUB_IMPORT_UNAVAILABLE"
  | "BOARD_GITHUB_IMPORT_REMOVED"
  | "BOARD_GITHUB_SYNC_UNAVAILABLE"
  | "BOARD_GITHUB_PREVIEW_CHANGED"
  | "BOARD_GITHUB_IMPORT_RUNNING"
  | "BOARD_GITHUB_REPOSITORY_NOT_FOUND"
  | "BOARD_GITHUB_ISSUES_DISABLED"
  | "BOARD_GITHUB_BINDING_NOT_FOUND"
  | "BOARD_GITHUB_BINDING_LIMIT"
  | "BOARD_PULL_REQUEST_NOT_FOUND";

const STATUS: Record<BoardErrorCode, number> = {
  BOARD_GITHUB_DISABLED: 404,
  BOARD_GITHUB_ACCOUNT_NOT_FOUND: 404,
  BOARD_GITHUB_FLOW_NOT_FOUND: 404,
  BOARD_GITHUB_ACCOUNT_INACTIVE: 409,
  BOARD_GITHUB_UNAVAILABLE: 503,
  BOARD_STORAGE_BUSY: 503,
  BOARD_STORAGE_UNAVAILABLE: 503,
  BOARD_STORAGE_CORRUPT: 503,
  BOARD_STORAGE_FULL: 409,
  BOARD_GITHUB_RATE_LIMITED: 429,
  BOARD_GITHUB_IMPORT_UNAVAILABLE: 503,
  BOARD_GITHUB_IMPORT_REMOVED: 410,
  BOARD_GITHUB_SYNC_UNAVAILABLE: 409,
  BOARD_GITHUB_PREVIEW_CHANGED: 409,
  BOARD_GITHUB_IMPORT_RUNNING: 409,
  BOARD_GITHUB_REPOSITORY_NOT_FOUND: 404,
  BOARD_GITHUB_ISSUES_DISABLED: 409,
  BOARD_GITHUB_BINDING_NOT_FOUND: 404,
  BOARD_GITHUB_BINDING_LIMIT: 409,
  BOARD_PULL_REQUEST_NOT_FOUND: 404,
  BOARD_QUESTION_CHANGED: 409,
  BOARD_UPLOADS_DISABLED: 503,
  BOARD_IMAGE_BUSY: 429,
  BOARD_UPLOAD_TIMEOUT: 408,
  BOARD_IMAGE_UNSUPPORTED: 415,
  BOARD_IMAGE_INVALID: 422,
  BOARD_IMAGE_TOO_LARGE: 413,
  BOARD_ASSET_QUOTA: 409,
  BOARD_ASSET_PENDING: 409,
  BOARD_ASSET_FAILED: 409,
  BOARD_ASSET_NOT_FOUND: 404,
  BOARD_ASSET_STORE_UNAVAILABLE: 503,
  BOARD_NOT_FOUND: 404,
  BOARD_ISSUE_NOT_FOUND: 404,
  BOARD_FORBIDDEN: 403,
  BOARD_INVALID_QUERY: 400,
  BOARD_INVALID_CURSOR: 400,
  BOARD_INVALID_INPUT: 400,
  BOARD_IDEMPOTENCY_KEY_REQUIRED: 400,
  IDEMPOTENCY_KEY_REUSED: 409,
  BOARD_KEY_TAKEN: 409,
  BOARD_LIMIT: 409,
  BOARD_SETTINGS_CONFLICT: 409,
  BOARD_ARCHIVED: 409,
  BOARD_NOT_ARCHIVED: 409,
  BOARD_BILLING_BLOCKED: 402,
  BOARD_JOBS_UNAVAILABLE: 503,
  BOARD_ISSUE_ARCHIVED: 409,
  BOARD_FIELD_CONFLICT: 409,
  BOARD_ANCHOR_CHANGED: 409,
  BOARD_ORDER_DENSE: 409,
  BOARD_ASSIGNEE_INELIGIBLE: 400,
  // A named state that isn't on the board: usually one a manager removed
  // since the caller read the layout, so a conflict to re-read, like a
  // changed anchor.
  BOARD_STATE_NOT_FOUND: 409,
  // A states edit decided on an older layout; `conflict.rev` is the current one.
  BOARD_LAYOUT_CHANGED: 409,
  // A states edit that leaves a category without a state.
  BOARD_STATE_CATEGORY_EMPTY: 400,
  BOARD_COMMENT_NOT_FOUND: 404,
  BOARD_COMMENT_REDACTED: 409,
  BOARD_SOURCE_NOT_FOUND: 404,
  BOARD_SOURCE_NOT_BOARD: 422,
  BOARD_SOURCE_LIMIT: 422,
  BOARD_SOURCE_UNAVAILABLE: 503,
  BOARD_SOURCE_CHANGED: 409,
};

const MESSAGE: Record<BoardErrorCode, string> = {
  BOARD_GITHUB_DISABLED: "GitHub isn't set up for this Filestor deployment",
  BOARD_GITHUB_ACCOUNT_NOT_FOUND: "GitHub account not found",
  BOARD_GITHUB_FLOW_NOT_FOUND: "That GitHub connection attempt isn't available",
  BOARD_GITHUB_ACCOUNT_INACTIVE: "This GitHub account's installation is suspended or removed; check it again on GitHub",
  BOARD_GITHUB_UNAVAILABLE: "GitHub didn't answer; try again shortly",
  BOARD_STORAGE_BUSY: "The board is busy; try again shortly",
  BOARD_STORAGE_UNAVAILABLE: "The board's storage didn't answer; try again shortly",
  BOARD_STORAGE_CORRUPT: "The board's storage file is damaged or was changed outside Filestor",
  BOARD_STORAGE_FULL: "This board has reached its storage limit",
  BOARD_GITHUB_RATE_LIMITED: "GitHub is limiting requests; try again later",
  BOARD_GITHUB_IMPORT_UNAVAILABLE: "Importing from GitHub isn't available yet",
  BOARD_GITHUB_IMPORT_REMOVED: "Importing GitHub issues was removed; pull requests link to issues by key",
  BOARD_GITHUB_SYNC_UNAVAILABLE: "Linking pull requests needs GitHub webhooks, which aren't set up for this deployment",
  BOARD_GITHUB_PREVIEW_CHANGED: "The import's audience or source changed since the preview; review it again",
  BOARD_GITHUB_IMPORT_RUNNING: "An import from this repository is already running",
  BOARD_GITHUB_REPOSITORY_NOT_FOUND: "This GitHub account can't read that repository",
  BOARD_GITHUB_ISSUES_DISABLED: "Issues are turned off for that repository on GitHub",
  BOARD_GITHUB_BINDING_NOT_FOUND: "GitHub import not found",
  BOARD_GITHUB_BINDING_LIMIT: "This board has reached its limit of GitHub repositories",
  BOARD_PULL_REQUEST_NOT_FOUND: "Pull request not found",
  BOARD_QUESTION_CHANGED: "A newer question is open; answer that one instead",
  BOARD_UPLOADS_DISABLED: "Image uploads are not enabled for this workspace",
  BOARD_IMAGE_BUSY: "The image processor is busy; try again shortly",
  BOARD_UPLOAD_TIMEOUT: "The upload took too long to arrive",
  BOARD_IMAGE_UNSUPPORTED: "Only PNG, JPEG and single-frame WebP images are supported",
  BOARD_IMAGE_INVALID: "The image could not be read",
  BOARD_IMAGE_TOO_LARGE: "The image is over 10 MiB or 16 megapixels",
  BOARD_ASSET_QUOTA: "This board or workspace has no room for more images",
  BOARD_ASSET_PENDING: "That upload is still in progress",
  BOARD_ASSET_FAILED: "That upload failed; upload the image again",
  BOARD_ASSET_NOT_FOUND: "Image not found",
  BOARD_ASSET_STORE_UNAVAILABLE: "Image storage didn't answer; check the upload's status",
  BOARD_NOT_FOUND: "Board not found",
  BOARD_ISSUE_NOT_FOUND: "Issue not found",
  BOARD_FORBIDDEN: "You don't have access to this board action",
  BOARD_INVALID_QUERY: "Invalid board query",
  BOARD_INVALID_CURSOR: "Invalid or expired page cursor",
  BOARD_INVALID_INPUT: "Invalid board input",
  BOARD_IDEMPOTENCY_KEY_REQUIRED: "An Idempotency-Key header with a UUID is required",
  IDEMPOTENCY_KEY_REUSED: "This Idempotency-Key was already used for a different request",
  BOARD_KEY_TAKEN: "That board key is already used in this workspace",
  // Each limit check passes its own message naming the limit it hit
  // (FIX-12); this default is the board-count one.
  BOARD_LIMIT: "This workspace has reached its limit of 100 boards",
  BOARD_SETTINGS_CONFLICT: "The board changed since you loaded it",
  BOARD_ARCHIVED: "This board is archived",
  BOARD_NOT_ARCHIVED: "Archive the board before deleting it",
  BOARD_BILLING_BLOCKED: "Billing is paused for this workspace",
  BOARD_JOBS_UNAVAILABLE: "Background processing for this action is unavailable; try again later",
  BOARD_ISSUE_ARCHIVED: "This issue is archived",
  BOARD_FIELD_CONFLICT: "Someone else changed this issue",
  BOARD_ANCHOR_CHANGED: "That position is no longer available",
  BOARD_ORDER_DENSE: "There is no room at that position; choose another",
  BOARD_ASSIGNEE_INELIGIBLE: "Only editors, admins and owners can be assigned",
  BOARD_STATE_NOT_FOUND: "That status isn't on this board; reload its columns",
  BOARD_LAYOUT_CHANGED: "The board's columns changed since you loaded them",
  BOARD_STATE_CATEGORY_EMPTY: "Every category keeps at least one state",
  BOARD_COMMENT_NOT_FOUND: "Comment not found",
  BOARD_COMMENT_REDACTED: "This comment was removed",
  BOARD_SOURCE_NOT_FOUND: "That note isn't available",
  BOARD_SOURCE_NOT_BOARD: "That note isn't a Markdown board",
  BOARD_SOURCE_LIMIT: "That note is over the copy limits (1 MiB, 200 cards)",
  BOARD_SOURCE_UNAVAILABLE: "The note's storage didn't answer; try again later",
  BOARD_SOURCE_CHANGED: "The note changed since the preview; preview it again",
};

/** A stale comment edit or redaction keeps `BOARD_FIELD_CONFLICT` and its
 *  `conflict.fields.body`, but names the comment rather than the issue
 *  (APIDOC-14). */
export const BOARD_COMMENT_CONFLICT_MESSAGE = "Someone else changed this comment";

export class BoardError extends DomainError {
  constructor(readonly code: BoardErrorCode, message = MESSAGE[code], readonly conflict?: unknown) {
    super(message, STATUS[code]);
  }
}
