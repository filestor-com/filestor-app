// A board's data unit of work (S1k-1, docs/design/board-storage-sqlite-r2.md
// sections 15.1 to 15.3; S1l-3a): every board lives in one database file in
// its workspace's root, and a use case asks for one board's write of it.
// Catalog operations (create, settings, archive) keep the Postgres unit of
// work.
import type { BoardJobRepository, NewBoardJob } from "./board-job-ports";
import type { BoardTransaction } from "./board-ports";
import type { BoardDatabase, BoardLocation, BoardStore, BoardWriteOptions } from "./board-store-ports";
import { BOARD_OUTBOX_SWEEP_KIND } from "./board-outbox-sweep.consumer";
import type { UnitOfWork } from "./unit-of-work";

/** Catalog facts: where a board's file lives; null for an unknown board,
 *  or one not in a root (a Postgres board left from development, until
 *  S1l-4 removes them). */
export interface BoardLocator {
  locate(organizationId: string, boardId: string): Promise<BoardLocation | null>;
}

/** `Tx` is the use case's transaction: the board transaction, or a wider
 *  one such as the GitHub transaction (S1k-4a). */
export interface BoardPersistence<Tx = BoardTransaction> {
  /** The board's unit of work over its file; null for an unknown board.
   *  `compact` rebuilds the file before upload, so removed text leaves no
   *  free pages (section 7). */
  forBoard(organizationId: string, boardId: string, options?: BoardWriteOptions): Promise<UnitOfWork<Tx> | null>;
}

/** Binds a bucket transaction over one board database (section 15.3). */
export type BucketBoardTransactionFactory<Tx = BoardTransaction> = (db: BoardDatabase, scope: { organizationId: string; boardId: string }) => Promise<Tx>;

/** What follows a bucket board's upload (S1i-2). */
export interface BoardFileAfterWrite {
  /** Applies the board's outbox to Postgres. */
  drain(location: BoardLocation): Promise<unknown>;
  /** Enqueues the workspace's outbox sweep (deduplicated per workspace). */
  jobs: Pick<BoardJobRepository, "enqueue">;
  /** A drain that failed after a committed upload; the sweep retries it. */
  onDrainError(location: BoardLocation, error: unknown): void;
}

/** The workspace's periodic outbox sweep, one job per workspace. */
export function outboxSweepJob(organizationId: string): NewBoardJob {
  return { organizationId, kind: BOARD_OUTBOX_SWEEP_KIND, payloadVersion: 1, payload: { organizationId }, dedupeKey: "outbox-sweep", rearm: true };
}

/** One bucket board's unit of work: the callback runs inside
 *  `BoardStore.write` (it may run again after a lost race, so it writes
 *  nothing outside the file), then the outbox is drained before `run`
 *  returns, so the rest of the request sees its audit rows and jobs. The
 *  sweep is enqueued before the write: whatever happens after the upload, a
 *  later drain applies its events. */
export class BoardFileUnitOfWork<Tx> implements UnitOfWork<Tx> {
  constructor(
    private readonly store: BoardStore,
    private readonly location: BoardLocation,
    private readonly bind: (db: BoardDatabase) => Promise<Tx>,
    private readonly after: BoardFileAfterWrite,
    private readonly options?: BoardWriteOptions,
  ) {}

  async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    await this.after.jobs.enqueue(outboxSweepJob(this.location.root.organizationId));
    const result = await this.store.write(this.location, async (db) => fn(await this.bind(db)), this.options);
    try {
      await this.after.drain(this.location);
    } catch (error) {
      // The upload is committed; the sweep applies its events later.
      this.after.onDrainError(this.location, error);
    }
    return result;
  }
}

export class BoardFilePersistence<Tx = BoardTransaction> implements BoardPersistence<Tx> {
  constructor(
    private readonly locator: BoardLocator,
    private readonly store: BoardStore,
    private readonly bucketTransaction: BucketBoardTransactionFactory<Tx>,
    private readonly after: BoardFileAfterWrite,
  ) {}

  async forBoard(organizationId: string, boardId: string, options?: BoardWriteOptions): Promise<UnitOfWork<Tx> | null> {
    const location = await this.locator.locate(organizationId, boardId);
    if (!location) return null;
    const scope = { organizationId, boardId };
    return new BoardFileUnitOfWork(this.store, location, (db) => this.bucketTransaction(db, scope), this.after, options);
  }
}
