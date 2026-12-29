/**
 * Operator script — runs the one-shot secret-rotation sweep against the
 * Postgres configured via POSTGRES_* (backend/.env) using the current
 * FILESTOR_DATA_KEY (and the comma-separated FILESTOR_DATA_KEY_PREVIOUS for
 * any old keys). See `src/db/rotate-secrets.ts` for the procedure.
 *
 * Usage (from backend/, which loads backend/.env):
 *   FILESTOR_DATA_KEY=<new-key> \
 *   FILESTOR_DATA_KEY_PREVIOUS=<old-key> \
 *   bun run rotate-secrets
 */
import { closeDatabase, initDatabase } from "../src/db/database";
import { databaseUrlFromEnv } from "../src/db/connection-config";
import { rotateAllSecrets } from "../src/db/rotate-secrets";

if (!process.env.FILESTOR_DATA_KEY) {
  console.error("FILESTOR_DATA_KEY must be set (the destination key for rotation)");
  process.exit(1);
}

let connectionString: string;
try {
  connectionString = databaseUrlFromEnv();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

await initDatabase(connectionString);
try {
  const result = await rotateAllSecrets();
  if (result.failures > 0) {
    console.error(
      "Some rows could not be decrypted under any configured key. " +
      "Set FILESTOR_DATA_KEY_PREVIOUS to the comma-separated list of any historical keys you still need.",
    );
    process.exit(2);
  }
} finally {
  await closeDatabase();
}
