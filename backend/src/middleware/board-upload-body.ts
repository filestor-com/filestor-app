// The Board image upload body adapter (docs/design/board-assets.md
// § Upload and read endpoints, A1b). The upload route opts out of Elysia's
// body parsing so the use case can resolve a replay and take the decode slot
// before any of the body is read; this adapter then reads the multipart body
// under a byte cap and yields the one `file` part. HTTP stays here; the
// service sees a port.
import { BOARD_IMAGE_MAX_INPUT_BYTES } from "../services/board-asset-ports";
import { BoardError } from "../services/board-errors";
import type { UploadedImage, UploadBody } from "../services/board-asset-upload.service";

/** Room for the multipart boundary and part headers around the image. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
export const BOARD_UPLOAD_BODY_MAX_BYTES = BOARD_IMAGE_MAX_INPUT_BYTES + MULTIPART_OVERHEAD_BYTES;
const SHA256 = /^[0-9a-f]{64}$/;
/** The whole body must arrive within this, since reading holds the
 *  process's decode slot: a slow sender cannot keep it busy. */
export const BOARD_UPLOAD_READ_DEADLINE_MS = 30_000;

async function readCapped(stream: ReadableStream<Uint8Array> | null, cap: number, deadlineMs: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!stream) throw new BoardError("BOARD_INVALID_INPUT", "An image file is required");
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BoardError("BOARD_UPLOAD_TIMEOUT")), deadlineMs);
  });
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), expired]);
      if (done) break;
      total += value.byteLength;
      if (total > cap) throw new BoardError("BOARD_IMAGE_TOO_LARGE");
      chunks.push(value);
    }
  } catch (error) {
    // Stop reading at once (oversize or expired); the slot is released by
    // the caller as the error propagates.
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

/**
 * Checks what the headers declare (cheap, before any admission) and
 * returns the deferred body reader. `Board-Image-Sha256` is the client's
 * hex SHA-256 of the image: the receipt compares it on a replay, and the
 * use case verifies it against the bytes when it reads them.
 */
export function boardUploadBody(request: Request, cap = BOARD_UPLOAD_BODY_MAX_BYTES, deadlineMs = BOARD_UPLOAD_READ_DEADLINE_MS): UploadBody {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data;/i.test(contentType)) throw new BoardError("BOARD_INVALID_INPUT", "Uploads are multipart/form-data");
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > cap) throw new BoardError("BOARD_IMAGE_TOO_LARGE");
  const sha256 = (request.headers.get("board-image-sha256") ?? "").toLowerCase();
  if (!SHA256.test(sha256)) throw new BoardError("BOARD_INVALID_INPUT", "Board-Image-Sha256 must be the image's hex SHA-256");
  return {
    sha256,
    read: async (): Promise<UploadedImage> => {
      const raw = await readCapped(request.body, cap, deadlineMs);
      let form: FormData;
      try {
        form = await new Response(raw, { headers: { "content-type": contentType } }).formData();
      } catch {
        throw new BoardError("BOARD_INVALID_INPUT", "The upload is not valid multipart/form-data");
      }
      const file = form.get("file");
      if (!(file instanceof Blob)) throw new BoardError("BOARD_INVALID_INPUT", "An image file is required");
      return { name: file instanceof File ? file.name : "", type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
    },
  };
}
