// The bucket transaction (S1k-1, docs/design/board-storage-sqlite-r2.md
// section 15.3): a BoardTransaction over one board database snapshot.
// - reads: catalog reads from the Postgres pool; issue reads over the file.
// - boards: lockBoard reads the catalog row without a lock and
//   lockOrganization is a no-op, because the store serializes the board;
//   catalog writes are refused (they are catalog operations, section 5).
// - the outbox: before the use case runs, the rows of events Postgres has
//   already applied are removed, by event ID (Codex review on #679), so the
//   outbox stays small and each drain reads only recent events.
// - issues, comments, receipts, states and assets: the board-file adapters; asset
//   bookkeeping writes go through the outbox.
// - audit: the outbox. jobs: enqueue goes through the outbox; any other
//   job call is refused.
// The callback may run again after a lost race, so nothing here writes
// Postgres (section 15.2).
import type { BoardDatabase, BoardRecordSigner } from "../../../services/board-store-ports";
import type { BoardCatalogReads, BoardReadRepository, BoardRecord, BoardTransaction, BoardWriteRepository } from "../../../services/board-ports";
import type { BoardJobRepository } from "../../../services/board-job-ports";
import type { BoardAssetBookkeeping } from "../../../services/board-asset-ports";
import { SqliteBoardAssetRepository } from "./asset.repository";
import { SqliteBoardCommentRepository } from "./comment.repository";
import { SqliteBoardIssueReadRepository, type BoardIssueReadFacts } from "./issue-read.repository";
import { SqliteBoardIssueWriteRepository, type BoardIssueWriteFacts } from "./issue-write.repository";
import { SqliteBoardAssetBookkeepingOutbox, SqliteBoardAuditOutbox, SqliteBoardJobOutbox, SqliteBoardOutbox } from "./outbox.repository";
import { SqliteBoardReceiptRepository, type BoardReceiptFacts } from "./receipt.repository";
import { SqliteBoardStateRepository } from "./state.repository";
import { SqliteBoardTickets } from "./ticket-links.repository";

export interface BucketBoardTransactionDeps {
  facts: BoardIssueReadFacts & BoardIssueWriteFacts & BoardReceiptFacts;
  signer: BoardRecordSigner;
  /** Catalog reads, outside any transaction. */
  catalog: BoardCatalogReads;
  /** The catalog row, read without a lock (Codex review on #679). */
  boardRow: { readBoard(organizationId: string, boardId: string): Promise<BoardRecord | null> } & Pick<BoardWriteRepository, "listGroupIds">;
  /** Which of these outbox events Postgres has applied (the drain's record). */
  appliedEvents(organizationId: string, boardId: string, eventIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** The bookkeeping reads that stay in Postgres. */
  assetBookkeeping: Pick<BoardAssetBookkeeping, "lockWrite" | "latestWriteDeadline" | "findPurge">;
  now?: () => Date;
}

const refused = (what: string) => (): never => {
  throw new Error(`${what} is not available inside a board file write`);
};

export async function bucketBoardTransaction(db: BoardDatabase, scope: { organizationId: string; boardId: string }, deps: BucketBoardTransactionDeps): Promise<BoardTransaction> {
  const now = deps.now ?? (() => new Date());
  const outbox = new SqliteBoardOutbox(db, scope, deps.signer);
  const pending = outbox.eventIds();
  if (pending.length > 0) outbox.deleteEvents(await deps.appliedEvents(scope.organizationId, scope.boardId, pending));
  const issueReads = new SqliteBoardIssueReadRepository(db, scope, deps.facts, now);
  const sameBoard = (organizationId: string, boardId: string) => {
    if (organizationId !== scope.organizationId || boardId !== scope.boardId) throw new Error("Board database opened for another board");
  };
  const reads: BoardReadRepository = {
    listBoards: (query) => deps.catalog.listBoards(query),
    findBoard: (organizationId, boardId, readScope) => deps.catalog.findBoard(organizationId, boardId, readScope),
    listGroupIds: (organizationId, boardId) => deps.catalog.listGroupIds(organizationId, boardId),
    findMemberId: (organizationId, userId) => deps.catalog.findMemberId(organizationId, userId),
    listAssignees: (query) => deps.catalog.listAssignees(query),
    audience: (organizationId, boardId, roles) => deps.catalog.audience(organizationId, boardId, roles),
    listIssues: (query) => issueReads.listIssues(query),
    workSummary: (query) => issueReads.workSummary(query),
    findIssue: (organizationId, boardId, issueId, roles) => issueReads.findIssue(organizationId, boardId, issueId, roles),
  };
  const boards: BoardWriteRepository = {
    lockOrganization: async () => true,
    lockBoard: async (organizationId, boardId) => {
      sameBoard(organizationId, boardId);
      return deps.boardRow.readBoard(organizationId, boardId);
    },
    listGroupIds: (organizationId, boardId) => deps.boardRow.listGroupIds(organizationId, boardId),
    countBoards: refused("countBoards"),
    keyExists: refused("keyExists"),
    countGroups: refused("countGroups"),
    createBoard: refused("createBoard"),
    updateBoardSettings: refused("updateBoardSettings"),
    setBoardArchived: refused("setBoardArchived"),
    lockRoot: refused("lockRoot"),
    markDeleting: refused("markDeleting"),
  };
  const jobOutbox = new SqliteBoardJobOutbox(outbox, now);
  const jobs: BoardJobRepository = {
    enqueue: (job) => {
      if (job.organizationId !== scope.organizationId) throw new Error("Job for another workspace");
      return jobOutbox.enqueue(job);
    },
    claim: refused("jobs.claim"),
    checkpoint: refused("jobs.checkpoint"),
    extendLease: refused("jobs.extendLease"),
    transition: refused("jobs.transition"),
    requeue: refused("jobs.requeue"),
    find: refused("jobs.find"),
    prune: refused("jobs.prune"),
  };
  const comments = new SqliteBoardCommentRepository(db, scope, deps.facts, now);
  return {
    reads,
    boards,
    issues: new SqliteBoardIssueWriteRepository(db, scope, deps.facts, now),
    comments,
    receipts: new SqliteBoardReceiptRepository(db, scope, deps.facts, deps.signer, now),
    audit: new SqliteBoardAuditOutbox(outbox),
    assets: new SqliteBoardAssetRepository(db, scope, new SqliteBoardAssetBookkeepingOutbox(outbox, deps.assetBookkeeping), now),
    jobs,
    states: new SqliteBoardStateRepository(db, scope),
    ticketLinks: new SqliteBoardTickets(db),
  };
}
