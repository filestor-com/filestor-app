import { mkdir, mkdtemp, stat, rename, unlink, rm, access, readdir } from "fs/promises";
import { createWriteStream } from "fs";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { join, extname } from "path";
import { spawn } from "child_process";
import type { FileSystemService } from "./filesystem.service";
import type { FileEntry, Root } from "../types";
import { sha256Hex } from "../utils/crypto";

/** Deadline for one conversion, counted from its slot being granted: opening
 *  the source, staging its bytes and the `soffice` run all share it
 *  (docs/design/fix-72-office-preview-bounds.md). Staging used to have no
 *  deadline, so a source that stalled mid-body held a slot forever. */
const CONVERT_TIMEOUT_MS = 60_000;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
/** Hard cap on input size. LibreOffice can handle bigger, but each in-flight
 *  conversion holds a soffice process for up to {@link CONVERT_TIMEOUT_MS} ms;
 *  uncapped, a user could pin many slots with arbitrarily large files. 100 MB
 *  covers any realistic Office document. */
const MAX_PREVIEW_BYTES = 100 * 1024 * 1024;

/** How many `soffice` processes this process will run at once. Every reader
 *  can trigger a conversion (the route only checks `canReadPath`), and the
 *  per-key `inflight` map only de-dupes *identical* files — N distinct files
 *  meant N concurrent LibreOffice processes, each holding a CPU and up to
 *  100 MB of input for up to a minute. Override with
 *  `FILESTOR_OFFICE_MAX_CONCURRENCY`. */
const DEFAULT_MAX_CONCURRENCY = 2;
/** How many requests may wait for a slot before we start shedding load.
 *  Without this the semaphore just moves the pile-up from soffice processes
 *  to pending HTTP requests. */
const DEFAULT_MAX_QUEUE = 16;
/** ~5% of successful conversions trigger a cache sweep. Conversions are far
 *  rarer than audit-log inserts, so the rate is higher than the audit
 *  pruner's 1%; the boot sweep covers deployments that convert rarely. */
const SWEEP_SAMPLE_RATE = 0.05;
/** How long a request may wait for a conversion slot before it is shed.
 *  Bounded well under a typical reverse-proxy read timeout (nginx defaults to
 *  60s): without a deadline the queue's worst case is
 *  `maxQueue / limit * CONVERT_TIMEOUT_MS` ≈ 8 minutes, so slots would keep
 *  being granted to sockets the client hung up on minutes earlier while live
 *  requests starved behind them. */
const ACQUIRE_TIMEOUT_MS = 20_000;
/** How long an orphaned scratch dir survives before a sweep reclaims it.
 *  Comfortably past {@link CONVERT_TIMEOUT_MS} so a live conversion is never
 *  swept out from under itself. */
const WORK_DIR_TTL_MS = 60 * 60 * 1000;
/** Names of per-(organization, root) cache directories — a sha256 hex digest. */
const SCOPE_DIR_RE = /^[0-9a-f]{64}$/;

function envInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

/** Thrown when the conversion queue is saturated. The route maps this to 503
 *  so the client can retry rather than seeing a generic failure. */
export class ConversionBusyError extends Error {
  constructor() {
    super("Too many document previews are being generated right now. Try again in a moment.");
    this.name = "ConversionBusyError";
  }
}

/** Minimal FIFO semaphore. Deliberately not a dependency — this is the only
 *  place in the backend that needs one.
 *
 *  Release hands the slot straight to the next waiter instead of
 *  decrementing and re-incrementing: a decrement would open a window where a
 *  fresh `acquire()` grabs the free slot synchronously and the woken waiter
 *  then pushes `active` past `limit`. */
export class Semaphore {
  private active = 0;
  /** `settled` lets a timed-out waiter be skipped by `release` without
   *  having to splice it out of the middle of the queue from a timer. */
  private waiters: Array<{ grant: () => void; settled: boolean }> = [];

  constructor(
    private readonly limit: number,
    private readonly maxQueue: number,
    private readonly waitTimeoutMs = ACQUIRE_TIMEOUT_MS,
  ) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.limit) {
      this.active++;
    } else {
      if (this.waiters.length >= this.maxQueue) throw new ConversionBusyError();
      const waiter: { grant: () => void; settled: boolean } = { grant: () => {}, settled: false };
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (waiter.settled) return;
          waiter.settled = true;
          // Drop it from the queue so the slot isn't handed to a request
          // whose client gave up, and so the queue depth reflects reality.
          const at = this.waiters.indexOf(waiter);
          if (at >= 0) this.waiters.splice(at, 1);
          reject(new ConversionBusyError());
        }, this.waitTimeoutMs);
        waiter.grant = () => {
          if (waiter.settled) return;
          waiter.settled = true;
          clearTimeout(timer);
          resolve();
        };
        this.waiters.push(waiter);
      });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      // Skip anyone who timed out between being queued and this release.
      let next = this.waiters.shift();
      while (next?.settled) next = this.waiters.shift();
      if (next) next.grant();
      else this.active--;
    };
  }
}

/** Thrown when LibreOffice isn't installed on the backend host. The route
 *  layer maps this to a 503 with a clear hint so the frontend can render a
 *  "preview unavailable" panel instead of a generic 500. */
export class LibreOfficeUnavailableError extends Error {
  constructor() {
    super("LibreOffice (soffice) is not installed on the backend. Install libreoffice to enable Office file previews.");
    this.name = "LibreOfficeUnavailableError";
  }
}

/** Thrown when conversion runs but produces no output (corrupt input, etc). */
export class ConversionFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversionFailedError";
  }
}

type Resolved = Promise<{ path: string } | null>;
let cachedBinary: Resolved | null = null;
let lookupOverride: (() => Promise<string | null>) | null = null;

/** Test hook: override the binary locator. Pass `null` to restore. */
export function _setLibreOfficeLookup(fn: (() => Promise<string | null>) | null): void {
  lookupOverride = fn;
  cachedBinary = null;
}

/** Locate the LibreOffice binary once and cache the result. Returns the
 *  absolute path or null if neither `soffice` nor `libreoffice` is on PATH. */
async function findLibreOffice(): Promise<string | null> {
  if (lookupOverride) return lookupOverride();
  if (cachedBinary) return (await cachedBinary)?.path ?? null;
  cachedBinary = (async () => {
    // Common system paths first — avoids spawning `which` on the hot path.
    for (const candidate of ["/usr/bin/soffice", "/usr/bin/libreoffice", "/usr/local/bin/soffice"]) {
      if (await access(candidate).then(() => true, () => false)) {
        return { path: candidate };
      }
    }
    // PATH lookup fallback.
    for (const name of ["soffice", "libreoffice"]) {
      try {
        const path = await new Promise<string>((resolve, reject) => {
          const child = spawn("which", [name]);
          let out = "";
          child.stdout?.on("data", (b) => { out += b.toString(); });
          child.on("error", reject);
          child.on("close", (code) => {
            if (code === 0) resolve(out.trim()); else reject(new Error("not found"));
          });
        });
        if (path) return { path };
      } catch { /* try next */ }
    }
    return null;
  })();
  return (await cachedBinary)?.path ?? null;
}

/** Convert exposed for tests so they can clear it between assertions. */
export function _resetBinaryCache(): void {
  cachedBinary = null;
}

const CONVERTIBLE_MIMES = new Set([
  // Modern Office. The frontend prefers client-side rendering (mammoth /
  // SheetJS) but falls back here if those libs throw on a particular file.
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // Legacy Office binary formats — no good JS renderer; LibreOffice handles
  // these well.
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
  // Other formats LibreOffice handles cleanly.
  "application/rtf",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
]);

export function isConvertibleMime(mimeType: string | null | undefined): boolean {
  return !!mimeType && CONVERTIBLE_MIMES.has(mimeType);
}

export class OfficeConversionService {
  private cacheDir: string;
  /**
   * Scratch space for in-progress conversions. Deliberately under `dataDir`
   * rather than `os.tmpdir()`: publishing a finished PDF uses `rename`, which
   * throws EXDEV across filesystems, and in the compose deployment `/tmp` is
   * the container's overlayfs while `FILESTOR_DATA_DIR` is a mounted volume.
   * Same parent = same device = the atomic publish the cache-hit path needs.
   */
  private workRoot: string;
  private inflight = new Map<string, Promise<string>>();
  private semaphore: Semaphore;
  /** Guards against overlapping sweeps (a sampled sweep firing while the
   *  boot sweep is still walking the directory). */
  private sweeping = false;
  /**
   * Serializes publishing a converted PDF against deleting a cache entry.
   *
   * Checking `inflight` and re-`stat`ing before the unlink narrows the race
   * but cannot close it: a conversion can enter `inflight` after the check,
   * `rename` after the confirming stat, and still lose its fresh file to the
   * unlink that follows — leaving `convertToPdf` returning a path that no
   * longer exists. Rename and unlink have to be mutually exclusive, not
   * merely ordered. Contention is negligible: rename is a metadata op and
   * sweeps are rare.
   */
  private publishLock: Promise<unknown> = Promise.resolve();

  constructor(
    dataDir: string,
    private fsService: FileSystemService,
    /** Test hook: the conversion deadline; production uses CONVERT_TIMEOUT_MS. */
    private readonly timeoutMs = CONVERT_TIMEOUT_MS,
  ) {
    this.cacheDir = join(dataDir, "preview-cache");
    this.workRoot = join(dataDir, "preview-work");
    this.semaphore = new Semaphore(
      envInt("FILESTOR_OFFICE_MAX_CONCURRENCY", DEFAULT_MAX_CONCURRENCY),
      envInt("FILESTOR_OFFICE_MAX_QUEUE", DEFAULT_MAX_QUEUE),
    );
  }

  /** Ensure a cached PDF exists for `filePath` and return its absolute path.
   *  Cache keyed on organization + root + path + size + mtime, under a
   *  per-(organization, root) directory: the cache is shared by every tenant
   *  on this backend, so a key without the authorization scope would let one
   *  tenant's colliding path/size/mtime hit another tenant's rendered PDF
   *  (docs/design/security-office-preview-cache-scope.md). Size + mtime make
   *  re-edits invalidate naturally. `root` is the root the route already
   *  resolved and authorized; it is also what the bytes are read from, so the
   *  cache scope and the source can never disagree.
   *  De-dupes concurrent requests for the same key. Callers stream the file
   *  back to the client instead of buffering it in memory. */
  async convertToPdf(organizationId: string, filePath: string, root: Root): Promise<string> {
    const info = await this.fsService.getFileInfo(organizationId, filePath, root);
    if (!isConvertibleMime(info.mimeType)) {
      throw new ConversionFailedError(`Unsupported mime type for preview: ${info.mimeType ?? "unknown"}`);
    }
    if (info.size > MAX_PREVIEW_BYTES) {
      throw new ConversionFailedError(
        `File is too large to preview (${info.size} bytes; limit is ${MAX_PREVIEW_BYTES}). Download the file instead.`,
      );
    }

    const scope = cacheScope(organizationId, root.id);
    const cacheKey = sha256(JSON.stringify([organizationId, root.id, filePath, info.size, info.modifiedAt]));
    const scopeDir = join(this.cacheDir, scope);
    const cachePath = join(scopeDir, `${cacheKey}.pdf`);
    // In-flight entries are tracked by their path relative to cacheDir so the
    // sweep can recognize them (see sweepCache).
    const inflightKey = `${scope}/${cacheKey}`;

    if (await isFresh(cachePath, CACHE_TTL_MS)) return cachePath;

    // De-dupe concurrent conversions of the same key.
    const existing = this.inflight.get(inflightKey);
    if (existing) return existing;

    const work = this.convertInternal(organizationId, filePath, info, scopeDir, cachePath, root)
      .finally(() => this.inflight.delete(inflightKey));
    this.inflight.set(inflightKey, work);
    return work;
  }

  /**
   * Delete cache entries older than the TTL. `convertToPdf` only ever
   * *checks* freshness, so without this a re-saved document leaves its old
   * PDF behind forever and `preview-cache/` grows without bound.
   *
   * Called from a low-probability sample after each conversion plus a
   * boot-time sweep — the same "no separate cron" pattern the audit-log
   * retention pruner uses. Returns the number of files removed.
   */
  async sweepCache(now = Date.now()): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    try {
      let entries: string[];
      try {
        entries = await readdir(this.cacheDir);
      } catch {
        return 0; // cache dir not created yet — nothing to sweep
      }
      let removed = 0;
      for (const name of entries) {
        // Only per-(organization, root) digest directories hold cache
        // entries; anything else is not ours — leave it alone.
        if (!SCOPE_DIR_RE.test(name)) continue;
        const full = join(this.cacheDir, name);
        let scoped: string[];
        try {
          scoped = await readdir(full);
        } catch {
          continue; // not a directory / already gone
        }
        for (const file of scoped) {
          if (!file.endsWith(".pdf")) continue;
          // A conversion for this exact key is running: it is about to
          // `rename` a FRESH pdf onto this path. Deleting on the strength of
          // the stale file's mtime would then unlink the replacement, and
          // convertToPdf would hand the route a path that no longer exists.
          // In-flight keys are `<scope>/<key>`, so this is a direct lookup.
          if (this.inflight.has(`${name}/${file.slice(0, -".pdf".length)}`)) continue;
          const entry = join(full, file);
          try {
            // stat + unlink inside the lock, so a conversion cannot publish
            // between deciding this entry is stale and removing it.
            const gone = await this.withPublishLock(async () => {
              const st = await stat(entry);
              if (now - st.mtimeMs < CACHE_TTL_MS) return false;
              await unlink(entry);
              return true;
            });
            if (gone) removed++;
          } catch { /* raced with another sweep / already gone */ }
        }
      }
      // Scratch dirs are removed in convertInternal's `finally`; this catches
      // the ones a hard crash orphaned. They now live on the data volume
      // rather than in os.tmpdir(), so no OS temp reaper will do it for us.
      // One hour is far past the 60s conversion timeout, so an in-flight
      // conversion can never be swept out from under itself.
      await this.sweepWorkDirs(now).catch(() => {});
      return removed;
    } finally {
      this.sweeping = false;
    }
  }

  /** Run `fn` with exclusive access to the cache directory's publish/delete
   *  critical section. See {@link publishLock}. */
  private withPublishLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.publishLock.then(fn, fn);
    // Swallow on the chain itself so one failure can't poison every later
    // caller; the real result still propagates to this call's awaiter.
    this.publishLock = run.then(() => {}, () => {});
    return run;
  }

  /** Remove scratch dirs orphaned by a crash. Separate from the PDF sweep so
   *  a failure here can't abort cache retention. */
  private async sweepWorkDirs(now: number): Promise<void> {
    let entries: string[];
    try {
      entries = await readdir(this.workRoot);
    } catch {
      return;
    }
    for (const name of entries) {
      if (!name.startsWith("pdf-")) continue;
      const full = join(this.workRoot, name);
      try {
        const s = await stat(full);
        if (now - s.mtimeMs < WORK_DIR_TTL_MS) continue;
        await rm(full, { recursive: true, force: true });
      } catch { /* raced with the owning conversion / already gone */ }
    }
  }

  private async convertInternal(
    organizationId: string,
    filePath: string,
    info: FileEntry,
    scopeDir: string,
    cachePath: string,
    root: Root,
  ): Promise<string> {
    const binary = await findLibreOffice();
    if (!binary) throw new LibreOfficeUnavailableError();

    // Bound global concurrency for the whole conversion, not just the
    // `soffice` call: the source download stages up to MAX_PREVIEW_BYTES on
    // disk, so leaving it outside the gate would just move the pile-up from
    // processes to temp files. Throws ConversionBusyError (→ 503) once the
    // wait queue is full instead of accepting unbounded pending work.
    const release = await this.semaphore.acquire();
    // One deadline for everything the slot is held for (FIX-72).
    const deadline = new AbortController();
    const timer = setTimeout(
      () => deadline.abort(new ConversionFailedError(`Preview timed out after ${this.timeoutMs}ms`)),
      this.timeoutMs,
    );
    const fileName = info.name;
    // Everything past the acquire lives in the try so a failure in setup
    // (mkdir/mkdtemp) can't leak the semaphore slot.
    let workDir: string | null = null;
    let inputPath: string | null = null;
    try {
      await mkdir(scopeDir, { recursive: true });
      await mkdir(this.workRoot, { recursive: true });

      // Work in a per-conversion temp dir so concurrent runs don't collide.
      // LibreOffice's --outdir writes "<basename>.pdf" — if two requests for
      // foo.docx and other/foo.docx ran in the same dir, the second would
      // clobber the first. It lives under workRoot, not os.tmpdir(), so the
      // publishing `rename` below stays on one device — see workRoot's doc.
      workDir = await mkdtemp(join(this.workRoot, "pdf-"));
      inputPath = join(workDir, safeBaseName(fileName));
      const expectedOut = join(workDir, basenameNoExt(fileName) + ".pdf");

      // Stream the source bytes to disk. We rely on FileSystemService to
      // authorize the read (it already did, via getFileInfo above). The
      // storage behind the root is tenant-controlled, so the body is held to
      // the size the metadata reported (already under MAX_PREVIEW_BYTES)
      // rather than trusted to match it (FIX-72).
      const stream = await beforeDeadline(
        this.fsService.readFile(organizationId, filePath, root),
        deadline.signal,
        (late) => void late.cancel().catch(() => {}),
      );
      try {
        await pipeline(
          Readable.fromWeb(stream as never),
          byteLimit(info.size),
          createWriteStream(inputPath),
          { signal: deadline.signal },
        );
      } catch (err) {
        throw deadline.signal.aborted ? deadline.signal.reason : err;
      }

      await runLibreOffice(binary, inputPath, workDir, deadline.signal);

      if (!(await access(expectedOut).then(() => true, () => false))) {
        throw new ConversionFailedError("LibreOffice did not produce a PDF output");
      }

      // Atomically publish the cache entry (mv) so partial files never appear
      // on a hit path. The temp PDF + workDir are cleaned in `finally`.
      // Under publishLock so a concurrent sweep can't unlink what we just
      // published — see that field's doc.
      await this.withPublishLock(() => rename(expectedOut, cachePath));

      // Sampled retention sweep — see sweepCache. Fire-and-forget: a failed
      // sweep must never fail the conversion the user is waiting on.
      if (Math.random() < SWEEP_SAMPLE_RATE) {
        void this.sweepCache().catch((err) => {
          console.error("preview-cache sweep failed (sampled run)", { err });
        });
      }

      return cachePath;
    } finally {
      clearTimeout(timer);
      release();
      // Best-effort cleanup. Swallow errors; the OS temp reaper will get
      // anything we miss.
      if (inputPath) await unlink(inputPath).catch(() => {});
      if (workDir) await rmdirSafe(workDir);
    }
  }
}

// --- helpers --------------------------------------------------------------

function sha256(input: string): string {
  return sha256Hex(input);
}

/** Cache subdirectory for one (organization, root). A digest, so ids never
 *  become path segments; see docs/design/security-office-preview-cache-scope.md. */
function cacheScope(organizationId: string, rootId: string): string {
  return sha256(JSON.stringify([organizationId, rootId]));
}

async function isFresh(path: string, ttlMs: number): Promise<boolean> {
  try {
    const s = await stat(path);
    return Date.now() - s.mtimeMs < ttlMs;
  } catch {
    return false;
  }
}

function safeBaseName(name: string): string {
  // Strip path separators — we already have an arbitrary file name from
  // userspace; we don't trust it as a path.
  return name.replace(/[\\/]/g, "_");
}

function basenameNoExt(name: string): string {
  const safe = safeBaseName(name);
  return safe.slice(0, safe.length - extname(safe).length);
}

/** Passes at most `limit` bytes; one more fails the staging pipeline, which
 *  cancels the source stream. */
function byteLimit(limit: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > limit) {
        callback(new ConversionFailedError(
          `The file is larger than its listed size (${limit} bytes); it may have changed. Try the preview again.`,
        ));
      } else {
        callback(null, chunk);
      }
    },
  });
}

/** `work`, unless `signal` aborts first: then the abort reason, and a value
 *  that arrives late is handed to `discard` (a source stream to cancel). */
function beforeDeadline<T>(work: Promise<T>, signal: AbortSignal, discard: (late: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) discard(value);
        else resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function runLibreOffice(binary: string, inputPath: string, outDir: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    // --headless: no GUI. --convert-to pdf: target format. --outdir: where
    // the .pdf lands. Argv form (no shell) so user-controlled filenames
    // can't inject shell metacharacters.
    // `detached` makes the child lead its own process group. `soffice` is a
    // wrapper whose oosplash forks soffice.bin, which does the conversion;
    // killing the child alone would leave soffice.bin running (FIX-93).
    const child = spawn(binary, [
      "--headless",
      "--nologo",
      "--nofirststartwizard",
      "--convert-to", "pdf",
      "--outdir", outDir,
      inputPath,
    ], { stdio: ["ignore", "pipe", "pipe"], detached: true });

    let stderr = "";
    child.stderr?.on("data", (b) => { if (stderr.length < 4096) stderr += b.toString(); });
    // The conversion's deadline, shared with staging; the time staging used
    // is not given back to soffice. It kills the whole process group.
    const onAbort = () => {
      try {
        if (child.pid === undefined) throw new Error("not started");
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });

    child.on("error", (err) => {
      signal.removeEventListener("abort", onAbort);
      reject(new ConversionFailedError(`LibreOffice failed to start: ${err.message}`));
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", onAbort);
      if (code === 0) resolve();
      else reject(new ConversionFailedError(`LibreOffice exited with code ${code}${stderr ? `: ${stderr.slice(0, 500)}` : ""}`));
    });
  });
}

async function rmdirSafe(dir: string): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true });
  } catch { /* best-effort */ }
}
