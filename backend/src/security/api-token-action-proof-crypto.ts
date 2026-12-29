import { createHmac, randomBytes } from "node:crypto";
import type { ApiTokenActionDigestInput, ApiTokenActionOperation, ApiTokenActionProofCryptoPort } from "../services/api-token-action-proof-ports";

const MAX_DEPTH = 32;
class NonCanonical extends Error {}

function encode(value: unknown, depth: number): string {
  if (depth > MAX_DEPTH) throw new NonCanonical();
  if (value === null) return "null";
  switch (typeof value) {
    case "string": return JSON.stringify(value);
    case "boolean": return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new NonCanonical();
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        const items: string[] = [];
        for (let index = 0; index < value.length; index++) {
          if (!(index in value)) throw new NonCanonical();
          items.push(encode(value[index], depth + 1));
        }
        return `[${items.join(",")}]`;
      }
      const prototype = Object.getPrototypeOf(value);
      if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length) throw new NonCanonical();
      const record = value as Record<string, unknown>;
      // Lexicographic by UTF-16 code unit; no string normalization.
      const keys = Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${keys.map(key => `${JSON.stringify(key)}:${encode(record[key], depth + 1)}`).join(",")}}`;
    }
    default: throw new NonCanonical(); // undefined, bigint, function, symbol
  }
}

/** Canonical JSON (§4.2): UTF-8, sorted keys, no insignificant whitespace,
 *  array order preserved, no string normalization, finite numbers only and
 *  plain objects only. Absent (omitted) and `null` stay distinct from `{}`. */
export function canonicalActionJson(value: unknown): string | null {
  try { return encode(value, 0); } catch (error) { if (error instanceof NonCanonical) return null; throw error; }
}

const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256;

/** Keyed, domain-separated action digests (§4.2). Keys derive from the existing
 *  Better Auth secret like D/5's signed-cookie HMAC: no new persistent secret.
 *  Secret rotation invalidates outstanding requests, which are short-lived.
 *  A digest is binding evidence only; it never authorizes anything itself. */
export class ApiTokenActionProofCrypto implements ApiTokenActionProofCryptoPort {
  readonly #digestKey: Buffer;
  readonly #impactKey: Buffer;
  readonly #displayKey: Buffer;
  constructor(secret: string) {
    if (typeof secret !== "string" || secret.length < 32) throw new Error("Auth signing secret required");
    this.#digestKey = createHmac("sha256", secret).update("filestor.api-token.action-proof.key.v1\0digest").digest();
    this.#impactKey = createHmac("sha256", secret).update("filestor.api-token.action-proof.key.v1\0impact").digest();
    this.#displayKey = createHmac("sha256", secret).update("filestor.api-token.action-proof.key.v1\0display").digest();
  }

  generateId(): string { return randomBytes(16).toString("base64url"); }

  canonical(value: unknown): string | null { return canonicalActionJson(value); }

  digestAction(input: ApiTokenActionDigestInput): string {
    if (!input || ![input.userId, input.organizationId, input.memberId, input.tokenId, input.operationId, input.route].every(identifier)) {
      throw new Error("Invalid action binding");
    }
    const payload: Record<string, unknown> = { v: 1, operationId: input.operationId, route: input.route, userId: input.userId,
      organizationId: input.organizationId, memberId: input.memberId, tokenId: input.tokenId };
    // Only an explicitly projected member is bound; `undefined` means absent.
    for (const key of ["params", "query", "body"] as const) if (Object.hasOwn(input, key) && input[key] !== undefined) payload[key] = input[key];
    const canonical = canonicalActionJson(payload);
    if (canonical === null) throw new Error("Non-canonical action input");
    return createHmac("sha256", this.#digestKey).update(`filestor.api-token.action-proof.v1\0${canonical}`, "utf8").digest("hex");
  }

  /** Entries are the stable keys of the dependent rows. They may be longer
   *  than an identifier (a group ACL entry carries its folder path), so each
   *  is only required to be a non-empty string; the HMAC binds any length. */
  fingerprintImpact(input: { operationId: ApiTokenActionOperation; organizationId: string; ids: readonly string[] }): string {
    if (!input || !identifier(input.operationId) || !identifier(input.organizationId) || !Array.isArray(input.ids)
      || input.ids.some(id => typeof id !== "string" || id.length === 0)) throw new Error("Invalid impact set");
    const ids = [...new Set(input.ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const canonical = canonicalActionJson({ v: 1, operationId: input.operationId, organizationId: input.organizationId, ids })!;
    return createHmac("sha256", this.#impactKey).update(`filestor.api-token.action-proof.impact.v1\0${canonical}`, "utf8").digest("hex");
  }

  /** 12 hex characters of a keyed, domain-separated HMAC of the full value.
   *  It identifies a truncated display value without storing it; keyed so a
   *  stored mark cannot be brute-forced offline into a low-entropy value. */
  displayMark(value: string): string {
    if (typeof value !== "string") throw new Error("Invalid display value");
    return createHmac("sha256", this.#displayKey).update(`filestor.api-token.action-proof.display.v1\0${value}`, "utf8").digest("hex").slice(0, 12);
  }
}
