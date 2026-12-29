/**
 * Operator script — the guarded custom-hostname delete
 * (docs/design/publishing-custom-hostname-reconciliation.md section 6.3).
 * The periodic sweep only reports; this script and the inline domain-change
 * cleanup are the only deletion paths, and both go through the guarded
 * delete.
 *
 * Usage (from backend/, which loads backend/.env):
 *   cd backend && bun scripts/custom-hostname-delete.ts --ids <id,id,…>
 *   cd backend && bun scripts/custom-hostname-delete.ts --confirm --receipt '<receipt JSON>' --ids <id,id,…>
 *
 * The dry run (default) never deletes and ends with a receipt of the IDs
 * whose result was `wouldDelete`. A confirmed run must pass exactly that
 * receipt and its `ids`. Exit codes: 0 complete, 1 failed/ambiguous, 2 no
 * provider, 3 operator lock held, 4 receipt refused, 5 invalid arguments,
 * 6 target unavailable, 7 incomplete (re-run a dry run with the skipped IDs),
 * 8 operator lock unavailable (connect or lock query failed or timed out).
 */
import { closeDatabase, createDedicatedClient, getDb, getReleaseDb, initDatabase } from "../src/db/database";
import { databaseUrlFromEnv } from "../src/db/connection-config";
import {
  CUSTOM_HOSTNAME_OPERATOR_LOCK,
  DrizzleCustomHostnameReleaseUnitOfWork,
  DrizzleCustomHostnameSweepRepository,
  PgSessionAdvisoryLock,
} from "../src/db/repositories/custom-hostname.repository";
import { createCloudflareCustomHostnameServiceFromEnv } from "../src/services/cloudflare-custom-hostname.service";
import { CustomHostnameReleaseService } from "../src/services/custom-hostname-release.service";
import { CustomHostnameOperatorDelete, OPERATOR_EXIT, parseOperatorArgs } from "../src/services/custom-hostname-operator.service";
import { CUSTOM_DOMAIN_DEADLINES } from "../src/utils/custom-hostname-lifecycle";

const emit = (line: Record<string, unknown>) => { process.stdout.write(`${JSON.stringify(line)}\n`); };
const argv = process.argv.slice(2);

async function main(): Promise<number> {
  // Arguments and provider are checked before any connection is opened.
  if (!parseOperatorArgs(argv)) {
    return new CustomHostnameOperatorDelete({
      provider: null, release: null, store: { publishedCycleId: async () => null },
      operatorLock: { tryAcquire: async () => null }, emit,
    }).run(argv);
  }
  const provider = createCloudflareCustomHostnameServiceFromEnv();
  if (!provider) {
    emit({ error: "no custom-hostname provider is configured (CLOUDFLARE_SAAS_*)" });
    return OPERATOR_EXIT.noProvider;
  }

  // A main pool of 2 and a release pool of 1 (decision R26).
  await initDatabase(databaseUrlFromEnv(), undefined, { max: 2, releaseMax: 1 });
  const releaseDb = getReleaseDb();
  const release = new CustomHostnameReleaseService(provider, releaseDb ? new DrizzleCustomHostnameReleaseUnitOfWork(releaseDb) : null);
  const operator = new CustomHostnameOperatorDelete({
    provider,
    release,
    store: new DrizzleCustomHostnameSweepRepository(getDb(), CUSTOM_DOMAIN_DEADLINES.sweepStatementMs),
    operatorLock: new PgSessionAdvisoryLock(createDedicatedClient, CUSTOM_HOSTNAME_OPERATOR_LOCK),
    emit,
  });
  // SIGINT/SIGTERM close provider deletions: no new ID starts, the in-flight
  // guarded delete finishes its provider call, and the database closes only
  // after the run returns, so the hostname lock outlives that call.
  const onSignal = () => operator.requestShutdown();
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    return await operator.run(argv);
  } finally {
    await closeDatabase();
  }
}

let code: number;
try {
  code = await main();
} catch (err) {
  emit({ error: err instanceof Error ? err.message : String(err) });
  code = OPERATOR_EXIT.failedOrAmbiguous;
}
process.exit(code);
