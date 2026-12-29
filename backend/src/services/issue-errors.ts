import { DomainError } from "./errors";
import { BoardError } from "./board-errors";

const failures = {
  TICKET_PROPOSAL_NOT_FOUND: [404, "Suggestion not found"],
  TICKET_PROPOSAL_CHANGED: [409, "This proposal changed. Review the remaining suggestions."],
  ISSUE_LAYOUT_CHANGED: [409, "The issue database layout has changed"],
  ISSUE_STATE_CATEGORY_EMPTY: [400, "Keep at least one state per category"],
  TICKET_COMMENT_NOT_FOUND: [404, "Comment not found"],
  TICKET_COMMENT_REDACTED: [409, "This comment has been removed"],
  TICKET_COMMENT_LIMIT: [409, "This ticket has reached its comment limit"],
  TICKET_CURSOR: [400, "Invalid ticket page cursor"],
  ISSUE_DATABASE_STORAGE_CORRUPT: [503, "This issue database failed validation"],
  ISSUE_DATABASE_STORAGE_BUSY: [503, "Another writer is updating the database. Retry this request."],
  ISSUE_DATABASE_STORAGE_FULL: [409, "The issue database is full"],
  TICKET_INPUT: [400, "Invalid ticket fields"],
  TICKET_ASSIGNEE_INELIGIBLE: [400, "Only current editors and managers can be assigned"],
  TICKET_FIELD_CONFLICT: [409, "This ticket has changed since you loaded it"],
  TICKET_STATE_NOT_FOUND: [409, "This status is no longer available"],
  TICKET_LIMIT: [409, "This database has reached its ticket limit"],
  TICKET_DEPTH: [409, "This sub-issue would exceed the hierarchy limit"],
  TICKET_NOT_FOUND: [404, "Ticket not found"],
  TICKET_ARCHIVED: [409, "This ticket is archived"],
  ISSUE_DATABASE_JOBS_UNAVAILABLE: [503, "Database cleanup is unavailable. Try again later."],
  ISSUE_DATABASE_NOT_ARCHIVED: [409, "Archive this issue database before deleting it"],
  ISSUE_DATABASE_ARCHIVED: [409, "This issue database is archived"],
  ISSUE_BOARD_UNAVAILABLE: [409, "Choose an active Board that is not paired with another issue database."],
  ISSUE_DATABASE_SETTINGS_CONFLICT: [409, "The database settings changed since you loaded them"],
  ISSUE_DATABASE_BILLING_BLOCKED: [402, "Billing is paused for this workspace"],
  ISSUE_DATABASE_FORBIDDEN: [403, "You do not have permission to do this"],
  ISSUE_DATABASE_NOT_FOUND: [404, "Issue database not found"],
  ISSUE_DATABASE_INVALID_INPUT: [400, "Invalid issue database settings"],
  ISSUE_DATABASE_KEY_TAKEN: [409, "This prefix is already in use"],
  ISSUE_DATABASE_LIMIT: [409, "This workspace already contains 100 issue databases"],
  ISSUE_DATABASE_IDEMPOTENCY_KEY_REQUIRED: [400, "A UUID idempotency key is required"],
  IDEMPOTENCY_KEY_REUSED: [409, "This key was already used for a different request"],
  ISSUE_DATABASE_STORAGE_UNAVAILABLE: [503, "Issue database storage is unavailable. Try again later."],
} as const;

export class IssueError extends DomainError {
  constructor(readonly code: keyof typeof failures, readonly conflict?: { settingsRev: string } | { rev: string } | { fields: Record<string, { revision: string; value: unknown }> }) {
    super(failures[code][1], failures[code][0]);
  }
}

/** Translate only the shared receipt protocol's failures. */
export function receiptFailure(error: unknown): never {
  if (error instanceof BoardError) {
    if (error.code === "BOARD_JOBS_UNAVAILABLE") throw new IssueError("ISSUE_DATABASE_JOBS_UNAVAILABLE");
    if (error.code === "BOARD_FORBIDDEN") throw new IssueError("ISSUE_DATABASE_FORBIDDEN");
    if (error.code === "BOARD_IDEMPOTENCY_KEY_REQUIRED") throw new IssueError("ISSUE_DATABASE_IDEMPOTENCY_KEY_REQUIRED");
    if (error.code === "IDEMPOTENCY_KEY_REUSED") throw new IssueError(error.code);
  }
  throw error;
}
