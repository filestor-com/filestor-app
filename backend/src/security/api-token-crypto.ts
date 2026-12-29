import * as crypto from "node:crypto";
import { inspect } from "node:util";
import type {
  ApiTokenCryptoPort,
  ApiTokenIdentifier,
  GeneratedApiToken,
} from "../services/api-token-ports";

const PREFIX = "fst_pat_v1_";
const PUBLIC_ID_BYTES = 16;
const SECRET_BYTES = 32;
const TOKEN_LENGTH = PREFIX.length + 22 + 1 + 43;
const TOKEN_PATTERN = /^fst_pat_v1_([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const DUMMY_INPUT = "filestor:api-token:invalid-credential:v1";
const DUMMY_DIGEST = crypto.createHash("sha256")
  .update("filestor:api-token:missing-verifier:v1").digest();

/** Private fields keep generated plaintext out of ordinary diagnostics.
 *  Deliberate reveal() callers still own transport/redaction and lifetime. */
class EphemeralApiToken implements GeneratedApiToken {
  readonly formatVersion = 1 as const;
  readonly #raw: string;

  constructor(readonly id: string, raw: string) {
    this.#raw = raw;
    Object.freeze(this);
  }

  reveal(): string { return this.#raw; }
  toJSON(): ApiTokenIdentifier { return { id: this.id, formatVersion: 1 }; }
  toString(): string { return "[GeneratedApiToken: redacted]"; }
  [inspect.custom](): string { return this.toString(); }
}

function isCanonicalPart(value: string, bytes: number): boolean {
  const decoded = Buffer.from(value, "base64url");
  // Node's decoder accepts aliases with nonzero unused bits. Re-encoding is
  // necessary even after the strict alphabet/length check above.
  return decoded.length === bytes && decoded.toString("base64url") === value;
}

function parse(raw: unknown): ApiTokenIdentifier | null {
  if (typeof raw !== "string" || raw.length !== TOKEN_LENGTH) return null;
  const match = TOKEN_PATTERN.exec(raw);
  if (!match || !isCanonicalPart(match[1], PUBLIC_ID_BYTES)
    || !isCanonicalPart(match[2], SECRET_BYTES)) return null;
  // Do not carry plaintext, secret substrings or digests in parse results.
  return Object.freeze({ id: match[1], formatVersion: 1 });
}

/** Standalone infrastructure adapter. No settings, credentials, database or
 *  auth wiring; constructed only by a future composition root. */
export class ApiTokenCrypto implements ApiTokenCryptoPort {
  generate(): GeneratedApiToken {
    // Independent CSPRNG calls: never derive either field from user identity,
    // session material, environment keys or the other random field.
    const id = crypto.randomBytes(PUBLIC_ID_BYTES).toString("base64url");
    const secret = crypto.randomBytes(SECRET_BYTES).toString("base64url");
    return new EphemeralApiToken(id, `${PREFIX}${id}.${secret}`);
  }

  parse(raw: unknown): ApiTokenIdentifier | null { return parse(raw); }

  digest(raw: unknown): string | null {
    if (!parse(raw)) return null;
    return crypto.createHash("sha256").update(raw as string, "utf8").digest("hex");
  }

  verify(raw: unknown, storedDigest: unknown): boolean {
    const parsed = parse(raw);
    const hasDigest = typeof storedDigest === "string"
      && storedDigest.length === 64 && DIGEST_PATTERN.test(storedDigest);
    const actual = crypto.createHash("sha256")
      .update(parsed ? raw as string : DUMMY_INPUT, "utf8").digest();
    const expected = hasDigest ? Buffer.from(storedDigest as string, "hex") : DUMMY_DIGEST;
    // No early return on a missing/corrupt row. Invalid inputs still traverse
    // the same fixed-size comparison; database lookup timing is not hidden.
    const equal = crypto.timingSafeEqual(actual, expected);
    return equal && parsed !== null && hasDigest;
  }
}
