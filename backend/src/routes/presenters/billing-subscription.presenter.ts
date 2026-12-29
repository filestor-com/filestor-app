import type { StripeSubscriptionResponse } from "@filestor/shared/contracts";
import type { BillingSubscriptionSnapshot } from "../../services/stripe-subscription.service";

export function presentBillingSubscription({ billing, state, memberCount }: BillingSubscriptionSnapshot): Extract<StripeSubscriptionResponse, { enabled: true }> {
  return {
    enabled: true,
    hasCustomer: Boolean(billing.stripeCustomerId),
    hasSubscription: Boolean(billing.stripeSubscriptionId),
    subscriptionStatus: billing.subscriptionStatus,
    currentPeriodEnd: billing.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: state.cancelAtPeriodEnd,
    scheduledDowngrade: state.scheduledDowngrade,
    scheduledDowngradeEffectiveAt: state.effectiveAt,
    plan: billing.plan,
    memberCount,
  };
}
