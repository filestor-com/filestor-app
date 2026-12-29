import { AUDIT_ACTIONS } from './audit.service';
import type { StripeDeps, OrgUnitOfWork } from './billing-ports';
import type { RequestContext } from './request-context';
import { getOrgPlan, type Plan } from './organization-plan.service';
import { sendDowngradeScheduledEmail } from './billing-email.service';
import { billingMutationDiagnostic, observeBillingNotification } from './billing-mutation-diagnostics';
import { cancelSubscriptionAtPeriodEnd, getOrgBillingSummary, changeSubscriptionPlan,
  createPortalSession, syncPlanMetadata, reactivateSubscription, cancelScheduledDowngrade,
  type PlanChangeResult } from './stripe-subscription.service';

export type BillingMutationContext = Pick<RequestContext, 'organizationId' | 'user' | 'audit'> & {
  /** Supplied only by the operation-bound HTTP authority adapter. */
  readonly authMethod: 'session' | 'api_token';
};
export class BillingCancelFailure extends Error {
  constructor(readonly original: unknown) { super('Billing cancellation failed'); }
}
export type BillingPlanChangeOutcome =
  | { kind: 'payment-action'; plan: Plan; result: PlanChangeResult; portalUrl: string }
  | { kind: 'changed'; plan: Plan; result: PlanChangeResult };

/** Four source-compatible use cases. Provider policy stays in the existing
 * Stripe functions; this layer owns orchestration and audit, never HTTP/DTOs. */
export class BillingMutationService {
  constructor(private readonly deps: StripeDeps & { orgTx: OrgUnitOfWork }) {}

  async cancel(context: BillingMutationContext): Promise<'cancelled' | 'no-subscription'> {
    // Keep this read outside the legacy cancellation catch boundary.
    const summary = await getOrgBillingSummary(this.deps, context.organizationId);
    if (!summary.stripeSubscriptionId) return 'no-subscription';
    try {
      await cancelSubscriptionAtPeriodEnd(this.deps, { organizationId: context.organizationId,
        subscriptionId: summary.stripeSubscriptionId });
      void context.audit({ action: AUDIT_ACTIONS.BillingCancel, targetType: 'subscription',
        targetId: summary.stripeSubscriptionId, metadata: { cancelAtPeriodEnd: true } });
      return 'cancelled';
    } catch (error) { throw new BillingCancelFailure(error); }
  }

  async reactivate(context: BillingMutationContext) {
    const plan = await getOrgPlan(this.deps, context.organizationId);
    const result = await reactivateSubscription(this.deps, { organizationId: context.organizationId },
      { diagnostic: context.authMethod === 'api_token' ? billingMutationDiagnostic : undefined });
    void context.audit({ action: AUDIT_ACTIONS.BillingReactivate, targetType: 'subscription',
      targetId: null, metadata: { plan, requiresCheckout: result.requiresCheckout } });
    return { plan, requiresCheckout: result.requiresCheckout };
  }

  async changePlan(context: BillingMutationContext, plan: Plan, returnUrl: string): Promise<BillingPlanChangeOutcome> {
    const result = await changeSubscriptionPlan(this.deps, { organizationId: context.organizationId, newPlan: plan });
    if (result.paymentActionRequired) {
      const portal = await createPortalSession(this.deps, { organizationId: context.organizationId, returnUrl });
      return { kind: 'payment-action', plan, result, portalUrl: portal.url };
    }
    if (result.scheduledDowngrade) {
      if (context.user.email && result.effectiveAt) {
        const diagnostic = context.authMethod === 'api_token' ? billingMutationDiagnostic : undefined;
        const notification = sendDowngradeScheduledEmail({ to: context.user.email, effectiveAt: result.effectiveAt }, diagnostic);
        if (diagnostic) observeBillingNotification(notification, diagnostic, 'BILLING_DOWNGRADE_EMAIL_FAILED');
        else void notification;
      }
      void context.audit({ action: AUDIT_ACTIONS.BillingPlanChange, targetType: 'subscription', targetId: null,
        metadata: { plan, viaStripe: true, scheduledDowngrade: true, effectiveAt: result.effectiveAt } });
    } else {
      // Preserve the source unknown-invoice branch as well as paid outcomes.
      // This metadata synchronization is not evidence of payment completion.
      await syncPlanMetadata(this.deps, context.organizationId, plan);
      void context.audit({ action: AUDIT_ACTIONS.BillingPlanChange, targetType: 'subscription', targetId: null,
        metadata: { plan, viaStripe: true, immediateInvoice: result.immediateInvoice,
          scheduledDowngrade: result.scheduledDowngrade, invoiceId: result.invoiceId, paymentStatus: result.paymentStatus } });
    }
    return { kind: 'changed', plan, result };
  }

  cancelDowngrade(context: BillingMutationContext) {
    return cancelScheduledDowngrade(this.deps, context,
      { diagnostic: context.authMethod === 'api_token' ? billingMutationDiagnostic : undefined });
  }
}
