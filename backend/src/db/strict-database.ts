import { Pool, type PoolClient, type QueryResult, type QueryResultRow, type CustomTypesConfig } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";

export type DatabaseValidationFailure =
  | "configuration_rejected"
  | "connection_rejected"
  | "validation_rejected"
  | "validation_timeout"
  | "pool_retired"
  | "pool_error"
  | "initialization_failed";

/** No driver error, query, connection string, or validator cause crosses this boundary. */
export class DatabaseValidationError extends Error {
  constructor(readonly code: DatabaseValidationFailure) {
    super(`Strict database initialization: ${code}`);
    this.name = "DatabaseValidationError";
  }
}

export interface DatabaseConnectionValidation {
  /** Synchronous descriptor/endpoint checks, before constructing or acquiring a pool. */
  validateConnectionConfiguration(connectionString: string): void;
  /** Fixed attestation queries on this exact lease; application SQL must wait. */
  validateConnectedDatabase(client: PoolClient, signal: AbortSignal): Promise<void>;
  validationTimeoutMs?: number;
  signal?: AbortSignal;
  /** A safe lifecycle signal, never the original driver error/client. */
  onFailure?(code: DatabaseValidationFailure): void;
}

type Release = PoolClient["release"];
type CheckoutCallback = (error: Error | undefined, client: PoolClient | undefined, release: Release) => void;
export interface StrictLease {
  query<R extends QueryResultRow = any>(text: string, values?: unknown[]): Promise<QueryResult<R>>;
  release(error?: Error | boolean): void;
}
export interface StrictPool {
  connect(): Promise<StrictLease>;
  assertActive(): void;
  end(): Promise<void>;
}
type DriverConfig = { text: string; name?: string; values?: unknown[]; rowMode?: "array"; types?: CustomTypesConfig };
type QueryCallback = (error: Error | null | undefined, result?: QueryResult) => void;
type DriverQuery = {
  <R extends QueryResultRow = any>(input: string | DriverConfig, values?: unknown[]): Promise<QueryResult<R>>;
  (input: string | DriverConfig, callback: QueryCallback): void;
  (input: string | DriverConfig, values: unknown[] | undefined, callback: QueryCallback): void;
};
type ErrorHandler = (this: DriverLease, error: Error) => void;
type DriverLease = { query: DriverQuery; release: Release; once(event: "error", handler: ErrorHandler): DriverLease; removeListener(event: "error", handler: ErrorHandler): DriverLease };
type Lease = { physical: PoolClient; driver: DriverLease; public: StrictLease; destroy(): void };
const unsupported = () => new TypeError("Unsupported strict database operation");

// Sole structural boundary: pinned pg/Drizzle use only DriverLease's audited
// methods. This does not claim general PoolClient compatibility or expose raw.
function driverClient(lease: Lease): PoolClient { return lease.driver as unknown as PoolClient; }

/** Snapshot only admitted data fields; pg may mutate this fresh outer object. */
function captureQueryArguments(args: unknown[]): { config: DriverConfig; values: unknown[] | undefined; callback: QueryCallback | undefined } {
  if (args.length < 1 || args.length > 3) throw unsupported();
  const input = args[0];
  let config: DriverConfig;
  if (typeof input === "string") config = { text: input };
  else {
    if (!input || typeof input !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw unsupported();
    const descriptors = Object.getOwnPropertyDescriptors(input);
    for (const key of Reflect.ownKeys(descriptors)) {
      if (typeof key !== "string" || !["text", "name", "values", "rowMode", "types"].includes(key) || !("value" in descriptors[key]!)) throw unsupported();
    }
    if (typeof descriptors.text?.value !== "string") throw unsupported();
    config = { text: descriptors.text.value };
    for (const key of ["name", "values", "rowMode", "types"] as const) {
      if (Object.hasOwn(descriptors, key)) Object.defineProperty(config, key, { value: descriptors[key]!.value, writable: true, enumerable: true, configurable: true });
    }
    if ((config.name !== undefined && typeof config.name !== "string") ||
        (config.values !== undefined && !Array.isArray(config.values)) ||
        (config.rowMode !== undefined && config.rowMode !== "array")) throw unsupported();
    if (config.types !== undefined) {
      try { if (!config.types || typeof config.types !== "object" || typeof config.types.getTypeParser !== "function") throw unsupported(); }
      catch { throw unsupported(); }
    }
  }
  let values: unknown[] | undefined;
  let callback: QueryCallback | undefined;
  if (typeof args[1] === "function") {
    if (args.length !== 2) throw unsupported();
    callback = args[1] as QueryCallback;
  } else {
    if (args[1] !== undefined && !Array.isArray(args[1])) throw unsupported();
    values = args[1] as unknown[] | undefined;
    if (args.length === 3) {
      if (typeof args[2] !== "function") throw unsupported();
      callback = args[2] as QueryCallback;
    }
  }
  return { config, values, callback };
}
function queryArguments(args: unknown[]) {
  try { return captureQueryArguments(args); }
  catch { throw unsupported(); }
}

function safeFailure(code: DatabaseValidationFailure): DatabaseValidationError {
  return new DatabaseValidationError(code);
}

/**
 * Explicit strict callers only. Inherits Pool so pg Pool.query and Drizzle's
 * pool detection acquire through the same awaited public connect override.
 * The caller owns descriptor/catalog validation; this class owns lease gating.
 */
/** Internal pg/Drizzle bridge; owners use the exported finite factory. */
export class StrictDriverPool extends Pool {
  private readonly validation: DatabaseConnectionValidation;
  private readonly timeoutMs: number;
  private readonly connectionString: string;
  private readonly retirement = new AbortController();
  private readonly leases = new Set<Lease>();
  private endPromise: Promise<void> | undefined;
  private releaseFailed = false;
  private readonly removeExternalAbort: () => void;
  private publicPool: StrictPool | undefined;

  constructor(connectionString: string, validation: DatabaseConnectionValidation, max = 10) {
    let timeoutMs: number;
    let captured: DatabaseConnectionValidation;
    try {
      timeoutMs = validation?.validationTimeoutMs ?? 5_000;
      const configuration = validation.validateConnectionConfiguration;
      const connected = validation.validateConnectedDatabase;
      const observer = validation.onFailure;
      const signal = validation.signal;
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000 ||
          !Number.isInteger(max) || max < 1 || max > 10 || signal?.aborted ||
          typeof configuration !== "function" || typeof connected !== "function" ||
          (observer !== undefined && typeof observer !== "function")) {
        throw safeFailure("configuration_rejected");
      }
      // Methods may live on a class prototype and depend on its receiver.
      // Retain the validated references, not a spread of enumerable properties.
      captured = {
        validateConnectionConfiguration: configuration.bind(validation),
        validateConnectedDatabase: connected.bind(validation),
        onFailure: observer?.bind(validation),
        signal,
      };
      captured.validateConnectionConfiguration(connectionString);
      if (signal?.aborted) throw safeFailure("configuration_rejected");
    } catch {
      throw safeFailure("configuration_rejected");
    }
    super({ connectionString, max, connectionTimeoutMillis: timeoutMs });
    Object.freeze(this.options);
    Object.defineProperty(this, "options", { writable: false, configurable: false });
    this.validation = Object.freeze(captured);
    this.connectionString = connectionString;
    this.timeoutMs = timeoutMs;
    const signal = this.validation.signal;
    const abort = () => { void this.end().catch(() => this.report("pool_error")); };
    signal?.addEventListener("abort", abort, { once: true });
    this.removeExternalAbort = () => signal?.removeEventListener("abort", abort);
  }

  private report(code: DatabaseValidationFailure): void {
    if (!this.validation.onFailure) return;
    try {
      // A void callback may still be async. Consume its rejection (including
      // thenable failures) without blocking cleanup or recursively reporting it.
      void Promise.resolve(this.validation.onFailure(code)).catch(() => {});
    } catch { /* observers cannot interrupt cleanup */ }
  }

  override emit(event: string | symbol, ...args: unknown[]): boolean {
    // pg emits these before public checkout completes and includes raw clients.
    // Strict callers use onFailure and the validated connect result instead.
    if (["connect", "acquire", "release", "remove"].includes(String(event))) return false;
    if (event === "error") {
      // Retirement is an invariant of error dispatch, not an application
      // listener that ordinary cleanup can remove or run ahead of.
      this.report("pool_error");
      void this.end().catch(() => this.report("pool_error"));
      return super.listenerCount("error") > 0 ? super.emit("error", safeFailure("pool_error")) : true;
    }
    return super.emit(event, ...args);
  }

  assertActive(): void {
    if (this.retirement.signal.aborted) throw safeFailure("pool_retired");
  }

  getPublicPool(): StrictPool {
    if (!this.publicPool) this.publicPool = Object.freeze({
      connect: (...args: unknown[]) => { if (args.length) throw unsupported(); return this.checkout().then(lease => lease.public); },
      assertActive: (...args: unknown[]) => { if (args.length) throw unsupported(); this.assertActive(); },
      end: (...args: unknown[]) => { if (args.length) throw unsupported(); return this.end(); },
    });
    return this.publicPool;
  }

  override connect(): Promise<PoolClient>;
  override connect(callback: CheckoutCallback): void;
  override connect(callback?: CheckoutCallback): Promise<PoolClient> | void {
    if (arguments.length > 1 || (callback !== undefined && typeof callback !== "function")) throw unsupported();
    const pending = this.checkout();
    if (!callback) return pending.then(driverClient);
    // Match pg's callback contract. User callback exceptions must not turn a
    // successful checkout into a second invocation of the error callback.
    void pending.then(
      lease => callback(undefined, driverClient(lease), lease.driver.release),
      error => callback(error, undefined, () => {}),
    );
  }

  private checkout(): Promise<Lease> {
    if (this.retirement.signal.aborted) return Promise.reject(safeFailure("pool_retired"));
    return new Promise((resolve, reject) => {
      const validationAbort = new AbortController();
      let settled = false;
      let lease: Lease | undefined;
      const finish = (code?: DatabaseValidationFailure) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.retirement.signal.removeEventListener("abort", retire);
        if (code) {
          validationAbort.abort();
          lease?.destroy();
          this.report(code);
          reject(safeFailure(code));
        } else {
          resolve(lease!);
        }
      };
      const retire = () => finish("pool_retired");
      const timer = setTimeout(() => finish("validation_timeout"), this.timeoutMs);
      this.retirement.signal.addEventListener("abort", retire, { once: true });
      try {
        // Revalidate immutable descriptor lifetime before every acquisition.
        this.validation.validateConnectionConfiguration(this.connectionString);
      } catch {
        finish("configuration_rejected");
        return;
      }
      if (settled || this.retirement.signal.aborted) return;
      try {
        super.connect((error, client, release) => {
          if (error || !client) { finish("connection_rejected"); return; }
          if (settled || this.retirement.signal.aborted) { this.releaseRaw(release, true); return; }
          lease = this.registerLease(client, release);
          Promise.resolve().then(() => {
            if (!settled) return this.validation.validateConnectedDatabase(client, validationAbort.signal);
          }).then(
            () => finish(this.retirement.signal.aborted ? "pool_retired" : undefined),
            () => finish("validation_rejected"),
          );
        });
      } catch {
        finish("connection_rejected");
      }
    });
  }

  private registerLease(physical: PoolClient, rawRelease: Release): Lease {
    const rawQuery = physical.query;
    let released = false;
    let errorHandler: ErrorHandler | undefined;
    const release: Release = error => {
      if (released) return;
      released = true;
      errorHandler = undefined;
      this.leases.delete(lease);
      physical.removeListener("error", onClientError);
      this.releaseRaw(rawRelease, error);
    };
    const query = ((...args: unknown[]) => {
      if (released) throw safeFailure("pool_retired");
      const { config, values, callback } = queryArguments(args);
      const begins = /^\s*begin(?:\s|;|$)/i.test(config.text);
      // Install callback protection before dispatch: pg can fail binding
      // synchronously inside Client.query, before it returns.
      const guarded = callback && function(this: unknown, error: Error | null | undefined, result?: QueryResult) {
        if (error && begins) release(true);
        return Reflect.apply(callback, this, [error, result]);
      };
      try {
        const result = Reflect.apply(rawQuery, physical, guarded ? [config, values, guarded] : [config, values]);
        if (!guarded && begins) return result.catch((error: unknown) => { release(true); throw error; });
        return result;
      } catch (error) {
        if (begins) release(true);
        throw error;
      }
    }) as DriverQuery;
    const driver: DriverLease = Object.freeze({
      query,
      release,
      once: (...args: unknown[]) => {
        if (released) throw safeFailure("pool_retired");
        if (args.length !== 2 || args[0] !== "error" || typeof args[1] !== "function" || errorHandler) throw unsupported();
        errorHandler = args[1] as ErrorHandler;
        return driver;
      },
      removeListener: (...args: unknown[]) => {
        if (args.length !== 2 || args[0] !== "error" || typeof args[1] !== "function") throw unsupported();
        if (!released && errorHandler === args[1]) errorHandler = undefined;
        return driver;
      },
    });
    const publicLease: StrictLease = Object.freeze({
      query: ((...args: unknown[]) => {
        if (released) throw safeFailure("pool_retired");
        if (args.length < 1 || args.length > 2 || typeof args[0] !== "string" || (args[1] !== undefined && !Array.isArray(args[1]))) throw unsupported();
        return query(args[0], args[1] as unknown[] | undefined);
      }) as StrictLease["query"],
      release: (...args: unknown[]) => {
        if (args.length > 1 || (args[0] !== undefined && typeof args[0] !== "boolean" && !(args[0] instanceof Error))) throw unsupported();
        release(args[0] as Error | boolean | undefined);
      },
    });
    const lease: Lease = { physical, driver, public: publicLease, destroy: () => release(true) };
    const onClientError = (error: Error) => {
      // Snapshot the one pg-pool error callback before retirement clears it.
      // Physical destruction and admission refusal precede its delivery.
      const pending = errorHandler;
      errorHandler = undefined;
      this.report("pool_error");
      void this.end().catch(() => this.report("pool_error"));
      if (pending) Reflect.apply(pending, driver, [error]);
    };
    physical.on("error", onClientError);
    this.leases.add(lease);
    return lease;
  }

  private releaseRaw(release: Release, error?: Error | boolean): void {
    try { release(error); }
    catch { this.releaseFailed = true; this.report("pool_error"); }
  }

  override end(): Promise<void>;
  override end(callback: () => void): void;
  override end(callback?: () => void): Promise<void> | void {
    if (!this.endPromise) {
      // Install the promise before abort observers can re-enter end().
      this.endPromise = Promise.resolve().then(() => super.end()).then(() => {
        if (this.releaseFailed) throw safeFailure("pool_error");
      }).catch(() => { throw safeFailure("pool_error"); });
      this.retirement.abort();
      this.removeExternalAbort();
      for (const lease of [...this.leases]) lease.destroy();
    }
    if (callback) {
      void this.endPromise.then(callback, error => (callback as (error?: Error) => void)(error));
      return;
    }
    return this.endPromise;
  }
}

/** Internal composition owns partial construction until cleanup has completed. */
export async function createStrictDatabase<TSchema extends Record<string, unknown>>(
  connectionString: string,
  validation: DatabaseConnectionValidation,
  schema: TSchema,
): Promise<{ pool: StrictPool; db: NodePgDatabase<TSchema> }> {
  const driver = new StrictDriverPool(connectionString, validation);
  const pool = driver.getPublicPool();
  try {
    const db = drizzle(driver, { schema });
    // Drizzle's session keeps the genuine Pool. Its public convenience property
    // must never expose that driver through a strict database result.
    Object.defineProperty(db, "$client", { value: pool, writable: false, configurable: false });
    return { pool, db };
  } catch {
    // Awaiting here is required even before migrations have begun. A failed
    // cleanup remains pool_error; no partially constructed handle is returned.
    await pool.end();
    throw safeFailure("initialization_failed");
  }
}
