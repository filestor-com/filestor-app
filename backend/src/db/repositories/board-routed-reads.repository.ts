// Board reads outside a transaction (S1k-2, docs/design/board-storage-sqlite-r2.md
// section 15.7; S1l-3a): catalog reads go to Postgres; issue, comment,
// activity, feed and layout reads go to the board's file, through BoardStore.read
// on its latest committed database.
import type {
  BoardActivityRecord, BoardAssigneeQuery, BoardAssigneeRecord, BoardAudienceRecord, BoardCommentReadRepository, BoardCommentRecord,
  BoardFeedQuery, BoardFeedRecord, BoardFeedRepository, BoardIssueFilterQuery, BoardIssueListQuery, BoardIssueReadRecord, BoardListQuery,
  BoardIssueCountReader, BoardReadRepository, BoardReadScope, BoardRecord, BoardRolePolicy, BoardWorkSummaryRecord,
} from "../../services/board-ports";
import type { BoardStorageRoute } from "./board-storage-route";
import type { BoardDatabase } from "../../services/board-store-ports";
import { SqliteBoardCommentRepository } from "./board-sqlite/comment.repository";
import { SqliteBoardFeedRepository } from "./board-sqlite/feed.repository";
import { SqliteBoardIssueReadRepository, type BoardIssueReadFacts } from "./board-sqlite/issue-read.repository";
import { SqliteBoardStateRepository } from "./board-sqlite/state.repository";
import type { BoardLayoutReader, BoardLayoutRecord } from "../../services/board-state-ports";

export interface RoutedBoardReadsDeps {
  route: BoardStorageRoute;
  facts: BoardIssueReadFacts;
  /** The Postgres catalog: boards, grants, members and assignees. */
  catalog: Pick<BoardReadRepository, "listBoards" | "findBoard" | "listGroupIds" | "findMemberId" | "listAssignees" | "audience">;
  now?: () => Date;
}

export class StorageRoutedBoardReads implements BoardReadRepository, BoardCommentReadRepository, BoardFeedRepository, BoardIssueCountReader, BoardLayoutReader {
  constructor(private readonly deps: RoutedBoardReadsDeps) {}

  private get catalog() {
    return this.deps.catalog;
  }

  // Catalog reads: Postgres.
  listBoards(query: BoardListQuery): Promise<BoardRecord[]> { return this.catalog.listBoards(query); }
  findBoard(organizationId: string, boardId: string, scope: BoardReadScope): Promise<BoardRecord | null> { return this.catalog.findBoard(organizationId, boardId, scope); }
  listGroupIds(organizationId: string, boardId: string): Promise<string[]> { return this.catalog.listGroupIds(organizationId, boardId); }
  findMemberId(organizationId: string, userId: string): Promise<string | null> { return this.catalog.findMemberId(organizationId, userId); }
  listAssignees(query: BoardAssigneeQuery): Promise<BoardAssigneeRecord[]> { return this.catalog.listAssignees(query); }
  audience(organizationId: string, boardId: string, roles: BoardRolePolicy): Promise<BoardAudienceRecord | null> { return this.catalog.audience(organizationId, boardId, roles); }

  // Board data: the board's file.
  private issues(db: BoardDatabase, scope: { organizationId: string; boardId: string }) {
    return new SqliteBoardIssueReadRepository(db, scope, this.deps.facts, this.deps.now);
  }

  countIssues(organizationId: string, boardId: string): Promise<number> {
    return this.deps.route.read({ organizationId, boardId }, async (db, scope) => this.issues(db, scope).countIssues());
  }

  listIssues(query: BoardIssueListQuery): Promise<{ rows: BoardIssueReadRecord[]; total: number }> {
    return this.deps.route.read(query, (db, scope) => this.issues(db, scope).listIssues(query));
  }

  workSummary(query: BoardIssueFilterQuery): Promise<BoardWorkSummaryRecord> {
    return this.deps.route.read(query, (db, scope) => this.issues(db, scope).workSummary(query));
  }

  findIssue(organizationId: string, boardId: string, issueId: string, roles: BoardRolePolicy): Promise<BoardIssueReadRecord | null> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => this.issues(db, scope).findIssue(organizationId, boardId, issueId, roles));
  }

  listComments(organizationId: string, boardId: string, issueId: string, after: { createdAt: string; id: string } | null, limit: number, order?: "asc" | "desc"): Promise<BoardCommentRecord[]> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => new SqliteBoardCommentRepository(db, scope, this.deps.facts).listComments(organizationId, boardId, issueId, after, limit, order));
  }

  findComment(organizationId: string, boardId: string, issueId: string, commentId: string): Promise<BoardCommentRecord | null> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => new SqliteBoardCommentRepository(db, scope, this.deps.facts).findComment(organizationId, boardId, issueId, commentId));
  }

  listActivity(organizationId: string, boardId: string, issueId: string, afterSequence: bigint | null, limit: number): Promise<BoardActivityRecord[]> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => new SqliteBoardCommentRepository(db, scope, this.deps.facts).listActivity(organizationId, boardId, issueId, afterSequence, limit));
  }

  readLayout(organizationId: string, boardId: string): Promise<BoardLayoutRecord> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => new SqliteBoardStateRepository(db, scope).readLayout(organizationId, boardId));
  }

  listBoardActivity(query: BoardFeedQuery): Promise<BoardFeedRecord[]> {
    return this.deps.route.read(query, (db, scope) => new SqliteBoardFeedRepository(db, scope, this.deps.facts).listBoardActivity(query));
  }
}
