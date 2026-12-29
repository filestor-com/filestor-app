// Board work reads (docs/design/board-work-tracking.md § 5, W2): the
// board-wide activity feed and the work summary. Both authorize as reading
// the board. The summary takes the list's base filters and validation;
// each count equals the list total for those filters plus its definition.
import type { BoardAccessService, ReadableBoard } from "./board-access.service";
import { BOARD_ROLE_POLICY } from "./board-access.service";
import { cursorRank, cursorTimestamp, decodeCursor, encodeCursor, filterDigest } from "./board-cursor";
import { BoardError } from "./board-errors";
import type { BoardIssueBaseFilterInput, BoardIssueService } from "./board-issue.service";
import type { BoardActivityOrigin, BoardFeedRecord, BoardFeedRepository, BoardReadRepository, BoardWorkSummaryRecord } from "./board-ports";
import { pageSize } from "./board.service";
import type { RequestContext } from "./request-context";

const ORIGINS: readonly BoardActivityOrigin[] = ["session", "token", "github_sync"];

export interface BoardFeedResult {
  readable: ReadableBoard;
  items: BoardFeedRecord[];
  nextCursor: string | null;
}

export type BoardPrSummaryGroup =
  | { status: "ok"; withOpenPrs: number; withFailingChecks: number }
  | { status: "error"; code: "timeout" }
  | { status: "not_applicable" };

export interface BoardWorkSummaryResult {
  summary: BoardWorkSummaryRecord;
  /** § 5.2: not applicable on a board without a GitHub binding. */
  pullRequests: BoardPrSummaryGroup;
}

export class BoardWorkService {
  constructor(
    private readonly reads: BoardReadRepository,
    private readonly feed: BoardFeedRepository,
    private readonly access: BoardAccessService,
    private readonly issues: BoardIssueService,
  ) {}

  /** Newest first; `origin` filters and joins the cursor digest. */
  async listFeed(ctx: RequestContext, boardId: string, input: { origin?: string; limit?: number; cursor?: string }): Promise<BoardFeedResult> {
    const readable = await this.access.readableBoard(ctx, boardId);
    const origin = input.origin === undefined || input.origin === "" ? null : input.origin;
    if (origin !== null && !(ORIGINS as readonly string[]).includes(origin)) {
      throw new BoardError("BOARD_INVALID_QUERY", "origin must be session, token or github_sync");
    }
    const size = pageSize(input.limit);
    const digest = filterDigest({ list: "board-activity", boardId, origin });
    const after = decodeCursor(input.cursor, digest, 2);
    const rows = await this.feed.listBoardActivity({
      organizationId: readable.actor.organizationId, boardId, origin: origin as BoardActivityOrigin | null,
      after: after ? { createdAt: cursorTimestamp(after[0]!), sequence: cursorRank(after[1]!) } : null,
      limit: size + 1,
    });
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    return { readable, items: page, nextCursor: rows.length > size && last ? encodeCursor([last.createdAtKey, last.sequence.toString()], digest) : null };
  }

  async workSummary(ctx: RequestContext, boardId: string, input: BoardIssueBaseFilterInput): Promise<BoardWorkSummaryResult> {
    const readable = await this.access.readableBoard(ctx, boardId);
    const filters = await this.issues.resolveFilters(ctx, readable, input);
    const summary = await this.reads.workSummary({ organizationId: readable.actor.organizationId, roles: BOARD_ROLE_POLICY, ...filters });
    const group = summary.pullRequests;
    const pullRequests: BoardPrSummaryGroup = group.status === "error" ? group
      : group.bound ? { status: "ok", withOpenPrs: group.withOpenPrs, withFailingChecks: group.withFailingChecks }
        : { status: "not_applicable" };
    return { summary, pullRequests };
  }
}
