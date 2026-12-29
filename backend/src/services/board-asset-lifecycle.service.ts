// Board image lifecycles (docs/design/board-assets.md § Upload and read
// endpoints, Cleanup and lifecycle): quota reservation with its write intent
// and pending-cleanup job, finalization, failure and removal into a durable
// purge. Each runs in one transaction; A1b's upload use case composes them
// with the decode slot, the processor and the store.
import {
  BOARD_ASSET_CLEANUP_KIND,
  BOARD_IMAGE_MAX_OUTPUT_BYTES,
  boardAssetObjectKey,
  isBoardAssetKey,
  parseBoardAssetKey,
  type BoardAssetBookkeeping,
  type BoardAssetCleanupPayload,
  type BoardAssetRecord,
  type BoardAssetRepository,
  type NormalizedBoardImage,
} from "./board-asset-ports";
import type { BoardJobRepository } from "./board-job-ports";
import type { UnitOfWork } from "./unit-of-work";

export interface BoardAssetTransaction {
  assets: BoardAssetRepository;
  jobs: BoardJobRepository;
}
export type BoardAssetUnitOfWork = UnitOfWork<BoardAssetTransaction>;

/** Postgres's side of a board's images (S1l-4a): write intents and purges. */
export interface BoardAssetBookkeepingTransaction {
  assets: BoardAssetBookkeeping;
}
export type BoardAssetBookkeepingUnitOfWork = UnitOfWork<BoardAssetBookkeepingTransaction>;

export const BOARD_ASSET_BOARD_QUOTA = 1024 * 1024 * 1024;
export const BOARD_ASSET_WORKSPACE_QUOTA = 10 * 1024 * 1024 * 1024;
/** The producer deadline for one admitted object write. */
export const BOARD_ASSET_WRITE_DEADLINE_MS = 60_000;
/** Incomplete uploads become eligible for cleanup after this long. */
export const BOARD_ASSET_PENDING_CLEANUP_MS = 24 * 60 * 60 * 1000;

export class BoardAssetQuotaError extends Error {
  constructor() { super("BOARD_ASSET_QUOTA"); this.name = "BoardAssetQuotaError"; }
}

export interface ReserveInput {
  organizationId: string;
  boardId: string;
  issueId: string;
  originalName: string | null;
  createdByMemberId: string | null;
}

export interface ReservedUpload {
  assetId: string;
  objectKey: string;
  writeId: string;
  writeDeadline: Date;
}

export type FinalizeResult =
  | { kind: "ready" }
  /** The asset was removed, failed or the intent expired: nothing is marked
   *  ready, and the written object stays covered by a purge or cleanup. */
  | { kind: "refused" };

/** Creates a purge for exact keys after removing their rows, with T the
 *  later of now and their latest admitted write deadline. */
async function tombstone(tx: BoardAssetTransaction, organizationId: string, asset: BoardAssetRecord, reason: "asset_delete" | "upload_abandoned", now: Date): Promise<string> {
  const latest = await tx.assets.latestWriteDeadline([asset.objectKey]);
  const purgeId = crypto.randomUUID();
  await tx.assets.insertPurge({
    id: purgeId, organizationId, reason, target: { objectKeys: [asset.objectKey] },
    sweepAfter: latest && latest > now ? latest : now,
  });
  await tx.assets.deleteAsset(organizationId, asset.id);
  const payload: BoardAssetCleanupPayload = { type: "purge", purgeId };
  const { job } = await tx.jobs.enqueue({ organizationId, kind: BOARD_ASSET_CLEANUP_KIND, payloadVersion: 1, payload, dedupeKey: `purge:${purgeId}` });
  return job.id;
}

/** The board's unit of work over its file; null for an unknown board. A
 *  BoardPersistence fits. */
export interface BoardAssetUnitsOfWork {
  forBoard(organizationId: string, boardId: string): Promise<BoardAssetUnitOfWork | null>;
}

export class BoardAssetLifecycleService {
  /** `boards` holds each board's image records, in its file (S1l-4a);
   *  `bookkeeping` is Postgres's write intents and purges, for an upload
   *  whose board is gone. */
  constructor(
    private readonly boards: BoardAssetUnitsOfWork,
    private readonly bookkeeping: BoardAssetBookkeepingUnitOfWork,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The board's unit of work; null for an unknown board, or a call that
   *  names none (a cleanup job from before S1k-3b), whose records are gone. */
  private async on(organizationId: string, boardId: string | null | undefined): Promise<BoardAssetUnitOfWork | null> {
    return boardId ? this.boards.forBoard(organizationId, boardId) : null;
  }

  /** Settles the write intent of an upload whose board is gone; `uncertain`
   *  when the PUT may have landed, so its key's purge waits for the deadline. */
  private async settleOrphan(writeId: string, state: "settled" | "uncertain"): Promise<void> {
    await this.bookkeeping.run(async (tx) => {
      const write = await tx.assets.lockWrite(writeId);
      if (write?.state === "active") await tx.assets.settleWrite(writeId, state);
    });
  }

  /** The board an upload belongs to, from its generated key. */
  private static boardOf(upload: ReservedUpload): string | null {
    return parseBoardAssetKey(upload.objectKey).boardId;
  }

  /** Reserves the 10 MiB output bound against the board (1 GiB) and
   *  workspace (10 GiB) quotas under the workspace lifecycle lock, records
   *  the pending row, the write intent and the 24-hour cleanup job. */
  async reserve(input: ReserveInput): Promise<ReservedUpload> {
    const uow = await this.on(input.organizationId, input.boardId);
    if (!uow) throw new Error("Board not found");
    return uow.run(async (tx) => {
      if (!(await tx.assets.lockOrganization(input.organizationId))) throw new Error("Workspace not found");
      return this.reserveLocked(tx, input);
    });
  }

  /** `reserve` inside the caller's transaction, which already holds the
   *  workspace lifecycle lock (an upload receipt's transaction). */
  async reserveLocked(tx: BoardAssetTransaction, input: ReserveInput): Promise<ReservedUpload> {
    const assetId = crypto.randomUUID();
    const objectKey = boardAssetObjectKey(input.organizationId, input.boardId, assetId);
    const usage = await tx.assets.usage(input.organizationId, input.boardId);
    if (usage.quota && (usage.board + BOARD_IMAGE_MAX_OUTPUT_BYTES > BOARD_ASSET_BOARD_QUOTA || usage.workspace + BOARD_IMAGE_MAX_OUTPUT_BYTES > BOARD_ASSET_WORKSPACE_QUOTA)) {
      throw new BoardAssetQuotaError();
    }
    const now = this.now();
    await tx.assets.insertPending({ ...input, id: assetId, objectKey, reservedBytes: BOARD_IMAGE_MAX_OUTPUT_BYTES });
    const writeId = crypto.randomUUID();
    const writeDeadline = new Date(now.getTime() + BOARD_ASSET_WRITE_DEADLINE_MS);
    await tx.assets.insertWrite({ id: writeId, organizationId: input.organizationId, assetId, objectKey, generation: 1n, writeDeadline });
    const payload: BoardAssetCleanupPayload = { type: "pending", assetId, generation: "1", boardId: input.boardId };
    await tx.jobs.enqueue({
      organizationId: input.organizationId, kind: BOARD_ASSET_CLEANUP_KIND, payloadVersion: 1, payload,
      dedupeKey: `pending:${assetId}`, availableAt: new Date(now.getTime() + BOARD_ASSET_PENDING_CLEANUP_MS),
    });
    return { assetId, objectKey, writeId, writeDeadline };
  }

  /** Marks a pending asset ready with its stored normalized bytes, only
   *  while its write intent is active and inside its deadline. */
  async finalize(organizationId: string, upload: ReservedUpload, image: NormalizedBoardImage): Promise<FinalizeResult> {
    const uow = await this.on(organizationId, BoardAssetLifecycleService.boardOf(upload));
    if (!uow) {
      // The image was stored but can't be recorded: its object may exist.
      await this.settleOrphan(upload.writeId, "uncertain");
      return { kind: "refused" };
    }
    return uow.run(async (tx) => {
      const asset = await tx.assets.lockAsset(organizationId, upload.assetId);
      const write = await tx.assets.lockWrite(upload.writeId);
      const live = asset?.state === "pending" && write?.state === "active" && write.assetId === upload.assetId
        && write.generation === asset.generation && this.now() <= write.writeDeadline;
      if (!live) {
        if (write?.state === "active") await tx.assets.settleWrite(upload.writeId, "uncertain");
        return { kind: "refused" };
      }
      await tx.assets.markReady(organizationId, upload.assetId, image);
      await tx.assets.settleWrite(upload.writeId, "settled");
      return { kind: "ready" };
    });
  }

  /** A refused or failed upload: the row keeps its failed status for the
   *  status read; `uncertain` when the PUT may still have landed. */
  async fail(organizationId: string, upload: ReservedUpload, errorCode: string, uncertain: boolean): Promise<void> {
    const uow = await this.on(organizationId, BoardAssetLifecycleService.boardOf(upload));
    if (!uow) return this.settleOrphan(upload.writeId, uncertain ? "uncertain" : "settled");
    await uow.run(async (tx) => {
      const asset = await tx.assets.lockAsset(organizationId, upload.assetId);
      if (asset?.state === "pending") await tx.assets.markFailed(organizationId, upload.assetId, errorCode);
      await tx.assets.lockWrite(upload.writeId);
      await tx.assets.settleWrite(upload.writeId, uncertain ? "uncertain" : "settled");
    });
  }

  /** Explicit delete: the row is unreadable at once; a durable purge for its
   *  exact key and the cleanup job are recorded atomically. With `on`, only
   *  an asset of that board and issue is removed. */
  async remove(organizationId: string, assetId: string, on?: { boardId: string; issueId: string }): Promise<{ jobId: string } | null> {
    const uow = await this.on(organizationId, on?.boardId);
    return uow ? uow.run((tx) => this.removeLocked(tx, organizationId, assetId, on)) : null;
  }

  /** `remove` inside the caller's transaction (the delete use case's, which
   *  already holds the board lock and rechecked live authority). */
  async removeLocked(tx: BoardAssetTransaction, organizationId: string, assetId: string, on?: { boardId: string; issueId: string }): Promise<{ jobId: string } | null> {
    const asset = await tx.assets.lockAsset(organizationId, assetId);
    if (!asset || (on && (asset.boardId !== on.boardId || asset.issueId !== on.issueId))) return null;
    if (!isBoardAssetKey(asset.objectKey)) throw new Error("Stored asset key is not a board asset key");
    return { jobId: await tombstone(tx, organizationId, asset, "asset_delete", this.now()) };
  }

  /** The 24-hour pending cleanup: an upload that never became ready is
   *  turned into a purge of its key; a ready or removed one is left alone. */
  async abandonIfIncomplete(organizationId: string, assetId: string, generation: bigint, boardId?: string): Promise<"abandoned" | "kept"> {
    const uow = await this.on(organizationId, boardId);
    // A gone board's images are covered by its deletion's purge.
    if (!uow) return "kept";
    return uow.run(async (tx) => {
      const asset = await tx.assets.lockAsset(organizationId, assetId);
      if (!asset || asset.state === "ready" || asset.generation !== generation) return "kept";
      await tombstone(tx, organizationId, asset, "upload_abandoned", this.now());
      return "abandoned";
    });
  }
}
