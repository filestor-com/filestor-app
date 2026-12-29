// Custom-hostname reconciliation persistence (docs/design/
// publishing-custom-hostname-reconciliation.md sections 5 and 6): the guarded
// delete's locked claims re-read on the dedicated release pool, the report
// sweep's state rows and classification ledger, and the session-level
// singleton locks on a dedicated client. Mechanical only; the services decide.
import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Client } from "pg";
import { appSettings, customHostnameSweepObject } from "../app-schema";
import type * as schema from "../schema";
import type { DbExecutor } from "../executor";
import { runWithinDeadline, type ArmStatement } from "../deadline-transaction";
import { lockCustomHostname } from "./publish-profile.repository";
import { CustomHostnameSingletonTimeoutError, createDeadline, type TransactionDeadline } from "../../utils/custom-hostname-lifecycle";
import type {
  CustomHostnameClaimReader,
  CustomHostnameReleaseUnitOfWork,
  CustomHostnameSingletonPort,
  CustomHostnameSweepStorePort,
  SweepClassification,
  SweepCycle,
  SweepDanglingCandidate,
  SweepLedgerRow,
  SweepReference,
} from "../../services/custom-hostname-ports";

type Db = NodePgDatabase<typeof schema>;

/** One claims statement: a stored ID (verified or not) or a verified
 *  hostname. Backed by publish_profile_cf_hostname_id_idx and
 *  publish_profile_custom_domain_uniq. */
async function isClaimed(tx: DbExecutor, hostname: string, hostnameId: string): Promise<boolean> {
  const result = await tx.execute(sql`
    select 1 from publish_profile where custom_domain_cloudflare_hostname_id = ${hostnameId}
    union all
    select 1 from publish_profile where custom_domain = ${hostname} and custom_domain_verified_at is not null
    limit 1`);
  return result.rows.length > 0;
}

/** The guarded delete's transaction on the release pool: checkout, then the
 *  hostname lock first, then the claims re-read; `fn`'s provider calls run
 *  while the lock is held. */
export class DrizzleCustomHostnameReleaseUnitOfWork implements CustomHostnameReleaseUnitOfWork {
  constructor(private readonly releaseDb: Db) {}

  runLocked<T>(hostname: string, deadline: TransactionDeadline, fn: (claims: CustomHostnameClaimReader) => Promise<T>): Promise<T> {
    return runWithinDeadline(this.releaseDb, deadline, async (tx, arm) => {
      await arm();
      await lockCustomHostname(tx, hostname);
      return fn({
        isClaimed: async (h, id) => {
          await arm();
          return isClaimed(tx, h, id);
        },
      });
    });
  }
}

// --- Sweep state (app_settings rows, decision R16) -------------------------

const TARGET = "custom_hostname_sweep.target";
const CYCLE_SEQ = "custom_hostname_sweep.cycleSeq";
const RETIRING = "custom_hostname_sweep.retiring";
const cycleName = (fingerprint: string) => `custom_hostname_sweep.${fingerprint}.cycle`;

type Retirement = { target: string; cycleIdBelow: number };

function freshCycle(cycleId: number, now: Date, lastWrapped: SweepCycle["lastWrapped"] = null): SweepCycle {
  return { cycleId, startedAt: now.toISOString(), nextPage: 1, gaps: 0, metadataSource: "list", wrap: null, lastWrapped };
}

/** The sweep's store. Every method is one short transaction on the main
 *  pool with the sweep statement deadline (10 s). */
export class DrizzleCustomHostnameSweepRepository implements CustomHostnameSweepStorePort {
  constructor(private readonly db: Db, private readonly statementDeadlineMs: number) {}

  private tx<T>(fn: (tx: DbExecutor, arm: ArmStatement) => Promise<T>): Promise<T> {
    return runWithinDeadline(this.db, createDeadline(this.statementDeadlineMs), fn);
  }

  private async read(tx: DbExecutor, arm: ArmStatement, name: string, lock = false): Promise<string | null> {
    await arm();
    const query = tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.name, name));
    const [row] = lock ? await query.for("update") : await query;
    return row?.value ?? null;
  }

  private async write(tx: DbExecutor, arm: ArmStatement, name: string, value: string): Promise<void> {
    await arm();
    const now = new Date();
    await tx.insert(appSettings).values({ name, value, updatedAt: now, updatedByUserId: null })
      .onConflictDoUpdate({ target: appSettings.name, set: { value, updatedAt: now } });
  }

  /** Locks (creating when absent) and returns the next global cycle ID. */
  private async nextCycleId(tx: DbExecutor, arm: ArmStatement): Promise<number> {
    await arm();
    await tx.insert(appSettings).values({ name: CYCLE_SEQ, value: "0", updatedAt: new Date(), updatedByUserId: null }).onConflictDoNothing();
    const current = Number(await this.read(tx, arm, CYCLE_SEQ, true) ?? "0");
    const next = (Number.isSafeInteger(current) && current >= 0 ? current : 0) + 1;
    await this.write(tx, arm, CYCLE_SEQ, String(next));
    return next;
  }

  private async appendRetirement(tx: DbExecutor, arm: ArmStatement, entry: Retirement): Promise<void> {
    await arm();
    await tx.insert(appSettings).values({ name: RETIRING, value: "[]", updatedAt: new Date(), updatedByUserId: null }).onConflictDoNothing();
    const queue = parseRetiring(await this.read(tx, arm, RETIRING, true));
    queue.push(entry);
    await this.write(tx, arm, RETIRING, JSON.stringify(queue));
  }

  async resolveTarget(fingerprint: string, now: Date): Promise<{ changed: boolean; previous: string | null }> {
    return this.tx(async (tx, arm) => {
      await arm();
      await tx.insert(appSettings).values({ name: TARGET, value: "", updatedAt: now, updatedByUserId: null }).onConflictDoNothing();
      const previous = (await this.read(tx, arm, TARGET, true)) || null;
      if (previous === fingerprint) return { changed: false, previous };
      const cycleId = await this.nextCycleId(tx, arm);
      if (previous) {
        // The old target's ledger drains later, in bounded batches (step 4a).
        await this.appendRetirement(tx, arm, { target: previous, cycleIdBelow: cycleId });
        await arm();
        await tx.delete(appSettings).where(eq(appSettings.name, cycleName(previous)));
      }
      await this.write(tx, arm, TARGET, fingerprint);
      await this.write(tx, arm, cycleName(fingerprint), JSON.stringify(freshCycle(cycleId, now)));
      return { changed: true, previous };
    });
  }

  async loadCycle(fingerprint: string, now: Date): Promise<SweepCycle> {
    return this.tx(async (tx, arm) => {
      const raw = await this.read(tx, arm, cycleName(fingerprint), true);
      const parsed = raw ? parseCycle(raw) : null;
      if (parsed) return parsed;
      const cycle = freshCycle(await this.nextCycleId(tx, arm), now);
      await this.write(tx, arm, cycleName(fingerprint), JSON.stringify(cycle));
      return cycle;
    });
  }

  async saveCycle(fingerprint: string, cycle: SweepCycle): Promise<void> {
    await this.tx((tx, arm) => this.write(tx, arm, cycleName(fingerprint), JSON.stringify(cycle)));
  }

  async retireBatch(batchSize: number): Promise<"deleted" | "entryDone" | "idle"> {
    return this.tx(async (tx, arm) => {
      const queue = parseRetiring(await this.read(tx, arm, RETIRING, true));
      const head = queue[0];
      if (!head) return "idle";
      await arm();
      const deleted = await tx.execute(sql`
        delete from custom_hostname_sweep_object
         where (target, cycle_id, object_id) in (
           select target, cycle_id, object_id from custom_hostname_sweep_object
            where target = ${head.target} and cycle_id < ${head.cycleIdBelow}
            limit ${batchSize})`);
      if ((deleted.rowCount ?? 0) > 0) return "deleted";
      queue.shift();
      await this.write(tx, arm, RETIRING, JSON.stringify(queue));
      return "entryDone";
    });
  }

  async classifiedObjectIds(fingerprint: string, cycleId: number, objectIds: string[]): Promise<Set<string>> {
    if (objectIds.length === 0) return new Set();
    return this.tx(async (tx, arm) => {
      await arm();
      const rows = await tx.execute<{ object_id: string }>(sql`
        select object_id from custom_hostname_sweep_object
         where target = ${fingerprint} and cycle_id = ${cycleId} and object_id = any(${sql.param(objectIds)}::text[])`);
      return new Set(rows.rows.map((row) => row.object_id));
    });
  }

  async claimsFor(objectIds: string[], hostnames: string[]): Promise<{ claimedIds: Set<string>; verifiedHostnames: Set<string> }> {
    if (objectIds.length === 0 && hostnames.length === 0) return { claimedIds: new Set(), verifiedHostnames: new Set() };
    return this.tx(async (tx, arm) => {
      await arm();
      const rows = await tx.execute<{ kind: "id" | "host"; key: string }>(sql`
        select 'id' as kind, custom_domain_cloudflare_hostname_id as key from publish_profile
         where custom_domain_cloudflare_hostname_id = any(${sql.param(objectIds)}::text[])
        union all
        select 'host' as kind, custom_domain as key from publish_profile
         where custom_domain = any(${sql.param(hostnames)}::text[]) and custom_domain_verified_at is not null`);
      const claimedIds = new Set<string>();
      const verifiedHostnames = new Set<string>();
      for (const row of rows.rows) (row.kind === "id" ? claimedIds : verifiedHostnames).add(row.key);
      return { claimedIds, verifiedHostnames };
    });
  }

  async recordPage(fingerprint: string, cycleId: number, rows: SweepLedgerRow[], cycle: SweepCycle | null): Promise<void> {
    await this.tx(async (tx, arm) => {
      if (rows.length > 0) {
        await arm();
        await tx.insert(customHostnameSweepObject).values(rows.map((row) => ({
          target: fingerprint,
          cycleId,
          objectId: row.objectId,
          hostname: row.hostname,
          classification: row.classification,
          providerCreatedAt: row.providerCreatedAt,
          metadataUserId: row.metadataUserId,
          classifiedAt: row.classifiedAt,
        }))).onConflictDoNothing();
      }
      if (cycle) await this.write(tx, arm, cycleName(fingerprint), JSON.stringify(cycle));
    });
  }

  async countBatch(
    fingerprint: string,
    cycleId: number,
    after: { classification: SweepClassification; objectId: string } | null,
    limit: number,
  ): Promise<Array<{ classification: SweepClassification; objectId: string }>> {
    return this.tx(async (tx, arm) => {
      await arm();
      const rows = await tx.execute<{ classification: SweepClassification; object_id: string }>(sql`
        select classification, object_id from custom_hostname_sweep_object
         where target = ${fingerprint} and cycle_id = ${cycleId}
           ${after ? sql`and (classification, object_id) > (${after.classification}, ${after.objectId})` : sql``}
         order by classification, object_id
         limit ${limit}`);
      return rows.rows.map((row) => ({ classification: row.classification, objectId: row.object_id }));
    });
  }

  async danglingBatch(
    fingerprint: string,
    cycleId: number,
    after: { hostnameId: string; userId: string } | null,
    limit: number,
  ): Promise<SweepDanglingCandidate[]> {
    return this.tx(async (tx, arm) => {
      await arm();
      const rows = await tx.execute<{ user_id: string; custom_domain: string | null; hostname_id: string; classification: SweepClassification | null }>(sql`
        select p.user_id, p.custom_domain, p.custom_domain_cloudflare_hostname_id as hostname_id, l.classification
          from publish_profile p
          left join custom_hostname_sweep_object l
            on l.target = ${fingerprint} and l.cycle_id = ${cycleId} and l.object_id = p.custom_domain_cloudflare_hostname_id
         where p.custom_domain_cloudflare_hostname_id is not null
           ${after ? sql`and (p.custom_domain_cloudflare_hostname_id, p.user_id) > (${after.hostnameId}, ${after.userId})` : sql``}
         order by p.custom_domain_cloudflare_hostname_id, p.user_id
         limit ${limit}`);
      return rows.rows.map((row) => ({
        userId: row.user_id,
        customDomain: row.custom_domain,
        hostnameId: row.hostname_id,
        classification: row.classification,
      }));
    });
  }

  async emitBatch(
    fingerprint: string,
    cycleId: number,
    classification: SweepClassification,
    afterObjectId: string,
    limit: number,
  ): Promise<SweepLedgerRow[]> {
    return this.tx(async (tx, arm) => {
      await arm();
      const rows = await tx.select().from(customHostnameSweepObject)
        .where(and(
          eq(customHostnameSweepObject.target, fingerprint),
          eq(customHostnameSweepObject.cycleId, cycleId),
          eq(customHostnameSweepObject.classification, classification),
          sql`${customHostnameSweepObject.objectId} > ${afterObjectId}`,
        ))
        .orderBy(customHostnameSweepObject.objectId)
        .limit(limit);
      return rows.map((row) => ({
        objectId: row.objectId,
        hostname: row.hostname,
        classification: row.classification,
        providerCreatedAt: row.providerCreatedAt,
        metadataUserId: row.metadataUserId,
        classifiedAt: row.classifiedAt,
      }));
    });
  }

  async referencesFor(objectIds: string[], hostnames: string[], perObjectLimit: number): Promise<SweepReference[]> {
    if (objectIds.length === 0 && hostnames.length === 0) return [];
    return this.tx(async (tx, arm) => {
      await arm();
      const rows = await tx.execute<{ match_key: string; user_id: string; custom_domain: string | null; verified: boolean; via: SweepReference["via"] }>(sql`
        select i.id as match_key, p.user_id, p.custom_domain, p.verified, 'storedId' as via
          from unnest(${sql.param(objectIds)}::text[]) as i(id)
          cross join lateral (
            select user_id, custom_domain, custom_domain_verified_at is not null as verified from publish_profile
             where custom_domain_cloudflare_hostname_id = i.id
             order by user_id
             limit ${perObjectLimit}) p
        union all
        select h.host as match_key, p.user_id, p.custom_domain, true as verified, 'verifiedHostname' as via
          from unnest(${sql.param(hostnames)}::text[]) as h(host)
          cross join lateral (
            select user_id, custom_domain from publish_profile
             where custom_domain = h.host and custom_domain_verified_at is not null
             limit ${perObjectLimit}) p`);
      return rows.rows.map((row) => ({
        objectId: row.match_key,
        userId: row.user_id,
        domain: row.custom_domain,
        verified: row.verified,
        via: row.via,
      }));
    });
  }

  async publish(fingerprint: string, cycle: SweepCycle, now: Date): Promise<SweepCycle> {
    return this.tx(async (tx, arm) => {
      const wrap = cycle.wrap;
      const lastWrapped = {
        cycleId: cycle.cycleId,
        wrappedAt: now.toISOString(),
        gaps: cycle.gaps,
        counts: wrap?.counts ?? {},
        danglingCount: wrap?.danglingCount ?? 0,
      };
      // Every older cycle of this target retires; N itself stays published.
      await this.appendRetirement(tx, arm, { target: fingerprint, cycleIdBelow: cycle.cycleId });
      const next = freshCycle(await this.nextCycleId(tx, arm), now, lastWrapped);
      await this.write(tx, arm, cycleName(fingerprint), JSON.stringify(next));
      return next;
    });
  }

  async publishedCycleId(fingerprint: string): Promise<number | null> {
    return this.tx(async (tx, arm) => {
      const raw = await this.read(tx, arm, cycleName(fingerprint));
      return (raw ? parseCycle(raw)?.lastWrapped?.cycleId : null) ?? null;
    });
  }
}

function parseRetiring(raw: string | null): Retirement[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is Retirement =>
      !!entry && typeof entry.target === "string" && Number.isSafeInteger(entry.cycleIdBelow));
  } catch {
    return [];
  }
}

function parseCycle(raw: string): SweepCycle | null {
  try {
    const value = JSON.parse(raw) as SweepCycle;
    return value && Number.isSafeInteger(value.cycleId) && Number.isSafeInteger(value.nextPage) ? value : null;
  } catch {
    return null;
  }
}

// --- Singleton session locks (sweep step 2; script step 2) -----------------

/** Separate keys for the sweeper and the operator script. */
export const CUSTOM_HOSTNAME_SWEEP_LOCK = "filestor.custom-hostname-sweep.singleton.v1";
export const CUSTOM_HOSTNAME_OPERATOR_LOCK = "filestor.custom-hostname-operator.singleton.v1";

/** Closes a dedicated client at once, a stalled socket included. Ending the
 *  session releases any session-level advisory lock it held. */
function closeClient(client: Client): void {
  try { (client as unknown as { connection?: { stream?: { destroy(): void } } }).connection?.stream?.destroy(); } catch { /* already closed */ }
  void client.end().catch(() => {});
}

/** Rejects with CustomHostnameSingletonTimeoutError after `ms`. */
function bounded<T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => { onTimeout(); reject(new CustomHostnameSingletonTimeoutError()); }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** `pg_try_advisory_lock` on its own client, outside both pools. Connecting,
 *  the lock query and the unlock are each bounded by `timeoutMs`; on expiry
 *  the client is closed (which also ends any lock it held) and the call
 *  rejects with CustomHostnameSingletonTimeoutError, so a caller always
 *  settles. */
export class PgSessionAdvisoryLock implements CustomHostnameSingletonPort {
  constructor(
    private readonly clientFactory: () => Client | null,
    private readonly key: string,
    private readonly timeoutMs = 10_000,
  ) {}

  async tryAcquire(): Promise<{ release(): Promise<void> } | null> {
    const client = this.clientFactory();
    if (!client) throw new Error("No dedicated database connection is available for the custom-hostname singleton");
    client.on("error", () => { /* The session lock ends with the connection. */ });
    let acquired: boolean;
    try {
      acquired = await bounded((async () => {
        await client.connect();
        const result = await client.query<{ acquired: boolean }>(
          "select pg_try_advisory_lock(hashtextextended($1, 0)) as acquired",
          [this.key],
        );
        return result.rows[0]?.acquired === true;
      })(), this.timeoutMs, () => closeClient(client));
    } catch (err) {
      closeClient(client);
      throw err;
    }
    if (!acquired) {
      closeClient(client);
      return null;
    }
    let released = false;
    return {
      release: async () => {
        if (released) return;
        released = true;
        try {
          await bounded(client.query("select pg_advisory_unlock(hashtextextended($1, 0))", [this.key]), this.timeoutMs, () => closeClient(client));
        } catch { /* Closing the session below ends the lock anyway. */ }
        closeClient(client);
      },
    };
  }
}
