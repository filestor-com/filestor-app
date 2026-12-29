import { AUDIT_ACTIONS, type BoundAuditEvent } from './audit.service';
import type { StripeDeps } from './billing-ports';
import { createSignupCheckoutSession } from './stripe-checkout.service';
import { createPortalSession } from './stripe-subscription.service';

/** Shared session/PAT use cases. Provider semantics remain in the existing
 * Stripe functions; creating a handoff never claims payment completion. */
export class BillingHandoffService {
  constructor(private readonly deps: StripeDeps) {}

  checkout(params: Parameters<typeof createSignupCheckoutSession>[1]) {
    return createSignupCheckoutSession(this.deps, params);
  }

  async portal(params: Parameters<typeof createPortalSession>[1], audit: (event: BoundAuditEvent) => Promise<void>) {
    const session = await createPortalSession(this.deps, params);
    // Record initiation only, after URL validation. This remains background
    // work: its failure is never a reason to repeat a provider POST.
    void audit({ action: AUDIT_ACTIONS.BillingPortalOpen, targetType: 'billing',
      targetId: params.organizationId, metadata: { returnUrl: params.returnUrl } }).catch(() => {});
    return session;
  }
}
