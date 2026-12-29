// Verified Board image reads (FIX-74, docs/design/fix-74-board-asset-integrity.md).
// A bucket board's image objects live in the workspace's own bucket, where
// anyone holding the bucket's credentials can replace them. The asset record
// in the board file holds the normalized image's byte size and SHA-256, so a
// read serves the object only when it is exactly those bytes: never more
// than the recorded size is read, and nothing is served before the digest
// matches.
import { createHash } from "node:crypto";
import { BOARD_IMAGE_MAX_OUTPUT_BYTES } from "./board-asset-ports";

/** Why stored bytes were not served. */
export type AssetIntegrityFailure = "size" | "digest";

export class BoardAssetIntegrityError extends Error {
  constructor(readonly failure: AssetIntegrityFailure) {
    super(`Stored board image does not match its record (${failure})`);
    this.name = "BoardAssetIntegrityError";
  }
}

/** The object's bytes when they are exactly `expected`, else
 *  BoardAssetIntegrityError. `reportedSize` (the store's Content-Length)
 *  refuses a wrong size before any byte is read. On a refusal or a read
 *  error the body is cancelled. */
export async function readVerifiedAsset(
  object: { body: ReadableStream<Uint8Array>; byteSize: number | null },
  expected: { byteSize: number; sha256: string },
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const limit = expected.byteSize;
  const reader = object.body.getReader();
  const cancel = (reason: unknown) => { void reader.cancel(reason).catch(() => {}); };
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > BOARD_IMAGE_MAX_OUTPUT_BYTES
    || (object.byteSize !== null && object.byteSize !== limit)) {
    cancel("size");
    throw new BoardAssetIntegrityError("size");
  }
  const onAbort = () => cancel(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    signal?.throwIfAborted();
    const bytes = new Uint8Array(limit);
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (length + value.byteLength > limit) {
        cancel("size");
        throw new BoardAssetIntegrityError("size");
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    if (length !== limit) throw new BoardAssetIntegrityError("size");
    if (createHash("sha256").update(bytes).digest("hex") !== expected.sha256.toLowerCase()) {
      throw new BoardAssetIntegrityError("digest");
    }
    return bytes;
  } catch (err) {
    cancel(err);
    throw err;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}
