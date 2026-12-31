import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { inspect } from "node:util";
import type { ApiTokenMintSelection } from "../services/api-token-lifecycle-ports";
import type { ApiTokenIntentCryptoPort, EphemeralApiTokenCorrelation } from "../services/api-token-intent-ports";

function nonce(value: unknown): value is string {
  return typeof value === "string" && value.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(value)
    && Buffer.from(value, "base64url").toString("base64url") === value;
}
const digest = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

class Correlation implements EphemeralApiTokenCorrelation {
  readonly #raw = randomBytes(32).toString("base64url");
  reveal(): string { return this.#raw; }
  toJSON(): string { return "[ApiTokenCorrelation: redacted]"; }
  toString(): string { return this.toJSON(); }
  [inspect.custom](): string { return this.toJSON(); }
}

/** Standalone, unwired infrastructure. Never shares session/token keys. */
export class ApiTokenIntentCrypto implements ApiTokenIntentCryptoPort {
  generateId(): string { return randomBytes(16).toString("base64url"); }
  generateCorrelation(): EphemeralApiTokenCorrelation { return Object.freeze(new Correlation()); }
  hashCorrelation(value: unknown): string | null { return nonce(value) ? digest(`filestor:api-token-intent:correlation:v1:${value}`) : null; }
  verifyCorrelation(value: unknown, storedHash: unknown): boolean {
    const actual = this.hashCorrelation(value);
    const valid = typeof storedHash === "string" && storedHash.length === 64 && /^[0-9a-f]{64}$/.test(storedHash);
    const equal = timingSafeEqual(Buffer.from(actual ?? digest("invalid-correlation"), "hex"), Buffer.from(valid ? storedHash : digest("missing-correlation"), "hex"));
    return !!actual && valid && equal;
  }
  hashSelection(selection: ApiTokenMintSelection, context?: string): string {
    // Length-delimited JSON tuple, explicit version, absolute milliseconds.
    // Caller supplies B/2's already canonical (trimmed/sorted) selection.
    return digest(JSON.stringify(["filestor:api-token-intent:selection:v1", selection.name, [...selection.scopes], selection.expiresAt.toISOString(), ...(context ? [context] : [])]));
  }
}
