// Board image upload, status, content and delete (docs/design/board-assets.md
// § Upload and read endpoints, A1b). The upload resolves a same-key replay
// by its declared content digest before admitting anything, takes the
// process's decode slot before reading the body, verifies the digest,
// reserves quota and the write intent under its receipt with live authority
// rechecked, then normalizes in memory, writes one object within the write
// deadline and marks the asset ready. The store never receives the original.
import type { BoardWriteOptions } from "./board-store-ports";
import type { BoardPersistence } from "./board-persistence";
import { createHash } from "node:crypto";
import { BOARD_ASSET_CLEANUP_KIND, BOARD_IMAGE_MAX_INPUT_BYTES, BoardImageError, type BoardAssetRecord, type BoardAssetStore, type BoardImageProcessor, type BoardImageRefusal } from "./board-asset-ports";
import { BoardAssetIntegrityError, readVerifiedAsset } from "./board-asset-integrity";
import { BoardAssetQuotaError, type BoardAssetLifecycleService } from "./board-asset-lifecycle.service";
import type { BoardAccessService } from "./board-access.service";
import { liveBoardTier } from "./board-access.service";
import { BoardError, type BoardErrorCode } from "./board-errors";
import type { BoardUnitOfWork } from "./board-ports";
import { peekIdempotent, runIdempotent } from "./board-receipts";
import type { RequestContext } from "./request-context";

export interface UploadedImage {
  name: string;
  type: string;
  bytes: Uint8Array;
}

/** The upload body port: the declared content digest, and a reader that
 *  reads the body under its byte cap only when called. */
export interface UploadBody {
  sha256: string;
  read(): Promise<UploadedImage>;
}

export interface BoardAssetUploadDeps {
  access: BoardAccessService;
  /** S1k-3b: each board's unit of work for its storage mode. */
  persistence: BoardPersistence;
  lifecycle: BoardAssetLifecycleService;
  /** Asset reads from the board's own storage. */
  assets: { findAsset(organizationId: string, boardId: string, assetId: string): Promise<BoardAssetRecord | null> };
  /** Null when board image storage is not configured. */
  processor: BoardImageProcessor | null;
  store: BoardAssetStore | null;
  /** J1 admission: refuses without a fresh cleanup consumer. */
  admission: { requireConsumer(kind: string, payloadVersion: number): Promise<void> };
  now?: () => Date;
}

/** How long a content read may take to fetch and verify the object. */
export const BOARD_ASSET_READ_DEADLINE_MS = 10_000;

const REFUSAL_CODES: Record<BoardImageRefusal, BoardErrorCode> = {
  unsupported: "BOARD_IMAGE_UNSUPPORTED",
  mismatch: "BOARD_IMAGE_UNSUPPORTED",
  malformed: "BOARD_IMAGE_INVALID",
  animated: "BOARD_IMAGE_INVALID",
  timeout: "BOARD_IMAGE_INVALID",
  input_too_large: "BOARD_IMAGE_TOO_LARGE",
  too_many_pixels: "BOARD_IMAGE_TOO_LARGE",
  output_too_large: "BOARD_IMAGE_TOO_LARGE",
};

/** A display name only: the last path segment, at most 255 characters. */
function originalName(name: string): string | null {
  const base = name.split(/[\\/]/).pop()?.trim() ?? "";
  return base ? base.slice(0, 255) : null;
}

export class BoardAssetUploadService {
  private readonly now: () => Date;
  constructor(private readonly deps: BoardAssetUploadDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private async boardUow(ctx: RequestContext, boardId: string, options?: BoardWriteOptions): Promise<BoardUnitOfWork> {
    const uow = await this.deps.persistence.forBoard(ctx.organizationId, boardId, options);
    if (!uow) throw new BoardError("BOARD_NOT_FOUND");
    return uow;
  }

  /** The asset if it belongs to a board and issue the caller can read. */
  private async readableAsset(ctx: RequestContext, boardId: string, issueId: string, assetId: string): Promise<BoardAssetRecord> {
    await this.deps.access.readableBoard(ctx, boardId);
    const asset = await this.deps.assets.findAsset(ctx.organizationId, boardId, assetId);
    if (!asset || asset.boardId !== boardId || asset.issueId !== issueId) throw new BoardError("BOARD_ASSET_NOT_FOUND");
    return asset;
  }

  /** A same-key retry: ready replays, pending and failed name the asset. */
  private async replay(ctx: RequestContext, boardId: string, assetId: string | undefined): Promise<{ asset: BoardAssetRecord; replayed: true }> {
    const asset = assetId ? await this.deps.assets.findAsset(ctx.organizationId, boardId, assetId) : null;
    if (!asset) throw new BoardError("BOARD_ASSET_NOT_FOUND");
    if (asset.state === "ready") return { asset, replayed: true };
    if (asset.state === "pending") throw new BoardError("BOARD_ASSET_PENDING", undefined, { assetId: asset.id });
    throw new BoardError("BOARD_ASSET_FAILED", undefined, { assetId: asset.id });
  }

  async upload(ctx: RequestContext, requestKey: string, boardId: string, issueId: string, body: UploadBody): Promise<{ asset: BoardAssetRecord; replayed: boolean }> {
    const { processor, store } = this.deps;
    if (!processor || !store) throw new BoardError("BOARD_UPLOADS_DISABLED");
    const readable = await this.deps.access.readableBoard(ctx, boardId);
    if (readable.actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    if (readable.board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
    if (!this.deps.access.uploadsEnabledFor(readable.board)) throw new BoardError("BOARD_UPLOADS_DISABLED");
    const uow = await this.boardUow(ctx, boardId);
    // The receipt compares the image's content identity, declared up front
    // so a replay never reads the body; a fresh upload verifies it below.
    const payload = { boardId, issueId, sha256: body.sha256 };

    // A retry resolves before any admission: no decode slot, no body read,
    // no new asset.
    const earlier = await peekIdempotent(uow, ctx, "asset.upload", requestKey, payload);
    if (earlier) return this.replay(ctx, boardId, earlier.ids.assetId);

    await this.deps.admission.requireConsumer(BOARD_ASSET_CLEANUP_KIND, 1);
    // One decode per process, taken before reading the body or reserving:
    // a busy answer admits nothing and reads nothing.
    const slot = processor.admit();
    if (!slot) throw new BoardError("BOARD_IMAGE_BUSY");
    try {
      const file = await body.read();
      if (file.bytes.byteLength > BOARD_IMAGE_MAX_INPUT_BYTES) throw new BoardError("BOARD_IMAGE_TOO_LARGE");
      if (createHash("sha256").update(file.bytes).digest("hex") !== body.sha256) {
        throw new BoardError("BOARD_INVALID_INPUT", "Board-Image-Sha256 does not match the uploaded image");
      }
      const name = originalName(file.name);
      let outcome;
      try {
        outcome = await runIdempotent(uow, ctx, "asset.upload", requestKey, payload, this.now, async (tx) => {
          const board = await tx.boards.lockBoard(ctx.organizationId, boardId);
          if (!board) throw new BoardError("BOARD_NOT_FOUND");
          // Live authority under the lock: a demotion committed before it
          // refuses the upload.
          if ((await liveBoardTier(tx.receipts, ctx)) === "viewer") throw new BoardError("BOARD_FORBIDDEN");
          if (board.archivedAt !== null) throw new BoardError("BOARD_ARCHIVED");
          const issue = await tx.issues.lockIssue(ctx.organizationId, boardId, issueId);
          if (!issue) throw new BoardError("BOARD_ISSUE_NOT_FOUND");
          if (issue.archivedAt !== null) throw new BoardError("BOARD_ISSUE_ARCHIVED");
          const reserved = await this.deps.lifecycle.reserveLocked(tx, {
            organizationId: ctx.organizationId, boardId, issueId, originalName: name,
            createdByMemberId: await tx.receipts.findMemberId(ctx.organizationId, ctx.user.id),
          });
          return { status: 201, ids: { assetId: reserved.assetId }, value: reserved };
        }, { lockOrganization: true });
      } catch (error) {
        if (error instanceof BoardAssetQuotaError) throw new BoardError("BOARD_ASSET_QUOTA");
        throw error;
      }
      if (outcome.replayed) return this.replay(ctx, boardId, outcome.result.ids.assetId);
      const reserved = outcome.value;

      let image;
      try {
        image = await slot.normalize(file.bytes, file.type);
      } catch (error) {
        const code = error instanceof BoardImageError ? REFUSAL_CODES[error.refusal] : "BOARD_IMAGE_INVALID";
        await this.deps.lifecycle.fail(ctx.organizationId, reserved, code, false);
        throw new BoardError(code, undefined, { assetId: reserved.assetId });
      }
      // The write deadline is a fence for deletion's delayed sweeps: an
      // expired attempt settles without starting a PUT.
      const remaining = reserved.writeDeadline.getTime() - this.now().getTime();
      if (remaining <= 0) {
        await this.deps.lifecycle.fail(ctx.organizationId, reserved, "BOARD_ASSET_STORE_UNAVAILABLE", false);
        throw new BoardError("BOARD_ASSET_STORE_UNAVAILABLE", undefined, { assetId: reserved.assetId });
      }
      try {
        await store.put(reserved.objectKey, image.bytes, image.mediaType, AbortSignal.timeout(remaining));
      } catch {
        // The PUT may still land: uncertain, never retried here; the
        // pending cleanup and any purge cover the immutable key.
        await this.deps.lifecycle.fail(ctx.organizationId, reserved, "BOARD_ASSET_STORE_UNAVAILABLE", true);
        throw new BoardError("BOARD_ASSET_STORE_UNAVAILABLE", undefined, { assetId: reserved.assetId });
      }
      const finalized = await this.deps.lifecycle.finalize(ctx.organizationId, reserved, image);
      if (finalized.kind !== "ready") throw new BoardError("BOARD_ASSET_FAILED", undefined, { assetId: reserved.assetId });
      const asset = await this.deps.assets.findAsset(ctx.organizationId, boardId, reserved.assetId);
      if (!asset) throw new BoardError("BOARD_ASSET_NOT_FOUND");
      return { asset, replayed: false };
    } finally {
      slot.release();
    }
  }

  /** The bounded upload-status read, for any reader of the board. */
  async status(ctx: RequestContext, boardId: string, issueId: string, assetId: string): Promise<BoardAssetRecord> {
    const asset = await this.readableAsset(ctx, boardId, issueId, assetId);
    if (asset.state === "deleting") throw new BoardError("BOARD_ASSET_NOT_FOUND");
    return asset;
  }

  /** A ready asset's bytes, authorized on every request. The object is
   *  served only when it is exactly the bytes the record describes (FIX-74):
   *  a bucket board's objects sit in the workspace's own bucket, where they
   *  can be replaced. A replaced object reads as not found; a store that
   *  fails or doesn't finish within the read deadline is unavailable. */
  async content(ctx: RequestContext, boardId: string, issueId: string, assetId: string): Promise<{ asset: BoardAssetRecord; body: ReadableStream<Uint8Array> }> {
    const asset = await this.readableAsset(ctx, boardId, issueId, assetId);
    if (asset.state !== "ready" || !asset.mediaType || !asset.sha256 || !this.deps.store) throw new BoardError("BOARD_ASSET_NOT_FOUND");
    const signal = AbortSignal.timeout(BOARD_ASSET_READ_DEADLINE_MS);
    let bytes: Uint8Array;
    try {
      const object = await this.deps.store.get(asset.objectKey, signal);
      if (!object) throw new BoardError("BOARD_ASSET_NOT_FOUND");
      bytes = await readVerifiedAsset(object, { byteSize: asset.byteSize, sha256: asset.sha256 }, signal);
    } catch (err) {
      if (err instanceof BoardError) throw err;
      if (err instanceof BoardAssetIntegrityError) {
        console.warn("board asset content refused: stored object does not match its record", {
          organizationId: ctx.organizationId, boardId, assetId, failure: err.failure,
        });
        throw new BoardError("BOARD_ASSET_NOT_FOUND");
      }
      throw new BoardError("BOARD_ASSET_STORE_UNAVAILABLE", undefined, { assetId });
    }
    return {
      asset,
      body: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } }),
    };
  }

  /** Delete: the row is unreadable at once and its object purged later.
   *  Writers only; billing never blocks removal. */
  async remove(ctx: RequestContext, boardId: string, issueId: string, assetId: string): Promise<{ jobId: string }> {
    const readable = await this.deps.access.readableBoard(ctx, boardId);
    if (readable.actor.tier === "viewer") throw new BoardError("BOARD_FORBIDDEN");
    // A removal: the file is compacted before upload (section 7).
    const removed = await (await this.boardUow(ctx, boardId, { compact: true })).run(async (tx) => {
      if (!(await tx.boards.lockBoard(ctx.organizationId, boardId))) throw new BoardError("BOARD_NOT_FOUND");
      // Live authority under the board lock, as for every Board mutation.
      if ((await liveBoardTier(tx.receipts, ctx)) === "viewer") throw new BoardError("BOARD_FORBIDDEN");
      return this.deps.lifecycle.removeLocked(tx, ctx.organizationId, assetId, { boardId, issueId });
    });
    if (!removed) throw new BoardError("BOARD_ASSET_NOT_FOUND");
    return removed;
  }
}
