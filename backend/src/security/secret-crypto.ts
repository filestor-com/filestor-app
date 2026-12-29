import { hkdfSync, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Envelope encryption for customer-supplied secrets stored in Postgres
 * (R2/S3 access keys, tunnel signing keys, future Drive refresh tokens).
 *
 * Format on disk: `v1:<iv-b64url>:<tag-b64url>:<ciphertext-b64url>`
 *   - AES-256-GCM
 *   - 12-byte random IV per encryption
 *   - 16-byte auth tag
 *   - Master key (32 bytes) loaded from FILESTOR_DATA_KEY env var
 *
 * The `v1:` prefix is both a format marker AND a signal for legacy-plaintext
 * passthrough: anything without the prefix is treated as legacy plaintext
 * (decryptSecret returns it unchanged) so a half-migrated DB still works.
 * The startup backfill in db/secret-migration.ts re-encrypts those rows.
 */

const VERSION_PREFIX = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

let cachedKey: Buffer | null = null;
let cachedPreviousKeys: Buffer[] | null = null;
let ephemeralKey: Buffer | null = null;

function parseKey(raw: string, label: string): Buffer {
  const buf = Buffer.from(raw, "base64url");
  if (buf.length !== KEY_BYTES) {
    throw new Error(`${label} must be ${KEY_BYTES} bytes (base64url-encoded)`);
  }
  return buf;
}

function loadMasterKey(): Buffer {
  if (cachedKey) return cachedKey;
  if (ephemeralKey) return ephemeralKey;

  const raw = process.env.FILESTOR_DATA_KEY;
  if (raw) {
    cachedKey = parseKey(raw, "FILESTOR_DATA_KEY");
    return cachedKey;
  }

  // Production must have an explicit key — otherwise the encrypted column is
  // unreadable across restarts, which is worse than plaintext.
  if (process.env.NODE_ENV === "production") {
    throw new Error("FILESTOR_DATA_KEY must be set in production");
  }

  // Dev fallback: generate an ephemeral key so the encryption path works
  // end-to-end in tests and local development. Loudly warn — restarts will
  // make existing ciphertext unreadable.
  ephemeralKey = randomBytes(KEY_BYTES);
  console.warn(
    "WARNING: FILESTOR_DATA_KEY not set — generated an ephemeral data key. " +
    "Encrypted secrets won't survive a backend restart. Set FILESTOR_DATA_KEY " +
    "before running in any non-dev environment."
  );
  return ephemeralKey;
}

/**
 * Previous-generation master keys, used only during decryption. Set
 * `FILESTOR_DATA_KEY_PREVIOUS` to a comma-separated list of base64url-
 * encoded 32-byte keys when rotating — the rotation script needs to read
 * ciphertext encrypted under the old key, decrypt it, and re-encrypt under
 * the current key. Empty or unset → no previous keys to try.
 */
function loadPreviousKeys(): Buffer[] {
  if (cachedPreviousKeys) return cachedPreviousKeys;
  const raw = process.env.FILESTOR_DATA_KEY_PREVIOUS;
  if (!raw) {
    cachedPreviousKeys = [];
    return cachedPreviousKeys;
  }
  cachedPreviousKeys = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((k, i) => parseKey(k, `FILESTOR_DATA_KEY_PREVIOUS[${i}]`));
  return cachedPreviousKeys;
}

function decryptWithKey(key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer): string | null {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
    return pt.toString("utf-8");
  } catch {
    return null;
  }
}

/**
 * Returns the input wrapped with AES-256-GCM. Idempotent against v1-format
 * input: re-encrypting an already-encrypted value just produces fresh
 * ciphertext (does NOT double-wrap). Empty/null input passes through.
 */
/**
 * Purpose-specific subkeys of the data key: HKDF-SHA256 over the current
 * master key, then over each previous one (FILESTOR_DATA_KEY_PREVIOUS), so a
 * value signed before a key rotation still verifies. Callers sign with the
 * first and verify with any (docs/design/board-storage-sqlite-r2.md section
 * 5.1: Board outbox signatures).
 */
export function deriveDataSubkeys(purpose: string): Buffer[] {
  return [loadMasterKey(), ...loadPreviousKeys()].map((key) => Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), purpose, 32)));
}

export function encryptSecret(plaintext: string | null | undefined): string | null {
  if (plaintext === null || plaintext === undefined || plaintext === "") return null;
  // Don't double-wrap: callers may pass already-encrypted values back
  // through during a round-trip.
  if (isEncrypted(plaintext)) {
    const decoded = decryptSecret(plaintext);
    if (decoded === null) return plaintext;
    return encryptSecret(decoded);
  }

  const key = loadMasterKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf-8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    VERSION_PREFIX,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ct.toString("base64url"),
  ].join(":");
}

/**
 * Returns the plaintext for a v1-formatted ciphertext. For legacy values
 * without the `v1:` prefix the input is returned unchanged — the storage
 * layer was plaintext before encryption shipped, and we want lazy access
 * to work while the startup backfill catches up. Returns null on malformed
 * v1 input (tag mismatch, wrong key, truncated payload).
 *
 * Key rotation: tries the current `FILESTOR_DATA_KEY` first, then falls
 * back to each entry in `FILESTOR_DATA_KEY_PREVIOUS` so rows encrypted
 * under an old key keep working until the rotation script re-wraps them.
 */
export function decryptSecret(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isEncrypted(value)) return value;

  const parts = value.split(":");
  if (parts.length !== 4) return null;
  const [, ivB64, tagB64, ctB64] = parts;

  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const ct = Buffer.from(ctB64, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== 16) return null;

  // Try the current key first (the steady-state hot path).
  const current = decryptWithKey(loadMasterKey(), iv, tag, ct);
  if (current !== null) return current;

  // Fallback for in-progress rotations: walk previous keys until one works.
  for (const prev of loadPreviousKeys()) {
    const pt = decryptWithKey(prev, iv, tag, ct);
    if (pt !== null) return pt;
  }

  // Wrong key everywhere, tampered ciphertext, or auth-tag mismatch.
  // Fail closed: the caller treats null as "no secret available".
  return null;
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(`${VERSION_PREFIX}:`);
}

// For tests only — flush the cached master key so a test can swap
// FILESTOR_DATA_KEY at runtime and assert key-rotation behavior.
export function _resetSecretCryptoCache(): void {
  cachedKey = null;
  cachedPreviousKeys = null;
  ephemeralKey = null;
}
