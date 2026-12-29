import { and, eq, lt } from "drizzle-orm";
import { stripeWebhookEvent } from "../app-schema";
import type { DbExecutor } from "../executor";
import type { BillingRepository } from "../../services/billing-ports";

/** Drizzle implementation of BillingRepository — the
 *  `stripe_webhook_event` lease-claim statements, moved verbatim from
 *  stripe.routes.ts. The claim is a single INSERT ... ON CONFLICT DO
 *  UPDATE (not a transaction): the DO UPDATE only fires for a stale
 *  `processing` row, which is how a crashed worker's lease gets
 *  reclaimed after the TTL. */
export class DrizzleBillingRepository implements BillingRepository {
  constructor(private db: DbExecutor) {}

  async claimWebhookEvent(input: {
    id: string;
    type: string;
    claimTime: Date;
    staleBefore: Date;
  }): Promise<boolean> {
    const rows = await this.db
      .insert(stripeWebhookEvent)
      .values({
        id: input.id,
        type: input.type,
        status: "processing",
        processedAt: input.claimTime,
      })
      .onConflictDoUpdate({
        target: stripeWebhookEvent.id,
        set: { type: input.type, status: "processing", processedAt: input.claimTime },
        setWhere: and(
          eq(stripeWebhookEvent.status, "processing"),
          lt(stripeWebhookEvent.processedAt, input.staleBefore),
        ),
      })
      .returning({ id: stripeWebhookEvent.id });
    return rows.length > 0;
  }

  async webhookEventStatus(eventId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ status: stripeWebhookEvent.status })
      .from(stripeWebhookEvent)
      .where(eq(stripeWebhookEvent.id, eventId))
      .limit(1);
    return row?.status ?? null;
  }

  async finalizeWebhookClaim(eventId: string, claimTime: Date): Promise<boolean> {
    const rows = await this.db
      .update(stripeWebhookEvent)
      .set({ status: "processed", processedAt: new Date() })
      .where(and(
        eq(stripeWebhookEvent.id, eventId),
        eq(stripeWebhookEvent.status, "processing"),
        eq(stripeWebhookEvent.processedAt, claimTime),
      ))
      .returning({ id: stripeWebhookEvent.id });
    return rows.length > 0;
  }

  async releaseWebhookClaim(eventId: string, claimTime: Date): Promise<boolean> {
    const rows = await this.db
      .delete(stripeWebhookEvent)
      .where(and(
        eq(stripeWebhookEvent.id, eventId),
        eq(stripeWebhookEvent.status, "processing"),
        eq(stripeWebhookEvent.processedAt, claimTime),
      ))
      .returning({ id: stripeWebhookEvent.id });
    return rows.length > 0;
  }
}
