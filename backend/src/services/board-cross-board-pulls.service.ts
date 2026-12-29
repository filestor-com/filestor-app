// Cross-board pull request lookups (S1j-3, docs/design/board-storage-sqlite-r2.md
// section 15.5, amended). A stored pull request always belongs to its
// board's binding for the pull request's own repository, so the boards that
// can hold one are the boards with a binding on its repository: the binding
// catalog in Postgres routes the lookup, and no routing table is kept.
//
// A lookup merges each candidate board's own answer, read from its file, in
// board order then the adapter's keyset (S1l-3a: every board is in a root).
// A board whose storage fails is skipped, as the outbox sweep skips it; the
// 15-minute reconcile (P2b) covers what it missed.
import { BoardError } from "./board-errors";
import type { BoardPullRequestRepository, GitHubPrRefreshTarget, StoredPullRequestRef } from "./board-github-ports";

/** The lookups a workspace-wide caller needs. */
export type BoardPullRequestLookups = Pick<BoardPullRequestRepository, "findForRefresh">;

/** Catalog facts: a workspace's bucket boards binding a repository, by ID. */
export interface BoardPullRequestRouting {
  /** `live`: only bindings that still hold the repository's slot on the board. */
  bucketBoardsBinding(organizationId: string, repositoryId: number, options: { live: boolean; fromBoardId: string | null }): Promise<string[]>;
}

/** Runs the lookups against one bucket board's file (wired in S1k). */
export type ReadBucketBoardPulls = <T>(organizationId: string, boardId: string, read: (pulls: BoardPullRequestLookups) => Promise<T>) => Promise<T>;

const storageFailure = (error: unknown) => error instanceof BoardError && error.code.startsWith("BOARD_STORAGE_");
const byBoardThen = <T extends { boardId: string }>(key: (row: T) => string) => (a: T, b: T) =>
  a.boardId < b.boardId ? -1 : a.boardId > b.boardId ? 1 : key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

export class BoardCrossBoardPullRequests implements BoardPullRequestLookups {
  constructor(
    private readonly routing: BoardPullRequestRouting,
    private readonly readBucketBoard: ReadBucketBoardPulls,
  ) {}

  /** Each candidate board's answer, in board order; a storage failure skips the board. */
  private async *answers<T>(organizationId: string, boardIds: readonly string[], read: (pulls: BoardPullRequestLookups) => Promise<T[]>): AsyncGenerator<T[]> {
    for (const boardId of boardIds) {
      try {
        yield await this.readBucketBoard(organizationId, boardId, read);
      } catch (error) {
        if (!storageFailure(error)) throw error;
      }
    }
  }

  async findForRefresh(organizationId: string, target: GitHubPrRefreshTarget, after: { boardId: string; prId: string } | null, limit: number): Promise<StoredPullRequestRef[]> {
    const rows: StoredPullRequestRef[] = [];
    const boards = await this.routing.bucketBoardsBinding(organizationId, target.repositoryId, { live: false, fromBoardId: after?.boardId ?? null });
    let fromBuckets = 0;
    for await (const page of this.answers(organizationId, boards, (pulls) => pulls.findForRefresh(organizationId, target, after, limit))) {
      rows.push(...page);
      fromBuckets += page.length;
      // Boards come in ID order: later boards' rows sort after these.
      if (fromBuckets >= limit) break;
    }
    return rows.sort(byBoardThen((r) => r.prId)).slice(0, limit);
  }

}
