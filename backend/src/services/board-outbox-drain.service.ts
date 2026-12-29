// Drains a bucket board's outbox into Postgres (S1i-2,
// docs/design/board-storage-sqlite-r2.md sections 5.1, 6 and 15.2). A bucket
// board's write commits its audit events, job enqueues and asset bookkeeping
// to the board file's outbox instead of Postgres; after the upload, this
// copies them over:
// - every row's signature and board are checked first (the reader refuses a
//   forged, edited, unsigned or transplanted row); a tampered outbox stops
//   the drain as BOARD_STORAGE_CORRUPT and nothing is applied;
// - each event's ID is claimed in the same Postgres transaction as its
//   effect, so an event is applied exactly once, even when a restored older
//   file rewinds its sequence counter;
// - a crash after the upload only delays events: every later open and the
//   periodic sweep drain again.
import { BoardError } from "./board-errors";
import type { BoardAuditWriter } from "./board-ports";
import type { BoardAssetRepository } from "./board-asset-ports";
import type { BoardJobRepository } from "./board-job-ports";
import type { BoardDatabase, BoardLocation, BoardOutboxRow, BoardStore } from "./board-store-ports";
import type { UnitOfWork } from "./unit-of-work";

/** The drain's Postgres side. */
export interface BoardOutboxDrainRepository {
  /** Records the event as applied; false when it already was. */
  claimEvent(organizationId: string, boardId: string, eventId: string): Promise<boolean>;
  /** Which of these event IDs were already applied (one query). */
  appliedEvents(organizationId: string, boardId: string, eventIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Raises the board's drained-sequence hint (never lowers it). */
  advanceDrained(organizationId: string, boardId: string, sequence: bigint): Promise<void>;
  drainedSequence(organizationId: string, boardId: string): Promise<bigint>;
}

export interface BoardOutboxDrainTransaction {
  drained: BoardOutboxDrainRepository;
  audit: BoardAuditWriter;
  jobs: Pick<BoardJobRepository, "enqueue">;
  assets: Pick<BoardAssetRepository, "insertWrite" | "settleWrite" | "insertPurge" | "recordPass" | "addDeleted">;
}

/** Reads a board file's outbox, verified; throws a BoardFileTamperedError
 *  (by name) for a row that fails its signature. */
export type BoardOutboxReader = (db: BoardDatabase, scope: { organizationId: string; boardId: string }) => {
  list(afterSequence: bigint, limit: number): BoardOutboxRow[];
};

const BATCH = 500;

/** A job slice's budget: the drain stops between batches when it is spent. */
export interface BoardOutboxDrainBudget {
  signal?: AbortSignal;
  /** Epoch milliseconds by which to stop. */
  deadline?: number;
}

export interface BoardOutboxDrainResult {
  applied: number;
  seen: number;
  /** False when the budget ran out first; draining again resumes. */
  done: boolean;
}

type Payload = Record<string, unknown>;
const date = (value: unknown) => new Date(String(value));

export class BoardOutboxDrainService {
  constructor(
    private readonly store: BoardStore,
    private readonly readOutbox: BoardOutboxReader,
    private readonly uow: UnitOfWork<BoardOutboxDrainTransaction>,
  ) {}

  /** Applies the board's outbox events not yet applied.
   *  - The whole pending outbox is read and verified from one snapshot of
   *    the file before anything is applied, so a tampered row anywhere stops
   *    the drain with nothing applied.
   *  - The whole outbox is read, never from a sequence position: a restored
   *    older file rewinds the sequence, so its new events may sit at or
   *    below a position already drained. Later writes trim drained rows, so
   *    the outbox stays small, and the events already applied are skipped
   *    with one lookup per batch.
   *  - Batches of 500 commit one by one, and the budget is checked between
   *    them: an exhausted budget returns `done: false`, and the next drain
   *    skips what the committed batches applied. */
  async drain(location: BoardLocation, budget: BoardOutboxDrainBudget = {}): Promise<BoardOutboxDrainResult> {
    const scope = { organizationId: location.root.organizationId, boardId: location.boardId };
    let rows: BoardOutboxRow[];
    try {
      rows = await this.store.read(location, (db) => {
        const reader = this.readOutbox(db, scope);
        let after = 0n;
        const all: BoardOutboxRow[] = [];
        for (;;) {
          const page = reader.list(after, BATCH);
          all.push(...page);
          if (page.length < BATCH) return all;
          after = page[page.length - 1]!.sequence;
        }
      });
    } catch (error) {
      if ((error as Error | null)?.name === "BoardFileTamperedError") throw new BoardError("BOARD_STORAGE_CORRUPT");
      throw error;
    }
    let applied = 0;
    let seen = 0;
    for (let start = 0; start < rows.length; start += BATCH) {
      if (budget.signal?.aborted || (budget.deadline !== undefined && Date.now() >= budget.deadline)) {
        return { applied, seen, done: false };
      }
      const batch = rows.slice(start, start + BATCH);
      applied += await this.uow.run(async (tx) => {
        const known = await tx.drained.appliedEvents(scope.organizationId, scope.boardId, batch.map((row) => row.eventId));
        let count = 0;
        for (const row of batch) {
          if (known.has(row.eventId)) continue;
          if (!(await tx.drained.claimEvent(scope.organizationId, scope.boardId, row.eventId))) continue;
          await this.apply(tx, scope.organizationId, row);
          count += 1;
        }
        await tx.drained.advanceDrained(scope.organizationId, scope.boardId, batch[batch.length - 1]!.sequence);
        return count;
      });
      seen += batch.length;
    }
    return { applied, seen, done: true };
  }

  private async apply(tx: BoardOutboxDrainTransaction, organizationId: string, row: BoardOutboxRow): Promise<void> {
    const p = row.payload as Payload;
    // The signature binds the row to this board's organization; its payload
    // must say the same, or the server wrote something it should not have.
    if (p.organizationId !== undefined && p.organizationId !== organizationId) throw new BoardError("BOARD_STORAGE_CORRUPT");
    switch (row.kind) {
      case "audit":
        await tx.audit.insert({ ...(p as unknown as Parameters<BoardAuditWriter["insert"]>[0]), id: row.eventId, createdAt: date(p.createdAt) });
        return;
      case "job":
        await tx.jobs.enqueue({
          id: row.eventId, organizationId, kind: String(p.kind), payloadVersion: Number(p.payloadVersion), payload: p.payload,
          dedupeKey: String(p.dedupeKey), availableAt: date(p.availableAt), ...(p.rearm === true ? { rearm: true } : {}),
        });
        return;
      case "asset_write":
        await tx.assets.insertWrite({
          id: String(p.id), organizationId, assetId: String(p.assetId), objectKey: String(p.objectKey),
          generation: BigInt(String(p.generation)), writeDeadline: date(p.writeDeadline),
        });
        return;
      case "asset_write_settle":
        await tx.assets.settleWrite(String(p.writeId), p.state === "uncertain" ? "uncertain" : "settled");
        return;
      case "asset_purge":
        await tx.assets.insertPurge({
          id: String(p.id), organizationId, reason: p.reason as never, sweepAfter: date(p.sweepAfter),
          target: p.target as { prefix: string } | { objectKeys: string[] },
        });
        return;
      case "asset_purge_pass":
        await tx.assets.recordPass(String(p.purgeId), p.pass as "immediate" | "first" | "final", Number(p.deleted), date(p.at));
        return;
      case "asset_purge_deleted":
        await tx.assets.addDeleted(String(p.purgeId), Number(p.deleted));
        return;
      case "binding_progress":
        // An import's page progress (S1k-5a). Imports were removed
        // (docs/design/board-github-imports-removed.md, PR 5a): a file not
        // yet migrated to v12 may still hold one; it is claimed and dropped.
        return;
    }
  }
}
