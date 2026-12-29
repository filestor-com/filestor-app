import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import type { DbExecutor } from "../executor";
import type {
  ApiTokenBudgetBucket, ApiTokenBudgetChargeResult, ApiTokenBudgetRepositoryPort, ApiTokenBudgetTransactionPort,
} from "../../services/api-token-rate-budget.service";
class Exhausted extends Error { constructor(readonly retryAfter: number) { super("Budget exhausted"); } }
type Transaction = Parameters<Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]>[0];

function validate(buckets: readonly ApiTokenBudgetBucket[], windowSeconds: number) {
  if (windowSeconds !== 300 || buckets.length < 2 || buckets.length > 3 || buckets.some((b, i) =>
    !/^[0-9a-f]{64}$/.test(b.key) || !Number.isInteger(b.maximum) || b.maximum < 1 || b.maximum > 100
    || (i > 0 && b.key <= buckets[i - 1]!.key))) throw new Error("Invalid budget charge");
}

/** The single all-or-none charge statement sequence. It always runs inside a
 * transaction or savepoint whose rollback refunds every key it touched. */
async function applyCharge(tx: DbExecutor, buckets: readonly ApiTokenBudgetBucket[]) {
  for (const bucket of buckets) {
    const result = await tx.execute<{ accepted: boolean; retry_after: number }>(sql`
      INSERT INTO api_token_rate_budget (key, used, expires_at)
      VALUES (${bucket.key}, 1, clock_timestamp() + interval '5 minutes')
      ON CONFLICT (key) DO UPDATE SET
        used = CASE WHEN api_token_rate_budget.expires_at <= clock_timestamp() THEN 1 ELSE api_token_rate_budget.used + 1 END,
        expires_at = CASE WHEN api_token_rate_budget.expires_at <= clock_timestamp() THEN clock_timestamp() + interval '5 minutes' ELSE api_token_rate_budget.expires_at END
      WHERE api_token_rate_budget.used < ${bucket.maximum} OR api_token_rate_budget.expires_at <= clock_timestamp()
      RETURNING true AS accepted, 0 AS retry_after`);
    if (result.rows.length === 0) {
      const wait = await tx.execute<{ retry_after: number }>(sql`SELECT greatest(1, ceil(extract(epoch FROM expires_at - clock_timestamp())))::integer AS retry_after
        FROM api_token_rate_budget WHERE key = ${bucket.key}`);
      throw new Exhausted(wait.rows[0]?.retry_after ?? 300);
    }
  }
  // At most 3 new rows per admitted request; drain up to 100 expired
  // rows without waiting on another transaction's live quota locks.
  await tx.execute(sql`DELETE FROM api_token_rate_budget WHERE key IN (
    SELECT key FROM api_token_rate_budget WHERE expires_at <= clock_timestamp()
    ORDER BY expires_at, key LIMIT 100 FOR UPDATE SKIP LOCKED)`);
}

/** No auth/session FKs: these opaque quota keys never lock identity parents.
 * Sorted UPSERTs serialize replicas; rolling back on exhaustion refunds every
 * key from this denied request, not earlier accepted attempts. */
export class DrizzleApiTokenRateBudgetRepository implements ApiTokenBudgetRepositoryPort {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}
  async charge(buckets: readonly ApiTokenBudgetBucket[], windowSeconds: number) {
    validate(buckets, windowSeconds);
    try {
      await this.db.transaction(async tx => applyCharge(tx, buckets), { isolationLevel: "read committed", accessMode: "read write" });
      return { allowed: true as const };
    } catch (error) {
      if (error instanceof Exhausted) return { allowed: false as const, retryAfter: error.retryAfter };
      throw error;
    }
  }
}

/** J/4 decision 22: the same charge on the caller's open transaction, inside
 * a savepoint so a denied charge refunds only its own keys while the caller's
 * earlier work survives. A later rollback of the caller refunds the charge
 * too, so "a request exists ⇒ it was charged" holds transactionally. */
export class DrizzleApiTokenRateBudgetTransactionRepository implements ApiTokenBudgetTransactionPort {
  constructor(private readonly tx: Transaction) {}
  async chargeWithin(buckets: readonly ApiTokenBudgetBucket[], windowSeconds: number): Promise<ApiTokenBudgetChargeResult> {
    validate(buckets, windowSeconds);
    try {
      await this.tx.transaction(savepoint => applyCharge(savepoint, buckets));
      return { allowed: true };
    } catch (error) {
      if (error instanceof Exhausted) return { allowed: false, retryAfter: error.retryAfter };
      throw error;
    }
  }
}
