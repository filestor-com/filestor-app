import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { Client, Pool } from "pg";
import { resolve } from "path";
import * as schema from "./schema";
import { DatabaseValidationError, type DatabaseConnectionValidation, type StrictPool } from "./validated-pool";
import { createStrictDatabase } from "./strict-database";

let db: NodePgDatabase<typeof schema> | null = null;
let pool: Pool | StrictPool | null = null;
// Custom-hostname guarded deletes hold a connection across provider I/O, so
// they run on their own small pool and can never queue a domain save, verify
// or refresh on the main pool (docs/design/
// publishing-custom-hostname-reconciliation.md decision R26). Ordinary
// initialization only: a strict (attested) initialization admits no raw
// connection, so it has no release pool and no dedicated client.
let releasePool: Pool | null = null;
let releaseDb: NodePgDatabase<typeof schema> | null = null;
let dedicatedConnectionString: string | null = null;

/** Pool sizes for ordinary initialization. The server uses the defaults
 *  (10 + 2); the custom-hostname operator script uses 2 + 1. */
export type DatabasePoolSizes = { max?: number; releaseMax?: number };

async function ensureDatabaseExists(connectionString: string): Promise<void> {
  const target = new URL(connectionString);
  const databaseName = decodeURIComponent(target.pathname.replace(/^\//, ""));
  if (!databaseName) return;

  const adminUrl = new URL(connectionString);
  adminUrl.pathname = "/postgres";

  const adminPool = new Pool({ connectionString: adminUrl.toString(), max: 1 });
  try {
    const existing = await adminPool.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [databaseName],
    );
    if (existing.rowCount === 0) {
      const safe = `"${databaseName.replace(/"/g, '""')}"`;
      await adminPool.query(`CREATE DATABASE ${safe}`);
    }
  } finally {
    await adminPool.end();
  }
}

export type StrictDatabaseInitialization = DatabaseConnectionValidation & { creation: "forbid" };

export async function initDatabase(connectionString: string, options?: StrictDatabaseInitialization, sizes: DatabasePoolSizes = {}) {
  if (pool) {
    await closeDatabase();
  }

  if (options !== undefined) {
    if (options?.creation !== "forbid") throw new DatabaseValidationError("configuration_rejected");
    // The sole test lifecycle owner already created and receipted this target.
    // Keep it unpublished until attestation, migrations and drift checks pass.
    const { pool: strictPool, db: strictDb } = await createStrictDatabase(connectionString, options, schema);
    try {
      const migrationsFolder = resolve(import.meta.dir, "../../drizzle");
      await migrate(strictDb, { migrationsFolder });
      await assertMigrationsApplied(strictDb, migrationsFolder);
      strictPool.assertActive();
      pool = strictPool;
      db = strictDb;
      return strictDb;
    } catch {
      pool = null;
      db = null;
      await strictPool.end();
      throw new DatabaseValidationError("initialization_failed");
    }
  }

  function isMissingDatabaseError(err: unknown): boolean {
    let current: unknown = err;
    for (let i = 0; i < 5 && current; i++) {
      const message = current instanceof Error ? current.message : String(current);
      if (/does not exist/i.test(message) || /3D000/.test(message)) {
        return true;
      }
      current = (current as { cause?: unknown }).cause;
    }
    return false;
  }

  const migrationsFolder = resolve(import.meta.dir, "../../drizzle");
  const max = sizes.max ?? 10;
  const publishRelease = () => {
    releasePool = new Pool({ connectionString, max: sizes.releaseMax ?? 2 });
    releaseDb = drizzle(releasePool, { schema });
    dedicatedConnectionString = connectionString;
  };
  try {
    pool = new Pool({ connectionString, max });
    db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder });
    await assertMigrationsApplied(db, migrationsFolder);
    publishRelease();
    return db;
  } catch (err) {
    if (isMissingDatabaseError(err)) {
      // Common in test/CI bootstrap (Playwright launches the backend in parallel
      // with globalSetup, so the target DB may not yet be created when the
      // backend first connects). Create it, then retry the migration once.
      if (pool) await pool.end();
      pool = null;
      db = null;
      await ensureDatabaseExists(connectionString);
      pool = new Pool({ connectionString, max });
      db = drizzle(pool, { schema });
      await migrate(db, { migrationsFolder });
      await assertMigrationsApplied(db, migrationsFolder);
      publishRelease();
      return db;
    }
    throw err;
  }
}

/**
 * After `migrate()` runs, verify the journal's last entry matches the
 * latest row in `drizzle.__drizzle_migrations`. They should always match
 * because migrate() just ran — but if it didn't (e.g. the running process
 * hot-reloaded new code without restarting, so this init code never
 * executed and someone called us elsewhere), the comparison surfaces the
 * gap as a hard failure with a clear remediation instead of a runtime
 * "internal_server_error" the next time anything queries the user table.
 */
async function assertMigrationsApplied(
  db: NodePgDatabase<typeof schema>,
  migrationsFolder: string,
): Promise<void> {
  let expectedLatestWhen: number | null = null;
  try {
    const raw = readFileSync(`${migrationsFolder}/meta/_journal.json`, "utf-8");
    const journal = JSON.parse(raw) as { entries?: Array<{ when?: number }> };
    expectedLatestWhen = journal.entries?.reduce(
      (max, e) => (typeof e.when === "number" && e.when > max ? e.when : max),
      0,
    ) ?? 0;
  } catch {
    // Journal unreadable — let migrate() have surfaced the real error.
    return;
  }
  if (!expectedLatestWhen) return;

  const rows = await db.execute<{ created_at: string | number | null }>(
    sql`SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1`,
  );
  const actualLatestRaw = rows.rows?.[0]?.created_at;
  const actualLatest =
    typeof actualLatestRaw === "string" ? Number(actualLatestRaw) :
    typeof actualLatestRaw === "number" ? actualLatestRaw : 0;

  if (actualLatest < expectedLatestWhen) {
    throw new Error(
      `Migration drift: journal expects when=${expectedLatestWhen} but __drizzle_migrations is at ${actualLatest}. ` +
      "This usually means the backend hot-reloaded new schema-using code without a full restart. " +
      "Stop the process and run `bun run dev` (or your prod restart) to apply the pending migrations.",
    );
  }
}

export function getDb() {
  if (!db) throw new Error("Database not initialized. Call initDatabase first.");
  return db;
}

/** The dedicated release pool's database handle (guarded deletes only), or
 *  null under strict initialization. */
export function getReleaseDb(): NodePgDatabase<typeof schema> | null {
  return releaseDb;
}

/** A new, unconnected client outside both pools, for a session-level
 *  advisory lock (the sweep and operator singletons). Null under strict
 *  initialization. The caller connects and ends it. */
export function createDedicatedClient(): Client | null {
  return dedicatedConnectionString ? new Client({ connectionString: dedicatedConnectionString }) : null;
}

export async function closeDatabase() {
  const currentRelease = releasePool;
  releasePool = null;
  releaseDb = null;
  dedicatedConnectionString = null;
  if (pool) {
    const currentPool = pool;
    pool = null;
    db = null;
    await currentPool.end();
  }
  if (currentRelease) await currentRelease.end();
}
