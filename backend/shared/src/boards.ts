// Board domain constants shared by the backend and frontend
// (docs/design/board-m1-domain.md). Pure values only.
import { API_TOKEN_ISSUABLE_WORKSPACE_SCOPES } from "./api-tokens";
import type { BoardIssuePullRequests } from "./board-github";

/** The five state categories, in board order (docs/design/board-custom-states.md):
 *  every board state belongs to one, and an issue's wire `state` is its category. */
export const BOARD_STATE_CODES = ["backlog", "todo", "in_progress", "done", "canceled"] as const;
export type BoardStateCode = (typeof BOARD_STATE_CODES)[number];

/** Each category's display name, which is also the name of the state every
 *  board starts with for it (that state's ID is the category code). */
export const BOARD_STATE_LABELS: Record<BoardStateCode, string> = {
  backlog: "Backlog", todo: "Todo", in_progress: "In progress", done: "Done", canceled: "Canceled",
};

/** A state ID: generated ones are UUIDs, seeded ones the category codes. */
export const BOARD_STATE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** The most states a board has (board-custom-states.md § States). */
export const BOARD_STATES_MAX = 20;
/** A state name is one line of 1–BOARD_STATE_NAME_MAX characters once
 *  trimmed, unique on its board ignoring case. */
export const BOARD_STATE_NAME_MAX = 32;

/** One state of `PUT /api/boards/:b/states`, in board order: a kept state
 *  names its `id` and its unchanged category; a new one has no `id`. */
export interface BoardStateInput {
  id?: string;
  name: string;
  category: BoardStateCode;
}

/** `PUT /api/boards/:b/states` replaces the board's states in one command.
 *  Every state left out of `states` is in `removals` once, and its issues
 *  move to `moveTo`, a kept state (one with an `id` in `states`). */
export interface ReplaceBoardStatesRequest {
  /** The layout's `rev`; a stale one is 409 `BOARD_LAYOUT_CHANGED`. */
  expectedRev: string;
  states: BoardStateInput[];
  removals: Array<{ id: string; moveTo: string }>;
}

/** A board state: one column, in one category (board-custom-states.md). */
export interface BoardState {
  id: string;
  name: string;
  category: BoardStateCode;
  /** Issues in the state, archived ones included. */
  issueCount: number;
}

/** The sorts a board's issue list takes: Board order or Recently updated. */
export const BOARD_SORTS = ["rank", "updated"] as const;
export type BoardSort = (typeof BOARD_SORTS)[number];

/** The filters a default view holds: the toolbar's, except search
 *  (board-custom-states.md § Default view), with the issue list's value
 *  domains. An absent filter doesn't filter; the server answers only the
 *  filters that are on, with lists deduplicated and sorted. */
export interface BoardDefaultViewFilters {
  /** Board states by ID, at most BOARD_STATES_MAX; a state the board no
   *  longer has drops out. */
  stateIds?: string[];
  priorities?: BoardPriority[];
  /** `me`, `unassigned` or a member ID (BOARD_MEMBER_ID_PATTERN). */
  assignee?: string;
  archived?: boolean;
  lastWorkedVia?: "session" | "token";
  awaitingInput?: boolean;
  /** Done or Canceled in the last N days, one of BOARD_CLOSED_WINDOWS:
   *  rolling, so the page resolves it to a date when it applies the view. */
  closedWithinDays?: BoardClosedWindow;
  prRollup?: BoardPrRollupFilter;
}

/** The toolbar's Closed choices, as days back from today ("Closed in the
 *  last N days"); a default view's `closedWithinDays` is one of them. */
export const BOARD_CLOSED_WINDOWS = [7, 30, 90] as const;
export type BoardClosedWindow = (typeof BOARD_CLOSED_WINDOWS)[number];

/** The board's default sort and filters: what its page shows when the
 *  link names no view. A board no manager has set shows Board order with
 *  no filters. */
export interface BoardDefaultView {
  sort: BoardSort;
  filters: BoardDefaultViewFilters;
}

/** `PUT /api/boards/:b/default-view` sets the board's default view. */
export interface SetBoardDefaultViewRequest extends BoardDefaultView {
  /** The layout's `rev`; a stale one is 409 `BOARD_LAYOUT_CHANGED`. */
  expectedRev: string;
}

/** `GET /api/boards/:b/layout`: the board's states in board order and its
 *  default view. `rev` is a decimal string guarding layout edits. */
export interface BoardLayout {
  rev: string;
  states: BoardState[];
  defaultView: BoardDefaultView;
}

export const BOARD_READ_MODES = ["open", "restricted"] as const;
export type BoardReadMode = (typeof BOARD_READ_MODES)[number];

/** 0 = None, 1 = Urgent, 2 = High, 3 = Medium, 4 = Low. */
export const BOARD_PRIORITIES = [0, 1, 2, 3, 4] as const;
export type BoardPriority = (typeof BOARD_PRIORITIES)[number];

/** Rank spacing S = 2^32: creates append at max(rank) + S. */
export const BOARD_RANK_SPACING = BigInt("4294967296");
/** Largest positive bigint rank, MAX = 2^63 - 1. */
export const BOARD_RANK_MAX = BigInt("9223372036854775807");

/** Wire limits for Board list endpoints. */
export const BOARD_PAGE_DEFAULT = 50;
export const BOARD_PAGE_MAX = 100;
export const BOARD_SEARCH_MAX = 256;

export interface BoardCapabilities {
  read: boolean;
  write: boolean;
  manage: boolean;
  /** Board-owned image uploads; false until A1 ships. */
  uploads: boolean;
}

/** A board as returned by the session API. Revisions are decimal strings. */
export interface Board {
  id: string;
  key: string;
  name: string;
  readMode: BoardReadMode;
  settingsRev: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  capabilities: BoardCapabilities;
  /** The workspace root that stores the board's data (S1l-2). */
  rootId: string;
  /** Viewer grants; only present for managers on the board detail. */
  groupIds?: string[];
}

export interface BoardPage {
  items: Board[];
  nextCursor: string | null;
}

export interface BoardIssueRevisionsDto {
  title: string;
  description: string;
  state: string;
  priority: string;
  assignee: string;
  dueDate: string;
  order: string;
  archive: string;
}

export interface BoardIssue {
  id: string;
  boardId: string;
  /** Decimal string; the display key is `${board.key}-${number}`. */
  number: string;
  key: string;
  title: string;
  description: string;
  /** The category of the issue's state. */
  state: BoardStateCode;
  /** The issue's state on the board (see `BoardLayout`). */
  stateId: string;
  priority: BoardPriority;
  /** The effective assignee: null when unassigned or the stored assignee can no longer write. */
  assignee: { memberId: string; name: string } | null;
  /** A stored assignee exists but is not currently write-capable. */
  assigneeUnavailable: boolean;
  dueDate: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  revisions: BoardIssueRevisionsDto;
  /** When `state` last changed; null until its first change. */
  stateChangedAt: string | null;
  /** Who last worked on the issue and how (display only). */
  lastWork: { at: string; by: BoardPerson | null; origin: BoardWorkOrigin; client: string | null } | null;
  /** The issue's one open question. */
  openQuestion: { commentId: string; author: BoardPerson | null; createdAt: string } | null;
  /** P1b, PRLINK L2: the linked pull requests' rollup; null for an issue
   *  without pull request tracking. */
  pullRequests: BoardIssuePullRequests | null;
}

export type BoardWorkOrigin = "session" | "token";

export interface BoardPerson {
  userId: string;
  name: string;
}

/** The closed display allowlist for self-reported clients (board-work-
 *  tracking § 4.1). Any other label displays as "API", so a token holder
 *  cannot render an arbitrary name. */
export const BOARD_CLIENT_DISPLAY: Readonly<Record<string, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "filestor-cli": "Filestor CLI",
  "filestor-mcp": "MCP",
};

/** How a client label displays; null for sessions. */
export function boardClientDisplayName(label: string | null): string | null {
  if (label === null) return null;
  // Own entries only: a grammar-valid label such as `constructor` must not
  // reach Object.prototype.
  const name = label.split("/")[0]!;
  return Object.hasOwn(BOARD_CLIENT_DISPLAY, name) ? BOARD_CLIENT_DISPLAY[name]! : "API";
}

export type BoardQuestionStateDto = "open" | "answered" | "replaced";

export interface BoardIssuePage {
  items: BoardIssue[];
  nextCursor: string | null;
  total: number;
}

export interface BoardAssignee {
  memberId: string;
  name: string;
}

export interface BoardAssigneePage {
  items: BoardAssignee[];
  nextCursor: string | null;
}

/** At most this many comments per issue; bodies are 1–16,384 UTF-8 bytes. */
export const BOARD_COMMENT_LIMIT = 1_000;
export const BOARD_COMMENT_MAX_BYTES = 16_384;

/** A comment's immutable intent (board-work-tracking § 4.4). */
export type BoardCommentIntent = "comment" | "question";

export interface BoardComment {
  id: string;
  issueId: string;
  /** Null once redacted. */
  body: string | null;
  redactedAt: string | null;
  author: { userId: string; name: string } | null;
  bodyRev: string;
  createdAt: string;
  updatedAt: string;
  intent: BoardCommentIntent;
  origin: BoardWorkOrigin;
  clientLabel: string | null;
  /** How a question stopped being open; null for plain comments. */
  question: {
    state: BoardQuestionStateDto;
    reason: "reply" | "marked" | "replaced" | null;
    resolvedAt: string | null;
    resolvedBy: BoardPerson | null;
  } | null;
}

export interface BoardCommentPage {
  items: BoardComment[];
  nextCursor: string | null;
}

export type BoardActivityAction =
  | "created" | "fields_updated" | "moved" | "archived" | "restored"
  | "comment_created" | "comment_updated" | "comment_redacted"
  | "source_closed" | "source_reopened" | "pr_linked" | "pr_unlinked" | "pr_state_changed"
  | "pr_checks_failing" | "pr_checks_recovered" | "pr_hidden" | "question_answered";

/** Content-free: action and changed field names, never prior values. */
export interface BoardActivity {
  sequence: string;
  action: BoardActivityAction;
  fields: string[];
  actor: { userId: string; name: string } | null;
  createdAt: string;
  origin: BoardWorkOrigin | "github_sync";
  clientLabel: string | null;
}

export interface BoardActivityPage {
  items: BoardActivity[];
  nextCursor: string | null;
}

/** A board-wide feed row (docs/design/board-work-tracking.md § 5.1). */
export interface BoardFeedItem {
  sequence: string;
  action: BoardActivityAction;
  fields: string[];
  issue: { id: string; key: string; archived: boolean };
  actor: { userId: string; name: string } | null;
  origin: BoardWorkOrigin | "github_sync";
  /** The allowlisted display name for token work ("API" otherwise), or null. */
  client: string | null;
  /** The linked pull request this row is about (P2), or null. */
  subject: { kind: "pull_request"; number: number; title: string } | null;
  createdAt: string;
}

export interface BoardFeedPage {
  items: BoardFeedItem[];
  nextCursor: string | null;
}

/** `prRollup` list filter values (board-work-tracking.md § 5.3). */
export const BOARD_PR_ROLLUP_FILTERS = ["open", "failing", "awaiting_review", "merged_open_issue"] as const;
export type BoardPrRollupFilter = (typeof BOARD_PR_ROLLUP_FILTERS)[number];

/** A summary group: its counts, or an error shown as "—" with Retry. */
export type BoardSummaryGroupDto<T> = ({ status: "ok" } & T) | { status: "error"; code: string };

export interface BoardWorkSummary {
  snapshotAt: string;
  work: BoardSummaryGroupDto<{ inProgressLastViaToken: number; awaitingInput: number }>;
  pullRequests: BoardSummaryGroupDto<{ withOpenPrs: number; withFailingChecks: number }> | { status: "not_applicable" };
}

/** Board image object keys: `board-assets/v1/<org>/<board>/<asset UUID>`. */
export const BOARD_ASSET_KEY_PREFIX = "board-assets/v1/";
/** The J1 job kind of the Board asset cleanup consumer. */
export const BOARD_ASSET_CLEANUP_KIND = "board.asset_cleanup";

/** Board keys: an uppercase letter, then 1–9 uppercase letters or digits. */
export const BOARD_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;
/** A workspace member ID as the issue list's `assignee` filter takes it: the
 *  UUID the auth layer generates for every member (FIX-66). Anything else
 *  besides `me` and `unassigned` is 400 `BOARD_INVALID_QUERY`. */
export const BOARD_MEMBER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A board name is 1–BOARD_NAME_MAX characters once surrounding spaces are
 *  trimmed (FIX-13); the catalog's CHECK constraint holds the same bound. */
export const BOARD_NAME_MAX = 120;
/** An issue title is one line of 1–BOARD_TITLE_MAX characters once trimmed
 *  (FIX-24): the issue service, the dialogs, note copy and GitHub import share it. */
export const BOARD_TITLE_MAX = 240;

export interface CreateBoardRequest {
  key: string;
  name: string;
  readMode: BoardReadMode;
  groupIds: string[];
  /** The workspace root that stores the board's data: an `r2` root the
   *  caller can manage (required since S1l-2). */
  rootId: string;
}

/** A create, edit or move names a state by `stateId`, or by category in
 *  `state` (the first state of that category in board order); both must
 *  agree. A new issue naming neither starts in the first Todo state. */
export interface CreateBoardIssueRequest {
  title: string;
  description?: string;
  state?: BoardStateCode;
  stateId?: string;
  priority?: BoardPriority;
  assigneeMemberId?: string | null;
  dueDate?: string | null;
}

/**
 * Whether Board work can come from API tokens (agents): only once I1 makes a
 * `boards:*` scope issuable (docs/design/board-work-tracking.md § 2, W-08).
 * Until then no agent labels render and the `token` filter is hidden.
 */
export const BOARD_TOKEN_WORK_AVAILABLE: boolean =
  Object.prototype.hasOwnProperty.call(API_TOKEN_ISSUABLE_WORKSPACE_SCOPES, "boards:write");

/** Issue list filters as the session API reads them. */
export interface BoardIssueQuery {
  /** Categories. */
  states?: readonly BoardStateCode[];
  /** Board states by ID, combined with the other filters. */
  stateIds?: readonly string[];
  priorities?: readonly BoardPriority[];
  /** `me`, `unassigned` or a member id. */
  assignee?: string;
  archived?: boolean;
  q?: string;
  /** `session` or `token`: how the issue was last worked. */
  lastWorkedVia?: "session" | "token";
  /** Only issues with an open question. */
  awaitingInput?: boolean;
  /** `YYYY-MM-DD`: Done or Canceled since that UTC date. */
  closedSince?: string;
  /** Linked pull requests (board-work-tracking.md § 5.3). */
  prRollup?: BoardPrRollupFilter;
  sort?: "rank" | "updated";
  limit?: number;
  cursor?: string;
}

/** `POST .../assets` (201) and a ready asset's status. */
export interface BoardAsset {
  id: string;
  mediaType: "image/png" | "image/jpeg" | "image/webp";
  byteSize: number;
  /** Authorized on every request; never a public or presigned URL. */
  contentPath: string;
  metadataStripped: true;
}

/** `GET .../assets/:a`: the bounded upload-status read. */
export interface BoardAssetStatus {
  id: string;
  state: "pending" | "ready" | "failed";
  errorCode?: string;
  /** Present only once the asset is ready. */
  contentPath?: string;
}

/** Moves place the issue in `state` before `beforeIssueId` (an active
 *  issue in that state), or at the end of the board when it is null. */
export interface MoveBoardIssueRequest {
  /** A category; or name the state with `stateId`. At least one. */
  state?: BoardStateCode;
  stateId?: string;
  beforeIssueId: string | null;
  expectedStateRev: string;
  expectedOrderRev: string;
}

/** Patchable issue fields and the revision each one is checked against. */
export interface BoardIssueFieldValues {
  title: string;
  description: string;
  state: BoardStateCode;
  priority: BoardPriority;
  assigneeMemberId: string | null;
  dueDate: string | null;
}
export type BoardIssueField = keyof BoardIssueFieldValues;

/** `PATCH /:b/issues/:i`: every field in `set` names its expected revision;
 *  `stateId`'s is the state revision. */
export interface PatchBoardIssueRequest {
  set: Partial<BoardIssueFieldValues> & { stateId?: string };
  expected: Partial<Record<BoardIssueField | "stateId", string>>;
}

/** The `conflict` of a 409 `BOARD_FIELD_CONFLICT`: only the conflicting
 *  fields' current values and revisions. */
export interface BoardFieldConflict {
  fields: Record<string, { value: unknown; revision: string }>;
}
