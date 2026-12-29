import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { runWithinDeadline } from "../deadline-transaction";
import type { TransactionDeadline } from "../../utils/custom-hostname-lifecycle";
import type { CustomDomainCheckBudgetPort, CustomDomainCheckCharge } from "../../services/share-ports";

function validate(userId: string, maximum: number, windowSeconds: number): void {
  if (typeof userId !== "string" || userId.length < 1 || userId.length > 128
    || !Number.isInteger(maximum) || maximum < 1 || maximum > 100
    || !Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 3600) {
    throw new Error("Invalid custom-domain check charge");
  }
}

/** Drizzle adapter for the per-user custom-domain check budget (migration
 *  0048; docs/design/api-token-publishing-domain.md decision 3a).
 *
 *  The charge is one conditional UPSERT on the user's row. PostgreSQL's
 *  ON CONFLICT DO UPDATE locks that row and re-evaluates its WHERE against
 *  the latest committed version, so parallel charges from any number of
 *  backend instances serialize on the row and can never admit more than
 *  `maximum` in one window. A refused charge updates nothing. Every time is
 *  the primary's `statement_timestamp()`: one clock shared by all instances,
 *  stored as wall time because the window must outlive any single process
 *  (a process-local monotonic clock cannot). */
export class DrizzleCustomDomainCheckBudgetRepository implements CustomDomainCheckBudgetPort {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

  async charge(
    userId: string,
    limit: { readonly maximum: number; readonly windowSeconds: number },
    deadline: TransactionDeadline,
  ): Promise<CustomDomainCheckCharge> {
    const { maximum, windowSeconds } = limit;
    validate(userId, maximum, windowSeconds);
    return runWithinDeadline(this.db, deadline, async (tx, arm) => {
      await arm();
      const charged = await tx.execute(sql`
        INSERT INTO custom_domain_check_budget (user_id, used, window_ends_at)
        VALUES (${userId}, 1, statement_timestamp() + ${windowSeconds} * interval '1 second')
        ON CONFLICT (user_id) DO UPDATE SET
          used = CASE WHEN custom_domain_check_budget.window_ends_at <= statement_timestamp()
            THEN 1 ELSE custom_domain_check_budget.used + 1 END,
          window_ends_at = CASE WHEN custom_domain_check_budget.window_ends_at <= statement_timestamp()
            THEN statement_timestamp() + ${windowSeconds} * interval '1 second' ELSE custom_domain_check_budget.window_ends_at END
        WHERE custom_domain_check_budget.used < ${maximum} OR custom_domain_check_budget.window_ends_at <= statement_timestamp()
        RETURNING 1 AS accepted`);
      if (charged.rows.length === 0) {
        await arm();
        const wait = await tx.execute<{ retry_after: number }>(sql`
          SELECT greatest(1, least(${windowSeconds}, ceil(extract(epoch FROM window_ends_at - statement_timestamp()))))::integer AS retry_after
          FROM custom_domain_check_budget WHERE user_id = ${userId}`);
        return { allowed: false, retryAfter: Number(wait.rows[0]?.retry_after ?? windowSeconds) };
      }
      // Bounded sweep of other users' expired windows, never waiting on a
      // row another charge holds.
      await arm();
      await tx.execute(sql`DELETE FROM custom_domain_check_budget WHERE user_id IN (
        SELECT user_id FROM custom_domain_check_budget WHERE window_ends_at <= statement_timestamp()
        ORDER BY window_ends_at, user_id LIMIT 100 FOR UPDATE SKIP LOCKED)`);
      return { allowed: true };
    });
  }
}
