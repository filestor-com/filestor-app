import type { OrganizationRepositoryPort } from "./share-ports";
import { getStripeClient, isPerPerson, planFromSubscription, priceIdForPlan, serviceChargePriceIdForPlan } from "./stripe-shared.service";

export type SeatClaim = { organizationId: string; generation: string; claim: string };
export interface SubscriptionSeatPort {
  claim(): Promise<SeatClaim | null>;
  complete(work: SeatClaim): Promise<void>;
}

/** One generation per committed membership change. A failed attempt remains
 *  claimable after the lease, even if the process exits during a Stripe call. */
export class SubscriptionSeatService {
  constructor(
    private readonly queue: SubscriptionSeatPort,
    private readonly orgs: Pick<OrganizationRepositoryPort, "billingRow" | "countMembers">,
  ) {}

  async runNext(): Promise<boolean> {
    const work = await this.queue.claim();
    if (!work) return false;
    await this.sync(work);
    await this.queue.complete(work);
    return true;
  }

  private async sync({ organizationId, generation }: SeatClaim): Promise<void> {
    const row = await this.orgs.billingRow(organizationId);
    if (!row?.stripeSubscriptionId || !row.stripeCustomerId) return;
    const stripe = getStripeClient();
    const subscription = await stripe.subscriptions.retrieve(row.stripeSubscriptionId, {}, { timeout: 15000, maxNetworkRetries: 0 });
    if (!isPerPerson(subscription) || subscription.status === "canceled" || subscription.status === "incomplete_expired") return;
    const customer = typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
    if (subscription.id !== row.stripeSubscriptionId || customer !== row.stripeCustomerId ||
        subscription.metadata.organizationId !== organizationId) {
      throw new Error("Seat billing workspace mismatch");
    }
    const plan = planFromSubscription(subscription);
    if (plan === "individual") return;
    if (plan !== "team" || subscription.items.has_more) throw new Error("Unknown seat pricing");
    const items = subscription.items.data;
    const base = items.find(item => item.price.id === priceIdForPlan("team"));
    const fee = items.find(item => item.price.id === serviceChargePriceIdForPlan("team"));
    if (!base || !fee || base === fee || items.length !== 2) throw new Error("Unexpected Team billing items");
    const quantity = Math.max(1, await this.orgs.countMembers(organizationId));
    if (!Number.isSafeInteger(quantity)) throw new Error("Invalid Team member count");
    if (base.quantity === quantity && fee.quantity === quantity) return;
    if (subscription.schedule || subscription.pending_update ||
        !["active", "trialing", "past_due"].includes(subscription.status)) {
      throw new Error("Seat changes awaiting an editable subscription");
    }
    await stripe.subscriptions.update(subscription.id, {
      items: [base, fee].map(item => ({ id: item.id, quantity })),
      proration_behavior: "create_prorations",
    }, {
      idempotencyKey: `seats:${generation}:${subscription.id}:${quantity}`,
      timeout: 15000, maxNetworkRetries: 0,
    });
  }
}
