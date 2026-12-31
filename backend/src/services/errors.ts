// Domain errors only. HTTP mapping lives in middleware/domain-error-response.ts.

/** Base class for new domain errors that carry their HTTP status. */
export class DomainError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** Caller lacks the role/ACL grant for the attempted operation. */
export class ContextError extends DomainError {
  constructor(readonly code: "CONTEXT_TOO_LARGE" | "TEAM_CONTEXT_SUSPENDED" | "TEAM_CONTEXT_SCOPE_REQUIRED",
    message: string, status: number) { super(message, status); }
}

export class ForbiddenError extends DomainError {
  constructor(message = "Forbidden") {
    super(message, 403);
  }
}

/** The requested entity does not exist (or is not visible to the caller). */
export class NotFoundError extends DomainError {
  constructor(message = "Not found") {
    super(message, 404);
  }
}

/** S1k-6a (docs/design/board-storage-sqlite-r2.md section 7): bucket
 *  boards store their data in this root, so Filestor keeps it. */
export class RootInUseByBoardsError extends DomainError {
  readonly code = "ROOT_IN_USE_BY_BOARDS";
  constructor(message = "Boards store their data in this root. Move or remove them before removing the root.") {
    super(message, 409);
  }
}

export class RootInUseByAgentContextError extends DomainError {
  readonly code = "ROOT_IN_USE_BY_AGENT_CONTEXT";
  constructor() {
    super("Detach Agent Context before removing this storage.", 409);
  }
}

export class RootInUseByIssueDatabasesError extends DomainError {
  readonly code = "ROOT_IN_USE_BY_ISSUE_DATABASES";
  constructor() {
    super("Issue databases store their data in this root. Remove them before removing the root.", 409);
  }
}

/** A distinct code stops Notes from reusing an ambiguous parent on 409. */
export class R2FolderSpellingError extends DomainError {
  readonly code = "R2_FOLDER_SPELLING_MISMATCH";
  constructor() {
    super("R2 returned a different folder spelling. Open the original folder or choose a visibly different name.", 409);
  }
}

/** Input failed domain validation beyond what the t schema can express. */
export class ValidationError extends DomainError {
  constructor(message: string) {
    super(message, 400);
  }
}

/** FIX-78: an agent folder with more entries than one listing may carry
 *  (AGENT_LIST_MAX_ENTRIES). Every page of an agent folder reads the whole
 *  folder, so the cap is what bounds each page's work. */
export class DirectoryTooLargeError extends DomainError {
  constructor(limit: number) {
    super(`This folder has more than ${limit.toLocaleString("en-US")} items, more than Filestor lists from a Local Drive Agent. Split it into smaller folders.`, 413);
  }
}

/** FIX-10: a move or copy whose target folder is the source folder itself or
 *  one of its subfolders. 400, never the plain-Error 500 it used to be. */
export class IntoItselfError extends ValidationError {
  constructor(operation: "move" | "copy") {
    super(`Cannot ${operation} a folder into itself or one of its subfolders`);
  }
}

/** Safe for per-path bulk results even when the provider reported private key details. */
export class IncompleteFolderDeletionError extends DomainError {
  constructor(relocating: boolean) {
    super(relocating
      ? "Source cleanup was incomplete. Compare both folders before retrying."
      : "Folder deletion was incomplete. Refresh and check the remaining items before retrying.", 502);
  }
}
