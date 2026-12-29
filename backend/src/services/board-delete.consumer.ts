// The board delete job (docs/design/board-deletion.md). A request marked the
// board deleting, so nothing reads or writes it any more. The job:
// - records a purge of the board's images (the cleanup job sweeps it at once,
//   after an hour, and finally a day or more later);
// - waits for the purge's final pass, because those sweeps reach the root
//   through the row, then deletes the board file and removes the row.
// The row's foreign keys cascade the board's Postgres data. Every step is
// safe to repeat.
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import type { NewBoardJob } from "./board-job-ports";
import type { BoardLocator } from "./board-persistence";
import type { BoardStore } from "./board-store-ports";

export const BOARD_DELETE_KIND = "board.delete";
export const BOARD_DELETE_VERSION = 1;

/** How long a bucket board's job waits between checks of its purge. */
const PURGE_RECHECK_MS = 15 * 60_000;

/** The delete job for one board, deduplicated per board. */
export function boardDeleteJob(organizationId: string, boardId: string): NewBoardJob {
  return { organizationId, kind: BOARD_DELETE_KIND, payloadVersion: BOARD_DELETE_VERSION, payload: { boardId }, dedupeKey: `board-delete:${boardId}` };
}

/** The catalog side of a board's deletion. */
export interface BoardDeletionRepository {
  /** Whether the board is deleting; null when its row is gone. */
  deleting(organizationId: string, boardId: string): Promise<boolean | null>;
  /** Records a purge of the board's images (with its cleanup job); null
   *  when the board never had any. */
  recordImagePurge(organizationId: string, boardId: string): Promise<string | null>;
  /** Whether the purge's final pass is done. */
  purgeFinished(purgeId: string): Promise<boolean>;
  /** Locks the row and, when it is still deleting, deletes it. */
  remove(organizationId: string, boardId: string): Promise<void>;
}

type Cursor = { purgeId: string | null } | null;

function parsePayload(value: unknown): { boardId: string } {
  const p = value as Record<string, unknown> | null;
  if (typeof p?.boardId === "string" && p.boardId.length > 0 && p.boardId.length <= 128) return { boardId: p.boardId };
  throw new BoardJobPayloadError();
}

function parseCursor(value: unknown): Cursor {
  if (value === null || value === undefined) return null;
  const c = value as Record<string, unknown>;
  if (c.purgeId === null || (typeof c.purgeId === "string" && c.purgeId.length > 0)) return { purgeId: c.purgeId as string | null };
  throw new BoardJobPayloadError();
}

export class BoardDeleteConsumer implements BoardJobConsumer {
  readonly kind = BOARD_DELETE_KIND;
  readonly payloadVersions = [BOARD_DELETE_VERSION] as const;

  constructor(private readonly deps: {
    deletion: BoardDeletionRepository;
    locator: BoardLocator;
    store: Pick<BoardStore, "destroy">;
    now?: () => Date;
  }) {}

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const org = slice.job.organizationId;
    const { boardId } = parsePayload(slice.job.payload);
    const deleting = await this.deps.deletion.deleting(org, boardId);
    if (deleting === null) return { kind: "done" };
    if (!deleting) return { kind: "cancel", code: "BOARD_NOT_DELETING" };
    const location = await this.deps.locator.locate(org, boardId);
    if (!location) return { kind: "done" };
    const cursor = parseCursor(slice.job.cursor);
    if (cursor === null) {
      // The purge is recorded once; the cursor remembers it.
      return { kind: "yield", cursor: { purgeId: await this.deps.deletion.recordImagePurge(org, boardId) } };
    }
    if (cursor.purgeId !== null && !await this.deps.deletion.purgeFinished(cursor.purgeId)) {
      const now = (this.deps.now ?? (() => new Date()))();
      return { kind: "yield", cursor, notBefore: new Date(now.getTime() + PURGE_RECHECK_MS) };
    }
    await this.deps.store.destroy(location);
    await this.deps.deletion.remove(org, boardId);
    return { kind: "done" };
  }
}
