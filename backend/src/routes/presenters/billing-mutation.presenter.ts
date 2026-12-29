import type { CancelSubscriptionResult, ReactivateSubscriptionResult, CancelDowngradeResult,
  BillingPlanChangeResult } from '@filestor/shared/billing-mutations';
import type { BillingMutationService, BillingPlanChangeOutcome } from '../../services/billing-mutation.service';

export function presentBillingCancellation(): CancelSubscriptionResult { return { ok: true, cancelAtPeriodEnd: true }; }
export function presentBillingReactivation(result: Awaited<ReturnType<BillingMutationService['reactivate']>>): ReactivateSubscriptionResult {
  return { ok: true, plan: result.plan, requiresCheckout: result.requiresCheckout };
}
export function presentBillingDowngradeCancellation(): CancelDowngradeResult { return { ok: true, scheduledDowngrade: false }; }
export function presentBillingPlanChange(outcome: BillingPlanChangeOutcome): BillingPlanChangeResult {
  const { plan, result } = outcome;
  if (outcome.kind === 'payment-action') return { ok: false, plan, paymentActionRequired: true,
    paymentStatus: result.paymentStatus, invoiceId: result.invoiceId, portalUrl: outcome.portalUrl };
  return { ok: true, plan, immediateInvoice: result.scheduledDowngrade ? false : result.immediateInvoice,
    scheduledDowngrade: result.scheduledDowngrade, effectiveAt: result.effectiveAt,
    invoiceId: result.scheduledDowngrade ? null : result.invoiceId, paymentStatus: result.paymentStatus };
}
