// Ports owned by the Board slice (docs/design/board-m1-domain.md). Board
// services declare what they persist here; the Drizzle implementations in
// db/repositories/ import these types. M1a ships the persistence primitives
// every later Board slice builds on: creating a board with its fixed workflow
// and grants, and appending an issue with an allocated number and rank.
// Authorization, admission limits and receipts are service policy (M1b–d).

import type { BoardPriority, BoardPrRollupFilter, BoardReadMode, BoardStateCode } from "@filestor/shared/boards";
import type { BoardAssetRepository } from "./board-asset-ports";
import type { BoardJobRepository } from "./board-job-ports";
import type { BoardStateRepository } from "./board-state-ports";
import type { UnitOfWork } from "./unit-of-work";
import type { BoardLocation } from "./board-store-ports";
import type { Root } from "../types";
import type { AuditEvent } from "./audit.service";

export type { BoardPriority, BoardReadMode, BoardStateCode };

export interface BoardRecord {
  organizationId: string;
  id: string;
  key: string;
  name: string;
  readMode: BoardReadMode;
  settingsRev: bigint;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** The root whose bucket holds the board's file (every board, S1l-4b). */
  rootId: string;
}

export interface BoardIssueRevisions {
  title: bigint;
  description: bigint;
  state: bigint;
  priority: bigint;
  assignee: bigint;
  dueDate: bigint;
  order: bigint;
  archive: bigint;
}

/** Who did a Board mutation (docs/design/board-work-tracking.md § 4.1):
 *  display-only, never authorization or audit input. `clientLabel` is a
 *  token's self-reported `Filestor-Client` value, null for sessions. */
export interface WorkAttribution {
  origin: "session" | "token";
  clientLabel: string | null;
}

export type WorkOrigin = WorkAttribution["origin"];
/** Activity written by a GitHub import or sync: no actor, no client. */
export interface SyncAttribution {
  origin: "github_sync";
  clientLabel: null;
}
export const GITHUB_SYNC: SyncAttribution = { origin: "github_sync", clientLabel: null };
/** Activity rows also come from GitHub sync (P2). */
export type BoardActivityOrigin = WorkOrigin | "github_sync";

/** An issue's work provenance (§ 4.2–4.4). */
export interface BoardIssueWork {
  /** Set whenever `state` changes; NULL until the first change. */
  stateChangedAt: Date | null;
  lastWorkAt: Date | null;
  lastWorkUserId: string | null;
  lastWorkOrigin: WorkAttribution["origin"] | null;
  lastWorkClient: string | null;
  /** The issue's one open question, if any. */
  openQuestionCommentId: string | null;
}

export interface BoardIssueRecord {
  organizationId: string;
  boardId: string;
  id: string;
  number: bigint;
  title: string;
  description: string;
  /** The category of `stateId` (docs/design/board-custom-states.md). */
  state: BoardStateCode;
  stateId: string;
  priority: BoardPriority;
  assigneeMemberId: string | null;
  /** Calendar date `YYYY-MM-DD`, or null. */
  dueDate: string | null;
  rank: bigint;
  revisions: BoardIssueRevisions;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  work: BoardIssueWork;
}

export interface NewBoard {
  organizationId: string;
  id: string;
  key: string;
  name: string;
  readMode: BoardReadMode;
  /** Viewer grants for a restricted board; may be empty. */
  groupIds: readonly string[];
  /** The root holding the board's file (S1k-6b; required since S1l-3b). */
  rootId: string;
}

/** S1k-6b: writes a new bucket board's database in its root; false when
 *  it exists. */
export interface BoardRootFiles {
  create(location: BoardLocation): Promise<boolean>;
}

export interface NewBoardIssue {
  organizationId: string;
  boardId: string;
  id: string;
  title: string;
  description: string;
  /** The category of `stateId`. */
  state: BoardStateCode;
  stateId: string;
  priority: BoardPriority;
  assigneeMemberId: string | null;
  dueDate: string | null;
}


// ---------------------------------------------------------------------------
// M1b reads. The services decide access mode and role policy and pass them
// in; the repository applies them inside one query so filters, counts and
// paging share one authorized snapshot.

/** How a list or lookup is limited to boards the caller may read. */
export type BoardReadScope =
  /** Editors and managers read every board in the workspace. */
  | { kind: "all" }
  /** Viewers read open boards and restricted boards granted to one of their
   *  groups, through a live membership join. */
  | { kind: "viewer"; userId: string };

/** Role names the service treats as write-capable, and every recognized role.
 *  A stored assignee is effective only when each constituent of its role is
 *  recognized and at least one is write-capable. */
export interface BoardRolePolicy {
  writeRoles: readonly string[];
  knownRoles: readonly string[];
}

export interface BoardListQuery {
  organizationId: string;
  scope: BoardReadScope;
  includeArchived: boolean;
  /** Keyset: boards sort by key; return keys strictly after this one. */
  afterKey: string | null;
  /** Rows to fetch; callers ask for one more than the page size. */
  limit: number;
}

export interface BoardIssueReadRecord extends BoardIssueRecord {
  lastWorkUserName: string | null;
  /** The open question's author and time, when there is one. */
  openQuestion: { authorUserId: string | null; authorName: string | null; createdAt: Date } | null;
  /** Display name of the stored assignee, when one exists. */
  assigneeName: string | null;
  /** Whether the stored assignee is currently write-capable (effective). */
  assigneeEffective: boolean;
  /** Exact `updated_at` text for keyset cursors (microsecond precision). */
  updatedAtKey: string;
  /** P1b, PRLINK L2: the linked pull requests' counts and flags; null without pull request tracking. */
  pullRequests: {
    total: number; open: number; draft: number; merged: number; closed: number; failingChecks: number; awaitingReview: number;
    linkedOutsideScope: boolean; linkedNotLoaded: boolean; someUnavailable: boolean; coverage: "complete" | "partial" | "denied" | "unknown";
  } | null;
}

export type BoardIssueAssigneeFilter =
  | { kind: "member"; memberId: string }
  | { kind: "unassigned" };

export interface BoardIssueSearch {
  /** The trimmed query, matched with plainto_tsquery('simple', …). */
  text: string;
  /** `%`-wrapped, `!`-escaped title pattern; lowered in SQL. */
  likePattern: string;
  /** Exact issue number when the query is `KEY-n` or `n`. */
  number: bigint | null;
}

export type BoardIssueSort =
  | { kind: "rank"; afterRank: bigint | null; afterId: string | null }
  | { kind: "updated"; afterUpdatedAt: string | null; afterId: string | null };

/** The issue filters shared by the list and the work summary
 *  (docs/design/board-work-tracking.md § 5.2–5.3). */
export interface BoardIssueFilterQuery {
  organizationId: string;
  boardId: string;
  roles: BoardRolePolicy;
  /** Categories. */
  states: readonly BoardStateCode[] | null;
  /** Board states, by ID (docs/design/board-custom-states.md § API). */
  stateIds: readonly string[] | null;
  priorities: readonly BoardPriority[] | null;
  assignee: BoardIssueAssigneeFilter | null;
  includeArchived: boolean;
  search: BoardIssueSearch | null;
  /** Done or Canceled with `state_changed_at` on or after this UTC date. */
  closedSince: string | null;
}

export interface BoardIssueListQuery extends BoardIssueFilterQuery {
  lastWorkedVia: WorkOrigin | null;
  awaitingInput: boolean;
  /** Linked pull request filter (§ 5.3). */
  prRollup: BoardPrRollupFilter | null;
  sort: BoardIssueSort;
  limit: number;
}

/** One work-summary group: its counts, or why it failed on its own. */
export type BoardSummaryGroup<T> = ({ status: "ok" } & T) | { status: "error"; code: "timeout" };

export interface BoardWorkSummaryRecord {
  snapshotAt: Date;
  work: BoardSummaryGroup<{ inProgressLastViaToken: number; awaitingInput: number }>;
  /** The PR group's counts, and whether the board has any GitHub binding
   *  (the service decides applicability from it). */
  pullRequests: BoardSummaryGroup<{ bound: boolean; withOpenPrs: number; withFailingChecks: number }>;
}

export interface BoardFeedQuery {
  organizationId: string;
  boardId: string;
  origin: BoardActivityOrigin | null;
  after: { createdAt: string; sequence: bigint } | null;
  limit: number;
}

/** A board activity row for the feed, with its issue. */
export interface BoardFeedRecord {
  sequence: bigint;
  createdAt: Date;
  /** `created_at` as Postgres text, for the keyset cursor. */
  createdAtKey: string;
  action: BoardActivityAction;
  fields: string[];
  issueId: string;
  issueNumber: bigint;
  issueArchived: boolean;
  actorUserId: string | null;
  actorName: string | null;
  origin: BoardActivityOrigin;
  clientLabel: string | null;
}

/** The board-wide activity feed, newest first. */
export interface BoardFeedRepository {
  listBoardActivity(query: BoardFeedQuery): Promise<BoardFeedRecord[]>;
}

export interface BoardAssigneeRecord {
  memberId: string;
  name: string;
}

export interface BoardAssigneeQuery {
  organizationId: string;
  roles: BoardRolePolicy;
  /** Case-insensitive name substring, `!`-escaped, `%`-wrapped; or null. */
  namePattern: string | null;
  after: { name: string; memberId: string } | null;
  limit: number;
}

/** Who can read a board (docs/design/board-github.md § G2 contract): every
 *  workspace member on an open board; on a restricted one, all editors,
 *  admins and owners plus the viewers in its granted groups. Members with an
 *  unrecognized role are not counted (they read nothing). */
export interface BoardAudienceRecord {
  readMode: BoardReadMode;
  settingsRev: bigint;
  readers: { owners: number; admins: number; editors: number; viewers: number };
  groups: Array<{ id: string; name: string }>;
}

export interface BoardReadRepository {
  listBoards(query: BoardListQuery): Promise<BoardRecord[]>;
  findBoard(organizationId: string, boardId: string, scope: BoardReadScope): Promise<BoardRecord | null>;
  listGroupIds(organizationId: string, boardId: string): Promise<string[]>;
  findMemberId(organizationId: string, userId: string): Promise<string | null>;
  listIssues(query: BoardIssueListQuery): Promise<{ rows: BoardIssueReadRecord[]; total: number }>;
  /** The work counts for the base filters, in one read-only snapshot; a
   *  group that times out fails alone. */
  workSummary(query: BoardIssueFilterQuery): Promise<BoardWorkSummaryRecord>;
  findIssue(organizationId: string, boardId: string, issueId: string, roles: BoardRolePolicy): Promise<BoardIssueReadRecord | null>;
  listAssignees(query: BoardAssigneeQuery): Promise<BoardAssigneeRecord[]>;
  /** The board's audience; null for an unknown board. */
  audience(organizationId: string, boardId: string, roles: BoardRolePolicy): Promise<BoardAudienceRecord | null>;
}

// ---------------------------------------------------------------------------
// M1c writes. Every mutation runs in one BoardUnitOfWork transaction with
// lock order: organization row, then board, then issues by ID.

export interface BoardSettingsChange {
  name?: string;
  readMode?: BoardReadMode;
  /** Replaces the viewer grants when present. */
  groupIds?: readonly string[];
}

export interface BoardWriteRepository {
  /** Locks the workspace row (admission limits are counted under it). Taken
   *  first, before the receipt, to keep the lock order organization → board. */
  lockOrganization(organizationId: string): Promise<boolean>;
  countBoards(organizationId: string): Promise<number>;
  /** Includes active and retired Issues prefixes. Requires the workspace lock. */
  keyExists(organizationId: string, key: string): Promise<boolean>;
  /** How many of the IDs are groups of this workspace. */
  countGroups(organizationId: string, groupIds: readonly string[]): Promise<number>;
  createBoard(input: NewBoard): Promise<BoardRecord>;
  lockBoard(organizationId: string, boardId: string): Promise<BoardRecord | null>;
  listGroupIds(organizationId: string, boardId: string): Promise<string[]>;
  /** Applies the change and advances settings_rev by one. */
  updateBoardSettings(organizationId: string, boardId: string, change: BoardSettingsChange): Promise<BoardRecord>;
  /** Sets or clears archived_at and advances settings_rev by one. */
  setBoardArchived(organizationId: string, boardId: string, archived: boolean): Promise<BoardRecord>;
  /** S1k-6b: the workspace's root, held FOR KEY SHARE until the transaction
   *  ends, so it can't be removed before a new board's row references it;
   *  null for an unknown root. */
  lockRoot(organizationId: string, rootId: string): Promise<Root | null>;
  /** Board deletion: hides the board from every reader and writer. */
  markDeleting(organizationId: string, boardId: string): Promise<void>;
}

export interface BoardReceiptKey {
  organizationId: string;
  actorMemberId: string;
  operation: string;
  requestKey: string;
}

/** A receipt's stored outcome: result IDs and the original success status. */
export interface BoardReceiptResult {
  status: number;
  ids: Record<string, string>;
}

export type BoardReceiptAcquire =
  | { kind: "new" }
  | { kind: "replay"; result: BoardReceiptResult }
  | { kind: "key_reused" };

export interface BoardReceiptRepository {
  /** The actor's current workspace role, or null without a membership. */
  findMemberRole(organizationId: string, userId: string): Promise<string | null>;
  /** A committed receipt for this key, read without locking or taking it. */
  peek(key: BoardReceiptKey): Promise<{ inputHash: string; result: BoardReceiptResult; expired: boolean } | null>;
  /** The actor's principal lifecycle lock (KEY SHARE on their user row),
   *  taken before any organization, receipt or board lock, the same order
   *  membership and account deletion use. */
  lockActor(userId: string): Promise<void>;
  findMemberId(organizationId: string, userId: string): Promise<string | null>;
  /** Inserts the receipt for this key, or reports the committed one. A
   *  concurrent same-key request waits on the first transaction. Also
   *  prunes at most 100 of this tenant's expired receipts. */
  acquire(key: BoardReceiptKey, inputHash: string, expiresAt: Date): Promise<BoardReceiptAcquire>;
  complete(key: BoardReceiptKey, result: BoardReceiptResult): Promise<void>;
}

/** Request metadata for audit rows, extracted by the route. */
export interface BoardAuditRequest {
  ipAddress: string | null;
  userAgent: string | null;
}

/** Writes an audit row inside the mutation transaction, so a committed
 *  change always has its content-free audit event. */
export interface BoardAuditWriter {
  insert(row: AuditEvent & { id: string; createdAt: Date; metadata: Record<string, unknown> | null }): Promise<void>;
}

export interface BoardTransaction {
  ticketLinks: import("./board-ticket-ports").BoardTicketRepository;
  /** Reads inside the mutation's transaction, for live authority rechecks. */
  reads: BoardReadRepository;
  boards: BoardWriteRepository;
  issues: BoardIssueWriteRepository;
  comments: BoardCommentWriteRepository;
  receipts: BoardReceiptRepository;
  audit: BoardAuditWriter;
  /** Board image records, for uploads reserved under an upload receipt. */
  assets: BoardAssetRepository;
  jobs: BoardJobRepository;
  /** The board's states (docs/design/board-custom-states.md). */
  states: BoardStateRepository;
}

export type BoardUnitOfWork = UnitOfWork<BoardTransaction>;

/** A board's issue count, archived included, read from its file (the
 *  board issue limit; D8: there is no workspace-wide limit). */
export interface BoardIssueCountReader {
  countIssues(organizationId: string, boardId: string): Promise<number>;
}

/** The Postgres catalog's reads: boards, grants, members and assignees. */
export type BoardCatalogReads = Pick<BoardReadRepository, "listBoards" | "findBoard" | "listGroupIds" | "findMemberId" | "listAssignees" | "audience">;

/** A catalog operation's Postgres transaction (create, settings, archive,
 *  delete; S1l-3b): a board's data is in its file, never here. */
export interface BoardCatalogTransaction {
  reads: BoardCatalogReads;
  boards: BoardWriteRepository;
  receipts: BoardReceiptRepository;
  audit: BoardAuditWriter;
  jobs: BoardJobRepository;
}
export type BoardCatalogUnitOfWork = UnitOfWork<BoardCatalogTransaction>;

// ---------------------------------------------------------------------------
// M1c-2 issue writes, under the board lock (organization → board → issues).

export type BoardIssueField = "title" | "description" | "state" | "priority" | "assignee" | "dueDate";

export interface BoardIssuePatch {
  title?: string;
  description?: string;
  /** A state change names the state and its category, both or neither. */
  state?: BoardStateCode;
  stateId?: string;
  priority?: BoardPriority;
  assigneeMemberId?: string | null;
  dueDate?: string | null;
}

export type BoardActivityAction = "created" | "fields_updated" | "moved" | "archived" | "restored"
  | "comment_created" | "comment_updated" | "comment_redacted"
  // W1: sync, pull request and question actions (board-work-tracking § 4.5).
  | "source_closed" | "source_reopened" | "pr_linked" | "pr_unlinked" | "pr_state_changed"
  | "pr_checks_failing" | "pr_checks_recovered" | "pr_hidden" | "question_answered";

export type BoardCommentIntent = "comment" | "question";
export type BoardQuestionState = "open" | "answered" | "replaced";
export type BoardQuestionResolution = "reply" | "marked" | "replaced";

export interface BoardIssueWriteRepository {
  countBoardIssues(organizationId: string, boardId: string): Promise<number>;
  countWorkspaceIssues(organizationId: string): Promise<number>;
  /** Whether the member is live in the workspace with a write-capable role. */
  isAssignable(organizationId: string, memberId: string, roles: BoardRolePolicy): Promise<boolean>;
  lockIssue(organizationId: string, boardId: string, issueId: string): Promise<BoardIssueRecord | null>;
  /** Sets the last-work marker (§ 4.2) without touching `updated_at` or
   *  any revision. Callers hold the issue lock. */
  markWork(organizationId: string, boardId: string, issueId: string, userId: string, work: WorkAttribution): Promise<void>;
  /** Points the issue's open question at `commentId` (or clears it). */
  setOpenQuestion(organizationId: string, boardId: string, issueId: string, commentId: string | null): Promise<void>;
  /** Clears the pointer only while it still equals `commentId`; returns
   *  whether it did (Mark answered's atomic compare). */
  clearOpenQuestionIf(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<boolean>;
  /** Applies the fields and advances each changed field's revision; a
   *  state change also sets `state_changed_at`. */
  patchIssue(organizationId: string, boardId: string, issueId: string, patch: BoardIssuePatch): Promise<void>;
  /** Highest rank on the board other than `excludeId`, or null. */
  maxRank(organizationId: string, boardId: string, excludeId: string | null): Promise<bigint | null>;
  /** Highest rank strictly below `rank`, other than `excludeId`, or null. */
  predecessorRank(organizationId: string, boardId: string, rank: bigint, excludeId: string | null): Promise<bigint | null>;
  /** Every other row of the board in rank order (rebalance path only). */
  listRanks(organizationId: string, boardId: string, excludeId: string | null): Promise<{ id: string; rank: bigint }[]>;
  /** Rewrites neighbour ranks without touching their updated_at or revisions. */
  setRanks(organizationId: string, boardId: string, rows: readonly { id: string; rank: bigint }[]): Promise<void>;
  /** Moves the issue into the state (of category `state`); advances
   *  order_rev, and state_rev when the state changes. */
  moveIssue(organizationId: string, boardId: string, issueId: string, state: BoardStateCode, stateId: string, rank: bigint, stateChanged: boolean): Promise<void>;
  /** A manager's states edit (docs/design/board-custom-states.md): moves
   *  every issue in `fromStateId`, archived ones included, into the state,
   *  as a person's state change (state revision, state time and the
   *  person's fence), keeping each issue's place. Returns their IDs. */
  moveStateIssues(organizationId: string, boardId: string, fromStateId: string, state: BoardStateCode, stateId: string): Promise<string[]>;
  /** PRLINK L3: a state change a linked pull request made (not a person's), keeping the issue's place. */
  setStateFromPullRequest(organizationId: string, boardId: string, issueId: string, state: BoardStateCode, stateId: string): Promise<void>;
  insertIssueAt(input: NewBoardIssue, rank: bigint): Promise<BoardIssueRecord>;
  /** Allocates the next issue number under the already-held board lock. */
  allocateNumber(organizationId: string, boardId: string): Promise<bigint>;
  setIssueArchived(organizationId: string, boardId: string, issueId: string, archived: boolean): Promise<void>;
  /** G2: deletes the issue and everything that cascades with it. */
  deleteIssue(organizationId: string, boardId: string, issueId: string): Promise<void>;
  /** `work` defaults to a session. */
  insertActivity(organizationId: string, boardId: string, issueId: string, actorUserId: string | null, action: BoardActivityAction, fields: readonly string[], work?: WorkAttribution | SyncAttribution): Promise<void>;
}

// ---------------------------------------------------------------------------
// M1d comments and activity.

export interface BoardCommentRecord {
  organizationId: string;
  boardId: string;
  issueId: string;
  id: string;
  authorUserId: string | null;
  authorName: string | null;
  body: string | null;
  redactedAt: Date | null;
  bodyRev: bigint;
  createdAt: Date;
  updatedAt: Date;
  /** Exact `created_at` text for keyset cursors. */
  createdAtKey: string;
  origin: WorkAttribution["origin"];
  clientLabel: string | null;
  intent: BoardCommentIntent;
  /** Question resolution; null for plain comments. */
  question: {
    state: BoardQuestionState;
    reason: BoardQuestionResolution | null;
    resolvedAt: Date | null;
    resolvedByUserId: string | null;
    resolvedByName: string | null;
  } | null;
}

export interface BoardActivityRecord {
  sequence: bigint;
  action: BoardActivityAction;
  origin: BoardActivityOrigin;
  clientLabel: string | null;
  fields: string[];
  actorUserId: string | null;
  actorName: string | null;
  createdAt: Date;
}

export interface BoardCommentReadRepository {
  /** Ascending by (created_at, id), after the keyset. */
  listComments(organizationId: string, boardId: string, issueId: string, after: { createdAt: string; id: string } | null, limit: number, order?: "asc" | "desc"): Promise<BoardCommentRecord[]>;
  findComment(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<BoardCommentRecord | null>;
  /** Ascending by sequence, after the keyset. */
  listActivity(organizationId: string, boardId: string, issueId: string, afterSequence: bigint | null, limit: number): Promise<BoardActivityRecord[]>;
}

export interface BoardCommentWriteRepository {
  countComments(organizationId: string, boardId: string, issueId: string): Promise<number>;
  /** A question starts `open`; `work` defaults to a session. */
  insertComment(organizationId: string, boardId: string, issueId: string, id: string, authorUserId: string, body: string,
    options?: { work?: WorkAttribution; intent?: BoardCommentIntent }): Promise<void>;
  /** Records how an open question stopped being open (no-op otherwise). */
  resolveQuestion(organizationId: string, boardId: string, issueId: string, commentId: string,
    state: Exclude<BoardQuestionState, "open">, reason: BoardQuestionResolution, byUserId: string | null): Promise<void>;
  lockComment(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<BoardCommentRecord | null>;
  /** Replaces the body and advances body_rev. */
  updateBody(organizationId: string, boardId: string, issueId: string, commentId: string, body: string): Promise<void>;
  /** Nulls the body, sets redacted_at and advances body_rev. */
  redact(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<void>;
}
