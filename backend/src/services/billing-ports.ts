// Ports for the billing/org slice (Slice 9): the `stripe_webhook_event`
// lease claims live behind BillingRepository; org-row/`stripe_*` access
// consolidates on OrganizationRepositoryPort (share-ports.ts).
//
// The stripe services are module-level function collections (M6 —
// "existing module-function files stay functions"), so callers thread a
// deps bundle through as the first parameter, same convention as
// signup-ports.ts's SignupDeps.
import type { UnitOfWork } from "./unit-of-work";
import type { OrganizationRepositoryPort } from "./share-ports";

/** Sole accessor for `stripe_webhook_event` — the at-least-once
 *  dedupe lease, NOT a naive dedupe table.
 *
 *  The claim is deliberately a single statement that completes BEFORE
 *  `handleWebhookEvent` runs — the handler's Stripe/email work happens
 *  on the global pool, not inside a claim transaction, so a slow
 *  handler can't hold the lease row's connection hostage.
 *
 *  Lease semantics that MUST survive any refactor:
 *   - `claimWebhookEvent` reclaims only `processing` rows whose
 *     `processedAt` (the lease generation) is older than `staleBefore`
 *     — a live lease is left alone.
 *   - `finalize`/`release` are `claimTime`-guarded so a worker whose
 *     lease was reclaimed can't complete or delete the newer claim. */
export interface BillingRepository {
  /** `INSERT ... ON CONFLICT DO UPDATE` — writes `processing` +
 *  `processedAt: claimTime`; the DO UPDATE fires only for a stale
 *  processing row (crashed claim reclaim). Returns true when this
 *  worker holds the lease (a row was written). */
  claimWebhookEvent(input: {
    id: string;
    type: string;
    claimTime: Date;
    staleBefore: Date;
  }): Promise<boolean>;
  /** Status of an existing claim row — the duplicate-vs-in-flight
 *    read taken when a claim fails. */
  webhookEventStatus(eventId: string): Promise<string | null>;
  /** `processing → processed`, only when the lease generation still
   *  matches `claimTime`. False means the lease was superseded. */
  finalizeWebhookClaim(eventId: string, claimTime: Date): Promise<boolean>;
  /** Delete the claim so Stripe's next retry re-processes — only when
   *  the lease generation still matches `claimTime`. */
  releaseWebhookClaim(eventId: string, claimTime: Date): Promise<boolean>;
}

/** MED-489 writer ledger (docs/design/workspace-deletion-billing-evidence.md
 *  §2): the label every billing-association writer passes to its org-row
 *  write. Migration 0053's capture trigger records it with each history row
 *  (CHECK-constrained to this vocabulary plus `legacy.snapshot` and
 *  `unlabeled`). Labels serve the ledger and review; the deletion evidence
 *  never depends on them. */
export const BILLING_ASSOCIATION_WRITERS = [
  "checkout.customer",
  "checkout.refresh",
  "signup.attach",
  "webhook.subscription",
  "webhook.invoice",
  "billing.cancel",
  "billing.change-plan",
  "billing.reactivate",
  "billing.mirror",
] as const;
export type BillingAssociationWriter = typeof BILLING_ASSOCIATION_WRITERS[number];

/** One provider observation of a subscription, appended to every
 *  organization whose history already holds it (§3.3). */
export type SubscriptionObservation = {
  subscriptionId: string;
  customerId: string | null;
  status: string | null;
  currentPeriodEnd: Date | null;
};

/** Org-aggregate surface needed by stripe.service's module functions —
 *  all of its DB work is org-row/member access on this port. */
export type StripeDeps = { orgs: OrganizationRepositoryPort };

/** Tx-scoped org repo bundle for the org write transactions
 *  (`syncPlanMetadata`'s read-modify-write, the ownership-transfer role
 *  swap). Same UnitOfWork pattern as ProvisioningUnitOfWork. */
export type OrgUnitOfWork = UnitOfWork<{ orgs: OrganizationRepositoryPort }>;

/** A provider handoff identity bound before subscription creation. */
export interface BillingHandoffRegistration { id: string; organizationId: string; customerId: string }
export interface BillingHandoffObservation extends BillingHandoffRegistration {
  sessionId: string;
  subscriptionId: string | null;
  state: 'completed' | 'expired';
}
export interface PaidSignupBillingAssociation { customerId: string; subscriptionId: string }
