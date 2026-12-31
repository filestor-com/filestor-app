// Conditional SQLite snapshots shared by Board and issue databases.
// Each domain provides its own schema, key generation and storage errors.
// - Reads use a local cache keyed by the object's ETag, revalidated with a
//   conditional GET; a changed database is downloaded, decompressed within the
//   size limit and verified before anything reads it.
// - Each write attempt copies the cached file to a private snapshot, runs the
//   write in one SQLite transaction there and uploads it with If-Match. Only
//   a successful upload publishes the snapshot into the cache (an atomic
//   rename; open readers keep the previous file). A lost race (412) re-reads
//   and retries, at most three more times; any other upload failure drops
//   the cache entry, because the outcome is unknown.
// - Writes to one database in one process are serialized, so compare-and-swap
//   only arbitrates between processes.
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Database } from "bun:sqlite";
import type { Root } from "../types";
import { BOARD_DATABASE_MAX_BYTES, type BoardObjectRead, type BoardObjectWrite, type BoardWriteOptions } from "./board-store-ports";
import { openBoardDatabase as openSnapshot } from "./board-database-schema";

export interface SnapshotSchema {
  initialize(db: Database, id: string): void;
  migrate(db: Database): void;
  assertInvariants(db: Database, id: string): void;
  verify(file: string, id: string): { ok: boolean };
}

type Failure = "NOT_FOUND" | "STORAGE_BUSY" | "STORAGE_FULL" | "STORAGE_UNAVAILABLE" | "STORAGE_CORRUPT";

interface SnapshotAdapter<Location> {
  id(location: Location): string;
  get(location: Location, etag?: string): Promise<BoardObjectRead>;
  put(location: Location, body: Uint8Array, condition: { ifMatch: string } | { ifNoneMatch: "*" }): Promise<BoardObjectWrite>;
  delete(location: Location): Promise<void>;
  error(code: Failure, missing?: boolean): Error;
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** One attempt plus three retries after a lost race. */
const MAX_WRITE_ATTEMPTS = 4;
/** A superseded cache file is removed after this long; readers and writers
 *  that captured it before have finished with it by then. */
const SUPERSEDED_FILE_GRACE_MS = 60_000;
/** Each store instance touches its directory's heartbeat this often... */
const HEARTBEAT_MS = 60_000;
/** ...and a directory whose heartbeat is older than this belongs to a
 *  process that has gone; the next store to start removes it. */
const ORPHAN_AFTER_MS = 10 * 60_000;

interface CacheEntry {
  readonly etag: string;
  readonly file: string;
}

export abstract class R2SnapshotStore<Location extends { root: Root }, Handle> {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly tails = new Map<string, Promise<unknown>>();
  /** This instance's own directory: other processes sharing `cacheDir`
   *  never touch it while its heartbeat is fresh. */
  private readonly instanceDir: string;
  private started: Promise<void> | undefined;

  protected constructor(
    private readonly transport: SnapshotAdapter<Location>,
    private readonly schema: SnapshotSchema,
    /** A private directory for cached and working files. */
    private readonly cacheDir: string,
  ) {
    this.instanceDir = join(cacheDir, "instances", randomUUID());
  }

  /** Creates this instance's directory and heartbeat, and removes the
   *  directories of instances whose heartbeat stopped (a previous process). */
  private start(): Promise<void> {
    this.started ??= (async () => {
      await mkdir(this.instanceDir, { recursive: true, mode: 0o700 });
      const heartbeat = join(this.instanceDir, ".alive");
      await writeFile(heartbeat, "");
      setInterval(() => {
        const now = new Date();
        void utimes(heartbeat, now, now).catch(() => undefined);
      }, HEARTBEAT_MS).unref?.();
      const parent = join(this.cacheDir, "instances");
      for (const name of await readdir(parent)) {
        const dir = join(parent, name);
        if (dir === this.instanceDir) continue;
        // A directory without a heartbeat may belong to an instance that is
        // starting right now: judge it by its own age instead.
        const beat = await stat(join(dir, ".alive")).catch(() => null) ?? await stat(dir).catch(() => null);
        const age = beat ? Date.now() - beat.mtimeMs : 0;
        if (age > ORPHAN_AFTER_MS) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    })();
    return this.started;
  }

  async destroy(location: Location): Promise<void> {
    const key = this.keyOf(location);
    await this.transport.delete(location);
    this.forget(key);
  }

  async create(location: Location, seed?: (db: Handle) => void): Promise<boolean> {
    const key = this.keyOf(location);
    const work = await this.workFile("create");
    try {
      const db = openSnapshot(work, { readonly: false, create: true });
      try {
        this.schema.initialize(db, this.transport.id(location));
        if (seed) {
          seed(db as unknown as Handle);
          this.schema.assertInvariants(db, this.transport.id(location));
        }
      } finally {
        db.close();
      }
      const put = await this.put(location, work, { ifNoneMatch: "*" });
      if (put.status === "precondition-failed") return false;
      await this.publish(key, work, put.etag);
      return true;
    } finally {
      await rm(work, { force: true });
    }
  }

  async read<T>(location: Location, read: (db: Handle) => T | Promise<T>): Promise<T> {
    const entry = await this.current(location);
    const db = openSnapshot(entry.file, { readonly: true });
    try {
      // Awaited before closing, so an async callback keeps its handle.
      return await read(db as unknown as Handle);
    } finally {
      db.close();
    }
  }

  protected async readEmpty<T>(id: string, read: (db: Handle) => T | Promise<T>): Promise<T> {
    const work = await this.workFile("empty");
    try {
      const created = openSnapshot(work, { readonly: false, create: true });
      try {
        this.schema.initialize(created, id);
      } finally {
        created.close();
      }
      const db = openSnapshot(work, { readonly: true });
      try {
        return await read(db as unknown as Handle);
      } finally {
        db.close();
      }
    } finally {
      await rm(work, { force: true });
    }
  }

  write<T>(location: Location, write: (db: Handle) => T | Promise<T>, options: BoardWriteOptions = {}): Promise<T> {
    const key = this.keyOf(location);
    // Serialize writes to one database in this process.
    const previous = this.tails.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.writeAttempts(location, key, write, options));
    const tail = run.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return run;
  }

  private async writeAttempts<T>(
    location: Location,
    key: string,
    write: (db: Handle) => T | Promise<T>,
    options: BoardWriteOptions,
  ): Promise<T> {
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
      const entry = await this.current(location);
      const work = await this.workFile("write");
      try {
        try {
          await copyFile(entry.file, work);
        } catch {
          // The captured file was superseded and removed: read again.
          continue;
        }
        // A domain error thrown by `write` rolls the transaction back and
        // propagates; nothing is uploaded and the cache is untouched.
        const result = await this.applyWrite(work, this.transport.id(location), write, options);
        const put = await this.put(location, work, { ifMatch: entry.etag });
        if (put.status === "precondition-failed") {
          this.forget(key);
          continue;
        }
        await this.publish(key, work, put.etag);
        return result;
      } finally {
        await rm(work, { force: true });
      }
    }
    throw this.transport.error("STORAGE_BUSY");
  }

  /** Runs the write between BEGIN IMMEDIATE and COMMIT on the private
   *  snapshot (section 15.2). The handle stays open until the callback
   *  settles; a rejection rolls back. The snapshot is private to this attempt
   *  and writes to the database are serialized, so awaiting inside is safe. */
  private async applyWrite<T>(file: string, id: string, write: (db: Handle) => T | Promise<T>, options: BoardWriteOptions): Promise<T> {
    const db = openSnapshot(file, { readonly: false });
    try {
      this.schema.migrate(db);
      db.run("BEGIN IMMEDIATE");
      let result: T;
      try {
        result = await write(db as unknown as Handle);
        this.schema.assertInvariants(db, id);
      } catch (error) {
        db.run("ROLLBACK");
        throw error;
      }
      db.run("COMMIT");
      if (options.compact) db.run("VACUUM");
      return result;
    } finally {
      db.close();
    }
  }

  /** Uploads a working file; an error other than a lost race drops the
   *  cache entry, since the upload may or may not have landed. */
  private async put(
    location: Location,
    file: string,
    condition: { readonly ifMatch: string } | { readonly ifNoneMatch: "*" },
  ) {
    const raw = await readFile(file);
    if (raw.byteLength > BOARD_DATABASE_MAX_BYTES) throw this.transport.error("STORAGE_FULL");
    const key = this.keyOf(location);
    try {
      return await this.transport.put(location, gzipSync(raw), condition);
    } catch {
      this.forget(key);
      throw this.transport.error("STORAGE_UNAVAILABLE");
    }
  }

  /** The latest committed database, from the cache when its ETag is current. */
  private async current(location: Location): Promise<CacheEntry> {
    const key = this.keyOf(location);
    const cached = this.cache.get(key);
    let read;
    try {
      read = await this.transport.get(location, cached?.etag);
    } catch {
      throw this.transport.error("STORAGE_UNAVAILABLE");
    }
    if (read.status === "not-modified" && cached) return cached;
    if (read.status !== "ok") {
      this.forget(key);
      if (read.status === "missing") throw this.transport.error("STORAGE_UNAVAILABLE", true);
      throw this.transport.error("STORAGE_CORRUPT");
    }
    const work = await this.workFile("download");
    try {
      let raw: Buffer;
      try {
        raw = gunzipSync(read.body, { maxOutputLength: BOARD_DATABASE_MAX_BYTES });
      } catch {
        throw this.transport.error("STORAGE_CORRUPT");
      }
      await writeFile(work, raw, { mode: 0o600 });
      if (!this.schema.verify(work, this.transport.id(location)).ok) throw this.transport.error("STORAGE_CORRUPT");
      return await this.publish(key, work, read.etag);
    } catch (error) {
      this.forget(key);
      throw error;
    } finally {
      await rm(work, { force: true });
    }
  }

  /** Moves a verified or committed file into the cache under a name of its
   *  own, so a file captured for one ETag never changes underneath its
   *  reader or writer, and records it as the database's current entry. */
  private async publish(key: string, file: string, etag: string): Promise<CacheEntry> {
    await this.start();
    const target = join(this.instanceDir, `${key.replace(":", "_")}-${randomUUID()}.sqlite`);
    await rename(file, target);
    const entry = { etag, file: target };
    const previous = this.cache.get(key);
    this.cache.set(key, entry);
    if (previous) {
      setTimeout(() => void rm(previous.file, { force: true }), SUPERSEDED_FILE_GRACE_MS).unref?.();
    }
    return entry;
  }

  /** Drops a database's cache entry; its file is removed after the grace period. */
  private forget(key: string): void {
    const previous = this.cache.get(key);
    if (!previous) return;
    this.cache.delete(key);
    setTimeout(() => void rm(previous.file, { force: true }), SUPERSEDED_FILE_GRACE_MS).unref?.();
  }

  private async workFile(kind: string): Promise<string> {
    await this.start();
    return join(this.instanceDir, `${kind}-${randomUUID()}.work.sqlite`);
  }

  private keyOf(location: Location): string {
    if (!ID_RE.test(this.transport.id(location))) throw this.transport.error("NOT_FOUND");
    return `${location.root.id}:${this.transport.id(location)}`;
  }
}
