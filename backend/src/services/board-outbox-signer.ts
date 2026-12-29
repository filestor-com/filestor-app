// Signatures for records Filestor keeps in a board file and later trusts:
// outbox events, idempotency receipts and (S1j) job checkpoints
// (docs/design/board-storage-sqlite-r2.md section 5.1). The board file is in
// the customer's bucket, so anyone with its credentials can edit it; an
// HMAC-SHA-256 under a key derived from FILESTOR_DATA_KEY lets the server
// tell its own records from forged or transplanted ones. Signs with the
// current key and verifies with any, so records survive a key rotation.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { BoardRecordSigner } from "./board-store-ports";

/** The HKDF purpose for these keys. */
export const BOARD_RECORD_SIGNING_PURPOSE = "filestor/board-records/v1";

export class BoardOutboxSigner implements BoardRecordSigner {
  constructor(private readonly keys: readonly Uint8Array[]) {
    if (keys.length === 0 || keys.some((key) => key.byteLength < 32)) throw new Error("Board record signing needs a 32-byte key");
  }

  private mac(key: Uint8Array, parts: readonly string[]): Buffer {
    // JSON keeps the parts unambiguous: no separator can be smuggled in.
    return createHmac("sha256", key).update(JSON.stringify(parts)).digest();
  }

  sign(parts: readonly string[]): string {
    return this.mac(this.keys[0]!, parts).toString("hex");
  }

  verify(parts: readonly string[], signature: string): boolean {
    if (!/^[0-9a-f]{64}$/.test(signature)) return false;
    const given = Buffer.from(signature, "hex");
    return this.keys.some((key) => timingSafeEqual(this.mac(key, parts), given));
  }
}
