/** Existing billing mutation wire projections. A 200 is not payment completion.
 * These operations have no application retry or request-idempotency contract. */
export type BillingPlan = 'individual' | 'team';
export type BillingPaymentStatus = 'paid' | 'open' | 'requires_action' | 'requires_payment_method' | 'unknown';
export type BillingPlanInput = { plan: BillingPlan };
export type CancelSubscriptionResult = { ok: true; cancelAtPeriodEnd: true };
export type ReactivateSubscriptionResult = { ok: true; plan: BillingPlan; requiresCheckout: boolean };
export type CancelDowngradeResult = { ok: true; scheduledDowngrade: false };
export type BillingPlanChangeResult =
  | { ok: false; plan: BillingPlan; paymentActionRequired: true;
      paymentStatus: BillingPaymentStatus; invoiceId: string | null; portalUrl: string }
  | { ok: true; plan: BillingPlan; immediateInvoice: boolean;
      scheduledDowngrade: boolean; effectiveAt: string | null;
      invoiceId: string | null; paymentStatus: BillingPaymentStatus };
