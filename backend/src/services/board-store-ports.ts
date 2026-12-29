// Ports for Board's per-board SQLite database (S1d,
// docs/design/board-storage-sqlite-r2.md sections 4, 5 and 11). Services own
// these interfaces; R2BoardStore implements BoardStore, and R2StorageService
// implements BoardObjectTransport over the workspace's own bucket.
import type { Root } from "../types";

/** Refuse growth past this many uncompressed bytes (section 9). */
export const BOARD_DATABASE_MAX_BYTES = 96 * 1024 * 1024;
/** The largest compressed object a supported database can produce: gzip's
 *  worst case for incompressible data is stored blocks, 5 bytes per 64 KiB
 *  plus a small header, so the database limit plus 1 MiB always suffices. */
export const BOARD_OBJECT_MAX_BYTES = BOARD_DATABASE_MAX_BYTES + 1024 * 1024;

declare const boardDatabaseBrand: unique symbol;

/** An open board database. Opaque to services: only the board store and the
 *  board SQLite repositories see inside it. */
export type BoardDatabase = { readonly [boardDatabaseBrand]: true };

/** Where a board's database lives: the root that holds it and the board ID. */
export interface BoardLocation {
  readonly root: Root;
  readonly boardId: string;
}

/** What a bucket board's write leaves for Postgres (S1i): audit events, job
 *  enqueues and asset bookkeeping, drained after the upload. A GitHub
 *  import's progress (S1k-5a, `binding_progress`) went with imports
 *  (docs/design/board-github-imports-removed.md, PR 5a): nothing writes it,
 *  and schema v12 deletes it, but a file not yet written since then (reads
 *  don't migrate) may still hold a row, which the drain skips. */
export type BoardOutboxKind =
  | "audit" | "job" | "asset_write" | "asset_write_settle" | "asset_purge" | "asset_purge_pass" | "asset_purge_deleted"
  | "binding_progress";

export interface BoardOutboxRow {
  sequence: bigint;
  eventId: string;
  kind: BoardOutboxKind;
  payload: unknown;
}

/** Signs and verifies records the server keeps in a board file and later
 *  trusts (section 5.1). `parts` are the record's bound fields in order. */
export interface BoardRecordSigner {
  sign(parts: readonly string[]): string;
  verify(parts: readonly string[], signature: string): boolean;
}

export interface BoardWriteOptions {
  /** Rebuild the file before upload so removed text leaves no free pages
   *  (removal and redaction, section 7). */
  readonly compact?: boolean;
}

export interface BoardStore {
  /** Creates the board's database. Exactly one creator wins: false when the
   *  file already exists. */
  create(location: BoardLocation): Promise<boolean>;
  /** Board deletion: deletes the board's database file and this instance's
   *  cached copy. Idempotent. */
  destroy(location: BoardLocation): Promise<void>;
  /** Runs `read` against the latest committed database, read-only. The
   *  database stays open until the callback (sync or async) settles. */
  read<T>(location: BoardLocation, read: (db: BoardDatabase) => T | Promise<T>): Promise<T>;
  /** Runs `read` against a new, empty database for `boardId`, read-only: an
   *  unknown board reads as an empty one (S1l-3a). Nothing is stored. */
  readEmpty<T>(boardId: string, read: (db: BoardDatabase) => T | Promise<T>): Promise<T>;
  /** Runs `write` between BEGIN IMMEDIATE and COMMIT on a private snapshot,
   *  awaiting it if async, then commits the snapshot with compare-and-swap.
   *  A rejected callback rolls back and uploads nothing. After a lost race
   *  the board is re-read and `write` runs again, at most three more times,
   *  then the call fails with BOARD_STORAGE_BUSY. `write` may read Postgres
   *  but must write nothing outside the board database: it may run more
   *  than once (section 15.2). */
  write<T>(location: BoardLocation, write: (db: BoardDatabase) => T | Promise<T>, options?: BoardWriteOptions): Promise<T>;
}

export type BoardObjectRead =
  | { readonly status: "ok"; readonly body: Uint8Array; readonly etag: string }
  | { readonly status: "not-modified" }
  | { readonly status: "missing" };

export type BoardObjectWrite =
  | { readonly status: "ok"; readonly etag: string }
  | { readonly status: "precondition-failed" };

/** Conditional object operations on keys the board store generates under a
 *  root's reserved `.filestor/boards/` directory. Never a request's path. */
export interface BoardObjectTransport {
  getBoardObject(root: Root, key: string, ifNoneMatch?: string): Promise<BoardObjectRead>;
  putBoardObject(
    root: Root,
    key: string,
    body: Uint8Array,
    condition: { readonly ifMatch: string } | { readonly ifNoneMatch: "*" },
  ): Promise<BoardObjectWrite>;
  /** Idempotent: deleting a missing object succeeds. */
  deleteBoardObject(root: Root, key: string): Promise<void>;
}
