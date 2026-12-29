import { sql } from "drizzle-orm";
import type { DbExecutor } from "../executor";
import type { SeatClaim, SubscriptionSeatPort } from "../../services/subscription-seat.service";

export class DrizzleSubscriptionSeatRepository implements SubscriptionSeatPort {
  constructor(private readonly db: DbExecutor) {}

  async claim(): Promise<SeatClaim | null> {
    const result = await this.db.execute<SeatClaim>(sql`
      UPDATE subscription_seat_work SET claim = gen_random_uuid(), available_at = now() + interval '2 minutes'
      WHERE organization_id = (
        SELECT organization_id FROM subscription_seat_work WHERE available_at <= now()
        ORDER BY available_at, organization_id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      RETURNING organization_id AS "organizationId", generation, claim`);
    return result.rows[0] ?? null;
  }

  async complete(work: SeatClaim): Promise<void> {
    // A join or departure during the provider call needs another pass.
    const result = await this.db.execute(sql`
      DELETE FROM subscription_seat_work WHERE organization_id = ${work.organizationId}
        AND generation = ${work.generation} AND claim = ${work.claim}`);
    if (!result.rowCount) {
      await this.db.execute(sql`
        UPDATE subscription_seat_work SET available_at = now(), claim = NULL
        WHERE organization_id = ${work.organizationId} AND claim = ${work.claim}`);
    }
  }
}
