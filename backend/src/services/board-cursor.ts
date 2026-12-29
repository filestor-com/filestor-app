// Opaque keyset cursors for Board lists (docs/design/board-m1-domain.md
// § Routes): bounded base64url JSON of the sort tuple plus a digest of the
// canonical filters. A cursor is never authority: the service re-applies the
// tenant, readability and filters on every page, and a cursor minted for
// different filters is refused.
import { createHash } from "node:crypto";
import { BoardError } from "./board-errors";

/** Long enough for a 200-character multibyte display name plus an ID. */
export const MAX_CURSOR_LENGTH = 2048;
const MAX_ENTRY_LENGTH = 1024;

export function filterDigest(filters: unknown): string {
  return createHash("sha256").update(JSON.stringify(filters)).digest("hex").slice(0, 24);
}

export function encodeCursor(position: readonly (string | null)[], digest: string): string {
  return Buffer.from(JSON.stringify({ v: 1, p: position, d: digest }), "utf8").toString("base64url");
}

/** Decodes a cursor whose position has exactly `arity` string entries and
 *  whose digest matches. Anything else is BOARD_INVALID_CURSOR. */
export function decodeCursor(cursor: string | undefined, digest: string, arity: number): string[] | null {
  if (cursor === undefined || cursor === "") return null;
  const invalid = () => new BoardError("BOARD_INVALID_CURSOR");
  if (cursor.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (typeof parsed !== "object" || parsed === null) throw invalid();
  const { v, p, d } = parsed as { v?: unknown; p?: unknown; d?: unknown };
  if (v !== 1 || d !== digest || !Array.isArray(p) || p.length !== arity) throw invalid();
  if (!p.every((entry) => typeof entry === "string" && entry.length <= MAX_ENTRY_LENGTH)) throw invalid();
  return p as string[];
}

/** A positive bigint rank within Postgres's signed range, as decimal text. */
export function cursorRank(value: string): bigint {
  if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 2n ** 63n - 1n) throw new BoardError("BOARD_INVALID_CURSOR");
  return BigInt(value);
}

/** A timestamp as a board's repository emits it: Postgres timestamptz text
 *  (`updated_at::text`), or a board file's ISO text (`toISOString`, S1l-2:
 *  a bucket board's pages past the first were refused before). */
export function cursorTimestamp(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?([+-]\d{2})(:\d{2})?$/.exec(value)
    ?? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{3})?Z$/.exec(value);
  if (!match || Number.isNaN(Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`))) {
    throw new BoardError("BOARD_INVALID_CURSOR");
  }
  return value;
}

/** A non-empty identifier entry. */
export function cursorId(value: string): string {
  if (value.length === 0 || value.length > 128) throw new BoardError("BOARD_INVALID_CURSOR");
  return value;
}
