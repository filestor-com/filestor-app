// The periodic outbox sweep (S1i-2, docs/design/board-storage-sqlite-r2.md
// section 5.1): one job per workspace drains every bucket board's outbox, so
// events a crash left behind after an upload still reach Postgres. It
// schedules itself every five minutes and resumes where a slice stopped.
import { BoardError } from "./board-errors";
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { BoardLocation } from "./board-store-ports";
import type { BoardOutboxDrainService } from "./board-outbox-drain.service";

export const BOARD_OUTBOX_SWEEP_KIND = "board.outbox.sweep";
export const BOARD_OUTBOX_SWEEP_INTERVAL_MS = 5 * 60_000;
/** Leave this much of the slice for committing progress. */
const SLICE_MARGIN_MS = 1_000;

/** Catalog facts: the workspace's bucket boards, in ID order. */
export interface BoardOutboxSweepCatalog {
  bucketBoards(organizationId: string): Promise<BoardLocation[]>;
}

export class BoardOutboxSweepConsumer implements BoardJobConsumer {
  readonly kind = BOARD_OUTBOX_SWEEP_KIND;
  readonly payloadVersions = [1] as const;

  constructor(
    private readonly drain: Pick<BoardOutboxDrainService, "drain">,
    private readonly catalog: BoardOutboxSweepCatalog,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const payload = slice.job.payload as { organizationId?: unknown } | null;
    if (!payload || payload.organizationId !== slice.job.organizationId) throw new BoardJobPayloadError();
    const cursor = slice.job.cursor as { after?: unknown } | null;
    const after = typeof cursor?.after === "string" ? cursor.after : null;
    const boards = (await this.catalog.bucketBoards(slice.job.organizationId))
      .sort((a, b) => a.boardId.localeCompare(b.boardId))
      .filter((b) => after === null || b.boardId > after);
    let lastDrained = after;
    for (const board of boards) {
      if (slice.signal.aborted || Date.now() > slice.deadline - SLICE_MARGIN_MS) {
        // Resume after the last board this pass drained.
        return { kind: "yield", cursor: { after: lastDrained } };
      }
      try {
        // Bounded by the slice: a large backlog is drained over several
        // slices, each resuming this board after its committed batches.
        const result = await this.drain.drain(board, { signal: slice.signal, deadline: slice.deadline - SLICE_MARGIN_MS });
        if (!result.done) return { kind: "yield", cursor: { after: lastDrained } };
      } catch (error) {
        // A corrupt or unreachable board fails alone: the sweep moves on, and
        // the board reports its storage state when opened.
        if (!(error instanceof BoardError)) throw error;
      }
      lastDrained = board.boardId;
    }
    return { kind: "yield", cursor: null, notBefore: new Date(this.now().getTime() + BOARD_OUTBOX_SWEEP_INTERVAL_MS) };
  }
}
