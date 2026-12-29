// GitHub reads from a board's file (S1k-2, docs/design/board-storage-sqlite-r2.md
// section 15.7; S1l-3a): an issue's linked pull requests, outside any
// transaction.
import type { BoardDatabase } from "../../services/board-store-ports";
import type {
  BoardPullRequestRepository, IssueLinkFacts, PullRequestReadRecord,
} from "../../services/board-github-ports";
import type { BoardScope, BoardStorageRoute } from "./board-storage-route";
import { SqliteBoardPullRequestRepository } from "./board-sqlite/pull-request.repository";
import type { BoardGitHubFacts } from "./board-sqlite/github-facts";

export type RoutedPullRequestReads = Pick<BoardPullRequestRepository, "issueLinkFacts" | "listIssuePullRequests" | "findExclusion" | "existingIssueIds">;

export class StorageRoutedGitHubReads implements RoutedPullRequestReads {
  constructor(private readonly deps: {
    route: BoardStorageRoute;
    facts: BoardGitHubFacts;
  }) {}

  private pulls(db: BoardDatabase, scope: BoardScope) {
    return new SqliteBoardPullRequestRepository(db, scope, this.deps.facts);
  }

  issueLinkFacts(organizationId: string, boardId: string, issueId: string): Promise<IssueLinkFacts | null> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => this.pulls(db, scope).issueLinkFacts(organizationId, boardId, issueId));
  }

  listIssuePullRequests(organizationId: string, boardId: string, issueId: string): Promise<PullRequestReadRecord[]> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => this.pulls(db, scope).listIssuePullRequests(organizationId, boardId, issueId));
  }

  findExclusion(organizationId: string, boardId: string, repositoryId: number, nodeId: string): Promise<Date | null> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => this.pulls(db, scope).findExclusion(organizationId, boardId, repositoryId, nodeId));
  }

  existingIssueIds(organizationId: string, boardId: string, issueIds: readonly string[]): Promise<string[]> {
    return this.deps.route.read({ organizationId, boardId }, (db, scope) => this.pulls(db, scope).existingIssueIds(organizationId, boardId, issueIds));
  }
}
