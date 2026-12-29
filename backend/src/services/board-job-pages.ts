// Fenced job pages (S1k-5, docs/design/board-storage-sqlite-r2.md sections 6
// and 15.7; S1l-3a). A board-writing job commits each page with its cursor.
// The board data goes in a write of the board's file, which first takes
// over the job's file checkpoint (S1j-4), checks the cursor the run read is
// still current, and records the next cursor there. A stale worker cannot
// publish: its takeover or its checkpoint is refused, or its upload loses
// the compare-and-swap. The control-plane rows (binding progress and state,
// follow-up jobs) then go in their own Postgres transaction, with the cursor
// as a hint. A crash between the two leaves the page in the file; the retry
// resumes after it, so each step must tolerate a lost control part
// (progress counts) or redo it (state changes).
import type { BoardJobFence, BoardJobRun } from "./board-job-ports";
import type { BoardPullRequestRepository, GitHubControlTransaction, GitHubControlUnitOfWork, GitHubImportTransaction } from "./board-github-ports";
import type { BoardPersistence } from "./board-persistence";
import type { BoardWriteOptions } from "./board-store-ports";

/** A job's file checkpoint on its board; null before the job's first page. */
export interface BoardJobStorage {
  checkpoint: { generation: bigint; epoch: bigint; cursor: unknown; finished: boolean } | null;
}

/** The GitHub records a job reads outside a page write. */
export interface BoardJobReads {
  pulls: BoardPullRequestRepository;
}

/** What a job reads from a board's file outside a page write. An unknown
 *  board reads as an empty one. */
export interface BoardJobFileReads {
  storage(organizationId: string, boardId: string, jobId: string): Promise<BoardJobStorage>;
  /** Runs `read` over the board's GitHub records, read-only. */
  github<T>(organizationId: string, boardId: string, read: (records: BoardJobReads) => Promise<T>): Promise<T>;
}

/** The run's lease moved on: the page rolls back. */
export class BoardJobLeaseLost extends Error {
  constructor() {
    super("Job lease lost");
    this.name = "BoardJobLeaseLost";
  }
}

export interface BoardJobPage {
  readonly organizationId: string;
  readonly boardId: string;
  readonly fence: BoardJobFence;
  readonly run: BoardJobRun;
  /** The cursor the run resumes from; advanced by each committed page. */
  cursor: unknown;
}

const sameCursor = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const resolve = (next: unknown | (() => unknown)): unknown => (typeof next === "function" ? (next as () => unknown)() : next);

export class BoardJobPages {
  constructor(private readonly deps: {
    /** The Postgres control plane: binding progress, follow-up jobs and the job's cursor. */
    control: GitHubControlUnitOfWork;
    boards: BoardPersistence<GitHubImportTransaction>;
    files: BoardJobFileReads;
  }) {}

  /** Where the run resumes: the board's file checkpoint, for this run's
   *  generation (a newer generation starts over). */
  async start(organizationId: string, boardId: string, fence: BoardJobFence, run: BoardJobRun): Promise<BoardJobPage> {
    const { checkpoint } = await this.deps.files.storage(organizationId, boardId, run.jobId);
    const cursor = checkpoint && checkpoint.generation === run.generation ? checkpoint.cursor : null;
    return { organizationId, boardId, fence, run, cursor };
  }

  /** Commits one page: `board` writes board data (and may write audit and
   *  enqueue jobs through the outbox), `control` the Postgres control-plane
   *  rows. `next` may be a function, evaluated once `board` has run (S1k-5b:
   *  sync's next cursor depends on what the page produced). `final` marks the
   *  run's checkpoint finished, keeping it as the fencing watermark. */
  async commit<R>(page: BoardJobPage, next: unknown | (() => unknown), board: (tx: GitHubImportTransaction) => Promise<R>,
    control: (tx: GitHubControlTransaction, result: R) => Promise<void>, options: { final?: boolean } = {}): Promise<R> {
    const uow = await this.deps.boards.forBoard(page.organizationId, page.boardId);
    if (!uow) throw new Error("Board not found");
    let cursor: unknown = null;
    const result = await uow.run(async (tx) => {
      const checkpoints = tx.fileCheckpoints;
      if (!checkpoints) throw new Error("A board's transaction has no file checkpoints");
      const taken = await checkpoints.takeOver(page.run);
      if (!taken || !sameCursor(taken.cursor, page.cursor)) throw new BoardJobLeaseLost();
      const r = await board(tx);
      cursor = resolve(next);
      if (!await checkpoints.checkpoint(page.run, cursor ?? null)) throw new BoardJobLeaseLost();
      if (options.final && !await checkpoints.finish(page.run)) throw new BoardJobLeaseLost();
      return r;
    });
    page.cursor = cursor;
    await this.deps.control.run(async (tx) => {
      await control(tx, result);
      // A hint: the file's checkpoint is the run's authority.
      await tx.jobs.checkpoint(page.fence, cursor);
    });
    return result;
  }

  /** Marks the run's checkpoint finished when the run ends on a read that
   *  found nothing left, so no page could be final. Fenced like a page: the
   *  takeover and the cursor must still be this run's. */
  async finish(page: BoardJobPage): Promise<void> {
    const uow = await this.deps.boards.forBoard(page.organizationId, page.boardId);
    if (!uow) throw new Error("Board not found");
    await uow.run(async (tx) => {
      const checkpoints = tx.fileCheckpoints;
      if (!checkpoints) throw new Error("A board's transaction has no file checkpoints");
      const taken = await checkpoints.takeOver(page.run);
      if (!taken || !sameCursor(taken.cursor, page.cursor)) throw new BoardJobLeaseLost();
      if (!await checkpoints.finish(page.run)) throw new BoardJobLeaseLost();
    });
  }

  /** S1k-5d: one step of a job whose board writes may repeat, or land after
   *  its lease moved on, without harm: each rechecks what it touches, and
   *  re-armed jobs coalesce. The cursor stays the job's, in Postgres. The
   *  board's file is written only when `board` is given (and the board is
   *  still there), so a quiet step costs no upload; then `control` and the
   *  fenced cursor. A lost lease rolls back only the latter. */
  async apply(organizationId: string, boardId: string, fence: BoardJobFence, next: unknown,
    board: ((tx: GitHubImportTransaction) => Promise<void>) | null, control: (tx: GitHubControlTransaction) => Promise<void>,
    options: BoardWriteOptions = {}): Promise<void> {
    if (board) {
      // `compact` (S1k-5f): a step that removes text leaves no free pages (section 7).
      const uow = await this.deps.boards.forBoard(organizationId, boardId, options);
      if (uow) await uow.run(board);
    }
    await this.deps.control.run(async (tx) => {
      await control(tx);
      if (!await tx.jobs.checkpoint(fence, next)) throw new BoardJobLeaseLost();
    });
  }

  /** S1k-5e: one board write with no cursor, for a write that may repeat
   *  without harm (it rechecks what it touches). An unknown board is skipped. */
  async write(organizationId: string, boardId: string, fn: (tx: GitHubImportTransaction) => Promise<void>): Promise<void> {
    const uow = await this.deps.boards.forBoard(organizationId, boardId);
    if (uow) await uow.run(fn);
  }

  /** Reads a board's GitHub records outside a page write. Needs no page: a
   *  job may read before its run starts. An unknown board reads as empty. */
  read<T>(organizationId: string, boardId: string, read: (records: BoardJobReads) => Promise<T>): Promise<T> {
    return this.deps.files.github(organizationId, boardId, read);
  }
}
