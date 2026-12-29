// The Board asset cleanup consumer on the J1 runtime
// (docs/design/board-assets.md § Cleanup and lifecycle). Two payloads:
// - pending: 24 hours after a reservation, an upload that never became ready
//   is tombstoned into a purge of its exact key;
// - purge: an immediate best-effort pass, then full delete-and-verify passes
//   at T+1 hour and no earlier than max(T+24 hours, first pass + 1 hour),
//   where T is the later of removal and the latest admitted write deadline.
// It deletes only the recorded keys or prefix, survives missing workspace,
// issue or asset rows, never turns a store error into success, and completes
// with completion_basis = delayed_resweeps after both delayed passes.
import { BoardJobPayloadError, type BoardJobConsumer, type BoardJobOutcome, type BoardJobSlice } from "./board-job-runtime.service";
import {
  BOARD_ASSET_CLEANUP_KIND,
  isBoardAssetKey,
  type BoardAssetCleanupPayload,
  type BoardAssetPurgeRecord,
  type BoardAssetStore,
} from "./board-asset-ports";
import type { BoardAssetBookkeepingUnitOfWork, BoardAssetLifecycleService } from "./board-asset-lifecycle.service";

const HOUR = 60 * 60 * 1000;
/** Stop starting store calls this long before the slice deadline. */
const SLICE_MARGIN_MS = 2_000;

function parsePayload(payload: unknown): BoardAssetCleanupPayload {
  const value = payload as Record<string, unknown> | null;
  if (value?.type === "pending" && typeof value.assetId === "string" && typeof value.generation === "string" && /^\d{1,19}$/.test(value.generation)
    && (value.boardId === undefined || typeof value.boardId === "string")) {
    return { type: "pending", assetId: value.assetId, generation: value.generation, ...(typeof value.boardId === "string" ? { boardId: value.boardId } : {}) };
  }
  if (value?.type === "purge" && typeof value.purgeId === "string") return { type: "purge", purgeId: value.purgeId };
  throw new BoardJobPayloadError();
}

/** Where a purge pass stands between slices. Prefix purges keep the listing
 *  page they were on; key manifests keep their position and phase, so a
 *  later slice resumes instead of rescanning the start. `remaining` records
 *  that a verification already saw a surviving key in this pass. */
interface PassCursor {
  listCursor: string | null;
  keyIndex?: number;
  phase?: "delete" | "verify";
  remaining?: boolean;
}

/** Store operations per slice (J1: at most 100 records or 5 seconds). */
const SLICE_RECORDS = 100;

type PassResult = { kind: "complete"; deleted: number; empty: boolean } | { kind: "partial"; deleted: number; cursor: PassCursor };

export class BoardAssetCleanupConsumer implements BoardJobConsumer {
  readonly kind = BOARD_ASSET_CLEANUP_KIND;
  readonly payloadVersions = [1] as const;

  constructor(
    private readonly lifecycle: BoardAssetLifecycleService,
    private readonly uow: BoardAssetBookkeepingUnitOfWork,
    private readonly store: BoardAssetStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async run(slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const payload = parsePayload(slice.job.payload);
    try {
      if (payload.type === "pending") {
        await this.lifecycle.abandonIfIncomplete(slice.job.organizationId, payload.assetId, BigInt(payload.generation), payload.boardId);
        return { kind: "done" };
      }
      return await this.purge(payload.purgeId, slice);
    } catch (error) {
      if (error instanceof BoardJobPayloadError) throw error;
      // Store or database trouble: retry with J1 backoff; never complete.
      return { kind: "retry", code: "BOARD_ASSET_CLEANUP_UNAVAILABLE" };
    }
  }

  private async purge(purgeId: string, slice: BoardJobSlice): Promise<BoardJobOutcome> {
    const purge = await this.uow.run((tx) => tx.assets.findPurge(purgeId));
    if (!purge) return { kind: "fail", code: "BOARD_ASSET_PURGE_MISSING" };
    const now = this.now();
    const cursor = (slice.job.cursor ?? { listCursor: null }) as PassCursor;
    let pass: "immediate" | "first" | "final";
    if (!purge.immediateAt) pass = "immediate";
    else if (!purge.firstPassAt) {
      const due = new Date(purge.sweepAfter.getTime() + HOUR);
      if (now < due) return { kind: "yield", cursor: null, notBefore: due };
      pass = "first";
    } else if (!purge.finalPassAt) {
      const due = new Date(Math.max(purge.sweepAfter.getTime() + 24 * HOUR, purge.firstPassAt.getTime() + HOUR));
      if (now < due) return { kind: "yield", cursor: null, notBefore: due };
      pass = "final";
    } else {
      return { kind: "done" };
    }

    const result = await this.sweep(purge, cursor, slice);
    if (result.kind === "partial") {
      await this.uow.run((tx) => tx.assets.addDeleted(purge.id, result.deleted));
      return { kind: "yield", cursor: result.cursor };
    }
    // The immediate pass is best effort; a delayed pass counts only once the
    // listing (or every recorded key) is confirmed empty.
    if (pass !== "immediate" && !result.empty) {
      await this.uow.run((tx) => tx.assets.addDeleted(purge.id, result.deleted));
      return { kind: "yield", cursor: null };
    }
    await this.uow.run((tx) => tx.assets.recordPass(purge.id, pass, result.deleted, this.now()));
    return pass === "final" ? { kind: "done" } : { kind: "yield", cursor: null };
  }

  /** Deletes what the purge covers, then checks nothing is left, within
   *  the slice's record and time budget. */
  private async sweep(purge: BoardAssetPurgeRecord, cursor: PassCursor, slice: BoardJobSlice): Promise<PassResult> {
    let operations = 0;
    // Each store call counts; a key costs at most two (check and delete).
    const spent = () => operations >= SLICE_RECORDS - 1 || slice.signal.aborted || Date.now() > slice.deadline - SLICE_MARGIN_MS;
    let deleted = 0;
    if (purge.scope === "keys") {
      const keys = (purge.objectKeys ?? []).filter(isBoardAssetKey);
      let phase = cursor.phase ?? "delete";
      let index = cursor.keyIndex ?? 0;
      let remaining = cursor.remaining ?? false;
      while (phase === "delete" && index < keys.length) {
        if (spent()) return { kind: "partial", deleted, cursor: { listCursor: null, phase, keyIndex: index } };
        const key = keys[index];
        operations += 1;
        if ((await this.store.list(key, null, slice.signal)).keys.includes(key)) {
          operations += 1;
          await this.store.delete(key, slice.signal);
          deleted += 1;
        }
        index += 1;
      }
      if (phase === "delete") { phase = "verify"; index = 0; }
      while (index < keys.length) {
        if (spent()) return { kind: "partial", deleted, cursor: { listCursor: null, phase, keyIndex: index, remaining } };
        const key = keys[index];
        operations += 1;
        if ((await this.store.list(key, null, slice.signal)).keys.includes(key)) remaining = true;
        index += 1;
      }
      return { kind: "complete", deleted, empty: !remaining };
    }
    const prefix = purge.prefix ?? "";
    if (!isBoardAssetKey(prefix) || !prefix.endsWith("/")) throw new BoardJobPayloadError();
    let listCursor = cursor.listCursor;
    for (;;) {
      if (spent()) return { kind: "partial", deleted, cursor: { listCursor } };
      operations += 1;
      const page = await this.store.list(prefix, listCursor, slice.signal);
      for (const key of page.keys) {
        if (!key.startsWith(prefix)) continue;
        // Stopping mid-page re-lists the same page next slice: the keys
        // deleted here are gone from it, so nothing is skipped.
        if (spent()) return { kind: "partial", deleted, cursor: { listCursor } };
        operations += 1;
        await this.store.delete(key, slice.signal);
        deleted += 1;
      }
      if (!page.nextCursor) break;
      listCursor = page.nextCursor;
    }
    const after = await this.store.list(prefix, null, slice.signal);
    return { kind: "complete", deleted, empty: after.keys.length === 0 };
  }
}
