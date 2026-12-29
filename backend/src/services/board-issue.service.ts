// Board issue reads, search and the assignee picker (M1b; docs/design/
// board-m1-domain.md § Search and assignee lifecycle). Mutations arrive with
// M1c. Every page re-applies the tenant, readability and filters; cursors are
// bound to their filters.
import { BOARD_MEMBER_ID_PATTERN, BOARD_PRIORITIES, BOARD_PR_ROLLUP_FILTERS, BOARD_SEARCH_MAX, BOARD_STATE_CODES, type BoardPrRollupFilter } from "@filestor/shared/boards";
import { BOARD_ROLE_POLICY, type BoardAccessService, type ReadableBoard } from "./board-access.service";
import { BOARD_STATE_ID_PATTERN } from "./board-states";
import { cursorId, cursorRank, cursorTimestamp, decodeCursor, encodeCursor, filterDigest } from "./board-cursor";
import { BoardError } from "./board-errors";
import type {
  BoardAssigneeRecord, BoardIssueAssigneeFilter, BoardIssueReadRecord, BoardIssueSearch, BoardIssueSort,
  BoardIssueFilterQuery, BoardPriority, BoardReadRepository, BoardStateCode, WorkOrigin,
} from "./board-ports";
import { pageSize } from "./board.service";
import type { RequestContext } from "./request-context";

export interface BoardIssueListInput {
  /** Categories. */
  states?: readonly string[];
  /** Board states by ID (docs/design/board-custom-states.md § API). */
  stateIds?: readonly string[];
  priorities?: readonly number[];
  /** `me`, `unassigned` or a member ID. */
  assignee?: string;
  archived?: boolean;
  q?: string;
  /** `YYYY-MM-DD`: Done or Canceled since that UTC date. */
  closedSince?: string;
  lastWorkedVia?: string;
  awaitingInput?: boolean;
  /** Linked pull requests (docs/design/board-work-tracking.md § 5.3). */
  prRollup?: string;
  sort?: "rank" | "updated";
  limit?: number;
  cursor?: string;
}

/** The base filters the work summary accepts: the list's, without the
 *  ones its counts define (docs/design/board-work-tracking.md § 5.2). */
export type BoardIssueBaseFilterInput = Omit<BoardIssueListInput, "lastWorkedVia" | "awaitingInput" | "prRollup" | "sort" | "limit" | "cursor">;

/** Validated base filters, as the repository and the cursor digest take them. */
export type BoardIssueFilters = Omit<BoardIssueFilterQuery, "organizationId" | "roles">;

export interface BoardIssueListResult {
  readable: ReadableBoard;
  items: BoardIssueReadRecord[];
  nextCursor: string | null;
  total: number;
}

export interface BoardIssueDetail {
  readable: ReadableBoard;
  issue: BoardIssueReadRecord;
}

export interface BoardAssigneeListResult {
  items: BoardAssigneeRecord[];
  nextCursor: string | null;
}

const escapeLike = (text: string) => `%${text.replace(/[!%_]/g, (c) => `!${c}`)}%`;

/** Parses `q`: trimmed, at most BOARD_SEARCH_MAX characters, empty = none. A
 *  `KEY-n` or bare `n` query also matches that exact issue number. */
export function parseIssueSearch(q: string | undefined, boardKey: string): BoardIssueSearch | null {
  const text = (q ?? "").trim();
  if (text === "") return null;
  if (text.length > BOARD_SEARCH_MAX) throw new BoardError("BOARD_INVALID_QUERY", `q must be at most ${BOARD_SEARCH_MAX} characters`);
  const match = /^(?:([A-Za-z][A-Za-z0-9]{1,9})-)?(\d{1,18})$/.exec(text);
  const number = match && (match[1] === undefined || match[1].toUpperCase() === boardKey) ? BigInt(match[2]!) : null;
  return { text, likePattern: escapeLike(text), number: number !== null && number > 0n ? number : null };
}

function closedSince(value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  // An impossible date (month 13, day 32) parses as Invalid Date: check
  // the timestamp before serializing, then that it didn't roll over.
  const parsed = new Date(`${value}T00:00:00Z`);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
  if (!valid) throw new BoardError("BOARD_INVALID_QUERY", "closedSince must be a YYYY-MM-DD date");
  return value;
}

function lastWorkedVia(value: string | undefined): WorkOrigin | null {
  if (value === undefined || value === "") return null;
  if (value !== "session" && value !== "token") throw new BoardError("BOARD_INVALID_QUERY", "lastWorkedVia must be session or token");
  return value;
}

function prRollup(value: string | undefined): BoardPrRollupFilter | null {
  if (value === undefined || value === "") return null;
  if (!(BOARD_PR_ROLLUP_FILTERS as readonly string[]).includes(value)) {
    throw new BoardError("BOARD_INVALID_QUERY", "prRollup must be open, failing, awaiting_review or merged_open_issue");
  }
  return value as BoardPrRollupFilter;
}

function states(values: readonly string[] | undefined): BoardStateCode[] | null {
  if (!values || values.length === 0) return null;
  if (!values.every((v) => (BOARD_STATE_CODES as readonly string[]).includes(v))) throw new BoardError("BOARD_INVALID_QUERY", "Unknown state");
  return [...new Set(values as BoardStateCode[])].sort();
}

/** A malformed state ID is refused; a well-formed one the board doesn't
 *  have lists nothing, as a member ID that names no member does. */
function stateIds(values: readonly string[] | undefined): string[] | null {
  if (!values || values.length === 0) return null;
  if (!values.every((v) => BOARD_STATE_ID_PATTERN.test(v))) throw new BoardError("BOARD_INVALID_QUERY", "Invalid state ID");
  return [...new Set(values)].sort();
}

function priorities(values: readonly number[] | undefined): BoardPriority[] | null {
  if (!values || values.length === 0) return null;
  if (!values.every((v) => (BOARD_PRIORITIES as readonly number[]).includes(v))) throw new BoardError("BOARD_INVALID_QUERY", "Unknown priority");
  return [...new Set(values as BoardPriority[])].sort();
}

export class BoardIssueService {
  constructor(private readonly reads: BoardReadRepository, private readonly access: BoardAccessService) {}

  private async assigneeFilter(ctx: RequestContext, value: string | undefined): Promise<BoardIssueAssigneeFilter | null> {
    if (value === undefined || value === "") return null;
    if (value === "unassigned") return { kind: "unassigned" };
    if (value === "me") {
      const memberId = await this.reads.findMemberId(ctx.organizationId, ctx.user.id);
      return { kind: "member", memberId: memberId ?? "" };
    }
    // A typo such as `nobody` is refused rather than matching nothing; a
    // well-formed ID that names no assignable member still lists nothing
    // (docs/design/fix-66-board-assignee-filter.md).
    if (!BOARD_MEMBER_ID_PATTERN.test(value)) throw new BoardError("BOARD_INVALID_QUERY", "assignee must be me, unassigned or a member ID");
    return { kind: "member", memberId: value.toLowerCase() };
  }

  /** The list's base filter validation, shared with the work summary. */
  async resolveFilters(ctx: RequestContext, readable: ReadableBoard, input: BoardIssueBaseFilterInput): Promise<BoardIssueFilters> {
    return {
      boardId: readable.board.id,
      states: states(input.states),
      stateIds: stateIds(input.stateIds),
      priorities: priorities(input.priorities),
      assignee: await this.assigneeFilter(ctx, input.assignee),
      includeArchived: input.archived === true,
      search: parseIssueSearch(input.q, readable.board.key),
      closedSince: closedSince(input.closedSince),
    };
  }

  async listIssues(ctx: RequestContext, boardId: string, input: BoardIssueListInput): Promise<BoardIssueListResult> {
    const readable = await this.access.readableBoard(ctx, boardId);
    const size = pageSize(input.limit);
    const filters = {
      ...await this.resolveFilters(ctx, readable, input),
      lastWorkedVia: lastWorkedVia(input.lastWorkedVia),
      awaitingInput: input.awaitingInput === true,
      prRollup: prRollup(input.prRollup),
      sort: input.sort ?? "rank",
    };
    // State IDs join the digest only when filtered on, so cursors issued
    // before they existed stay valid.
    const { stateIds: byStateId, ...digested } = filters;
    const digest = filterDigest({ list: "issues", ...digested, search: filters.search?.text ?? null, ...(byStateId ? { stateIds: byStateId } : {}) });
    const after = decodeCursor(input.cursor, digest, 2);
    let sort: BoardIssueSort;
    // Cursor values are validated before they reach SQL casts.
    if (filters.sort === "updated") {
      sort = { kind: "updated", afterUpdatedAt: after ? cursorTimestamp(after[0]!) : null, afterId: after ? cursorId(after[1]!) : null };
    } else {
      sort = { kind: "rank", afterRank: after ? cursorRank(after[0]!) : null, afterId: after ? cursorId(after[1]!) : null };
    }
    const { rows, total } = await this.reads.listIssues({
      organizationId: readable.actor.organizationId, boardId, roles: BOARD_ROLE_POLICY,
      states: filters.states, stateIds: filters.stateIds, priorities: filters.priorities, assignee: filters.assignee,
      includeArchived: filters.includeArchived, search: filters.search, closedSince: filters.closedSince,
      lastWorkedVia: filters.lastWorkedVia, awaitingInput: filters.awaitingInput, prRollup: filters.prRollup, sort, limit: size + 1,
    });
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    const nextCursor = rows.length > size && last
      ? encodeCursor(filters.sort === "updated" ? [last.updatedAtKey, last.id] : [last.rank.toString(), last.id], digest)
      : null;
    return { readable, items: page, nextCursor, total };
  }

  async getIssue(ctx: RequestContext, boardId: string, issueId: string): Promise<BoardIssueDetail> {
    const readable = await this.access.readableBoard(ctx, boardId);
    const issue = await this.reads.findIssue(readable.actor.organizationId, boardId, issueId, BOARD_ROLE_POLICY);
    if (!issue) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
    return { readable, issue };
  }

  /** Editors and managers only: live write-capable members by name, no email. */
  async listAssignees(ctx: RequestContext, boardId: string, input: { q?: string; limit?: number; cursor?: string }): Promise<BoardAssigneeListResult> {
    const readable = await this.access.readableBoard(ctx, boardId);
    if (readable.actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    const size = pageSize(input.limit);
    const q = (input.q ?? "").trim();
    if (q.length > BOARD_SEARCH_MAX) throw new BoardError("BOARD_INVALID_QUERY", `q must be at most ${BOARD_SEARCH_MAX} characters`);
    const digest = filterDigest({ list: "assignees", boardId, q });
    const after = decodeCursor(input.cursor, digest, 2);
    const rows = await this.reads.listAssignees({
      organizationId: readable.actor.organizationId, roles: BOARD_ROLE_POLICY,
      namePattern: q === "" ? null : escapeLike(q),
      after: after ? { name: after[0]!, memberId: cursorId(after[1]!) } : null, limit: size + 1,
    });
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    return { items: page, nextCursor: rows.length > size && last ? encodeCursor([last.name, last.memberId], digest) : null };
  }
}
