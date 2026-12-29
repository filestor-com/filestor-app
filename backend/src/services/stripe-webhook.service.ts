import type Stripe from "stripe";
import type { Auth } from "../auth";
import { AUDIT_ACTIONS, type AuditService } from "./audit.service";
import {
  sendCancellationEmail,
  sendPaymentReceiptEmail,
} from "./billing-email.service";
import type { BillingRepository, OrgUnitOfWork } from "./billing-ports";
import type { OrganizationRepositoryPort } from "./share-ports";
import type { SignupDeps } from "./signup-ports";
import { completePaidSignupIntent } from "./signup-intent.service";
import { getOrgPlan, type Plan } from "./organization-plan.service";
import {
  getStripeClient,
  planFromSubscription,
  isPerPerson,
  readCurrentPeriodEndEpoch,
  resolveStripeCustomerForEmail,
  SIGNUP_FLOW_METADATA_KEY,
  SIGNUP_FLOW_NEW_VALUE,
  StripeConfigError,
  type InvoiceWithLegacyFields,
} from "./stripe-shared.service";
import {
  findOrgByStripeCustomer,
  persistSubscriptionState,
  refundSubscriptionOnCancellation,
  subscriptionCancelsAtPeriodEnd,
  subscriptionObservation,
  syncPlanMetadata,
} from "./stripe-subscription.service";

/** Dependency surface for `handleWebhookEvent` — deliberately narrower
 *  than the route composer's `StripeRouteDeps`: the event handler needs
 *  signup-intent completion, org lookup/mirror persistence, and plan
 *  metadata transactions, but never the webhook-claim repository (only
 *  `processVerifiedWebhook`'s lease lifecycle touches that) or
 *  session-auth plumbing. */
export type StripeWebhookDeps = {
  signup: SignupDeps;
  orgs: OrganizationRepositoryPort;
  orgTx: OrgUnitOfWork;
};

/** `handleWebhookEvent`'s deps plus `billing` for the claim/lease
 *  lifecycle in `processVerifiedWebhook`. */
export type StripeWebhookProcessDeps = StripeWebhookDeps & {
  billing: BillingRepository;
};

/** How long a `processing` claim is honored before another delivery may
 *  reclaim it (crashed-worker recovery). */
const WEBHOOK_CLAIM_STALE_MS = 5 * 60_000;

/** Transport-neutral outcome of `processVerifiedWebhook`; the controller
 *  maps each to its status + body:
 *   - processed   — handled and finalized (200)
 *   - duplicate   — already processed by an earlier delivery (200, deduped)
 *   - in-progress — a live lease is held elsewhere (503, retryable)
 *   - lease-lost  — our lease went stale and was reclaimed mid-handle (503)
 *   - failed      — the handler threw; claim released for retry (500) */
export type WebhookProcessOutcome =
  | "processed"
  | "duplicate"
  | "in-progress"
  | "lease-lost"
  | "failed";

/** Construct + verify a Stripe webhook event. Throws on signature
 *  mismatch — the caller turns that into a 400.
 *
 *  We use the async variant because the Stripe SDK's `package.json`
 *  routes the `bun` (and `worker`/`deno`/`workerd`) condition to the
 *  worker build, whose default crypto provider is SubtleCryptoProvider.
 *  That provider only supports async HMAC — `constructEvent` (sync)
 *  throws at runtime under Bun even though the type signature looks fine.
 *  `constructEventAsync` works identically across both builds. */
export async function verifyWebhookEvent(rawBody: string, signature: string | null): Promise<Stripe.Event> {
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    throw new StripeConfigError("STRIPE_WEBHOOK_SECRET is not configured");
  }
  if (!signature) {
    throw new Error("Missing Stripe-Signature header");
  }
  const stripe = getStripeClient();
  return stripe.webhooks.constructEventAsync(
    rawBody,
    signature,
    process.env.STRIPE_WEBHOOK_SECRET,
  );
}

/** Claim → handle → finalize/release for a signature-verified event —
 *  the `stripe_webhook_event` lease state machine (at-least-once
 *  delivery dedupe). Invariants that MUST survive any refactor:
 *   - The claim is one conditional upsert (`BillingRepository.
 *     claimWebhookEvent`) on the global pool that COMPLETES before
 *     `handleWebhookEvent` runs; no transaction wraps the handler, so
 *     Stripe/email work never holds the claim's DB connection.
 *   - Only a `processing` claim older than the stale cutoff is
 *     reclaimed; a live lease yields `in-progress` (503) so Stripe keeps
 *     retrying instead of us acknowledging work that may still crash.
 *   - `claimTime` is the lease generation: finalize/release are guarded
 *     on it, so a worker whose lease was reclaimed can neither complete
 *     nor delete the newer claim. */
export async function processVerifiedWebhook(
  event: Stripe.Event,
  auth: Auth,
  auditService: AuditService,
  deps: StripeWebhookProcessDeps,
): Promise<WebhookProcessOutcome> {
  const { billing } = deps;
  // Claim in a short statement, then release the DB connection before any
  // Stripe/email work. A processing claim can be reclaimed after five
  // minutes so a process crash cannot suppress the event forever.
  const claimTime = new Date();
  const staleBefore = new Date(claimTime.getTime() - WEBHOOK_CLAIM_STALE_MS);
  const claimed = await billing.claimWebhookEvent({
    id: event.id,
    type: event.type,
    claimTime,
    staleBefore,
  });
  if (!claimed) {
    // A completed claim is a true duplicate and can be acknowledged.
    // A live processing claim is different: acknowledging it would tell
    // Stripe to stop retrying even if the owning process crashes before
    // it finishes. Stay retryable until that claim either completes or
    // becomes stale enough to reclaim.
    const existingStatus = await billing.webhookEventStatus(event.id);
    return existingStatus === "processed" ? "duplicate" : "in-progress";
  }

  try {
    await handleWebhookEvent(event, auth, auditService, deps);
    const finalized = await billing.finalizeWebhookClaim(event.id, claimTime);
    // Not finalized: another worker reclaimed this event after our lease
    // went stale. Do not acknowledge on behalf of that newer worker: it
    // may still fail, in which case Stripe must continue retrying.
    return finalized ? "processed" : "lease-lost";
  } catch (err) {
    // Explicit failure removes the claim for Stripe's immediate retry. A
    // hard crash is covered by the stale-processing reclaim above. The
    // claim timestamp is the lease generation, so an older worker cannot
    // remove a newer worker's reclaimed claim.
    await billing.releaseWebhookClaim(event.id, claimTime).catch((deleteErr) => {
      console.error("Stripe webhook claim cleanup failed", { id: event.id, deleteErr });
    });
    console.error("Stripe webhook handler failed", { type: event.type, id: event.id, err });
    return "failed";
  }
}

/** Subscription fields we surface in the audit log when they change.
 *  The audit row is for owners reviewing /audit-log, so we keep the
 *  set human-meaningful: status, cancel-at-period-end, period end,
 *  cancel date, the items/price array (plan tier changes), default payment method,
 *  trial end, and metadata (plan label, etc.). Other fields (e.g.
 *  `latest_invoice`) churn on every renewal and aren't useful in an
 *  audit context.
 *
 *  Reads the change set from Stripe's `previous_attributes` —
 *  the authoritative diff source, populated by Stripe on every
 *  `customer.subscription.updated` event. For `.created` / `.deleted`
 *  events, `previous_attributes` is empty (the event itself IS the
 *  change), so we synthesize a single `status` entry so the audit
 *  row isn't empty. */
export function extractAuditedSubscriptionChanges(input: {
  eventType: string;
  subscription: Stripe.Subscription;
  previousAttrs: Record<string, unknown>;
}): Record<string, { from: unknown; to: unknown }> {
  const auditedKeys = new Set([
    "status",
    "cancel_at",
    "cancel_at_period_end",
    "cancellation_details",
    "current_period_end",
    "current_period_start",
    "items",
    "default_payment_method",
    "trial_end",
    "metadata",
  ]);
  const subscriptionRecord = input.subscription as unknown as Record<string, unknown>;
  const changedFields: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(input.previousAttrs)) {
    if (!auditedKeys.has(key)) continue;
    const next = subscriptionRecord[key];
    const prev = input.previousAttrs[key];
    // Crude deep-equality via JSON: `items` and `metadata` are
    // structured but small. Skip when stringified forms match —
    // happens on no-op redeliveries where Stripe attaches
    // `previous_attributes` that aren't actually different.
    if (JSON.stringify(next) === JSON.stringify(prev)) continue;
    changedFields[key] = { from: prev ?? null, to: next ?? null };
  }
  // For `customer.subscription.created` and `.deleted` Stripe doesn't
  // populate `previous_attributes`. Synthesize a `status` entry so the
  // audit row reflects the event happened. We use `null` for the
  // `from` side because we don't reliably know the prior status —
  // a `.deleted` event can fire from `past_due`, `unpaid`,
  // `incomplete`, or `active`, and faking "active" would record a
  // false audit trail. (PR #66 review follow-up.)
  if (Object.keys(changedFields).length === 0 && input.eventType !== "customer.subscription.updated") {
    changedFields.status = {
      from: null,
      to: input.eventType === "customer.subscription.deleted" ? "canceled" : input.subscription.status,
    };
  }
  return changedFields;
}

/** Cross-check that a Stripe-side `metadata.organizationId` (stamped at
 *  subscription create time) matches the org id we resolved via the
 *  customer→org mapping. Returns true on match (or when no metadata is
 *  present — older subscriptions predating the metadata stamp aren't
 *  rejected to avoid breaking legacy installs). Returns false + logs on
 *  mismatch, signaling the caller to drop the event so we don't write
 *  subscription state into the wrong tenant. */
export function assertOrgMetadataMatch(
  metadata: Stripe.Metadata | null | undefined,
  resolvedOrgId: string,
  eventType: string,
  eventId: string,
): boolean {
  const claimed = metadata?.organizationId;
  if (typeof claimed !== "string" || claimed === "") {
    // No metadata stamped — likely a legacy subscription from before the
    // stamping landed. Trust the customer→org mapping (the UNIQUE INDEX
    // on `organization.stripe_customer_id` makes ambiguity impossible).
    return true;
  }
  if (claimed === resolvedOrgId) {
    return true;
  }
  console.error("Stripe webhook org-mismatch — dropping event", {
    eventType,
    eventId,
    resolvedOrgId,
    metadataOrgId: claimed,
  });
  return false;
}

async function shouldSyncPlanFromSubscriptionUpdate(
  deps: StripeWebhookDeps,
  orgId: string,
  subscription: Stripe.Subscription,
  inferredPlan: Plan,
): Promise<boolean> {
  if (inferredPlan !== "team") return true;
  const currentPlan = await getOrgPlan(deps, orgId).catch(() => "team" as Plan);
  if (currentPlan === "team") return true;

  // Individual -> Team is a paid upgrade. With payment_behavior=allow_incomplete,
  // Stripe commits the item change before the invoice is paid, then emits a
  // subscription.updated webhook. Do not grant Team entitlements from that event;
  // invoice.payment_succeeded is the payment-confirmed sync point.
  const latestInvoice = subscription.latest_invoice;
  if (!latestInvoice || typeof latestInvoice === "string") return false;
  return latestInvoice.status === "paid";
}

function subscriptionJustSetCancelAtPeriodEnd(
  subscription: Stripe.Subscription,
  previousAttrs: Record<string, unknown>,
): boolean {
  if (!Object.hasOwn(previousAttrs, "cancel_at")) return false;
  const previousCancelAt = previousAttrs.cancel_at;
  if (previousCancelAt !== null && previousCancelAt !== undefined) return false;
  return subscriptionCancelsAtPeriodEnd(subscription);
}

/** Resolve the customer's email + name from a Stripe Customer ID for
 *  use in transactional billing emails. Returns null when the customer
 *  doesn't exist, has no email (rare — we always set it on creation), or
 *  the Stripe SDK call fails (we just skip the email in that case rather
 *  than fail the webhook). */
async function resolveCustomerForEmail(customerId: string): Promise<{ email: string; name: string | null } | null> {
  try {
    const stripe = getStripeClient();
    const customer = await resolveStripeCustomerForEmail(stripe, customerId);
    const email = customer?.email;
    if (!email) return null;
    return { email, name: customer?.name ?? null };
  } catch (err) {
    console.error("Couldn't resolve Stripe customer for email", { customerId, err });
    return null;
  }
}

async function observeCheckoutHandoff(deps: StripeWebhookDeps, session: Stripe.Checkout.Session, state: 'completed' | 'expired'): Promise<void> {
  const id = session.metadata?.billingHandoffId;
  if (!id) return; // Legacy checkouts predate coordination and remain incomplete.
  const organizationId = session.metadata?.organizationId;
  const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id;
  const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id ?? null;
  if (!organizationId || !customerId || !session.id || (state === 'completed' && !subscriptionId)) throw new Error('Checkout handoff observation is incomplete');
  await deps.orgs.observeBillingHandoff({ id, organizationId, customerId, sessionId: session.id, subscriptionId, state });
}

export async function handleWebhookEvent(event: Stripe.Event, auth: Auth, auditService: AuditService, deps: StripeWebhookDeps): Promise<void> {
  const { signup: signupDeps } = deps;
  switch (event.type) {
    case "checkout.session.completed": {
      // Eagerly sync metadata.plan from the session metadata — this fires
      // before `customer.subscription.created` in most cases, so the org
      // shows the right plan immediately on the next API call. Subscription
      // status itself is filled in by the subscription event when it lands.
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.metadata?.[SIGNUP_FLOW_METADATA_KEY] === SIGNUP_FLOW_NEW_VALUE) {
        await completePaidSignupIntent(signupDeps, {
          auth,
          sessionId: session.id,
          trustedWebhook: true,
        });
        break;
      }
      await observeCheckoutHandoff(deps, session, 'completed');
      const orgId = session.metadata?.organizationId;
      const plan = session.metadata?.plan as Plan | undefined;
      if (orgId && (plan === "individual" || plan === "team")) {
        await syncPlanMetadata(deps, orgId, plan, isPerPerson(session));
      }
      break;
    }
    case "checkout.session.expired": {
      await observeCheckoutHandoff(deps, event.data.object as Stripe.Checkout.Session, 'expired');
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      // `subscription.customer` is typed as Customer | DeletedCustomer | string
      // in real payloads, but Stripe occasionally surfaces null in edge cases
      // (test fixtures, partial replays). Treat "no customer id" the same as
      // an unlinked customer rather than crashing — Stripe still gets 200 and
      // moves on.
      //
      // MED-489 §3.3: every path that writes no organization row still
      // records the provider status for each organization whose history
      // already holds this subscription, so a displaced subscription's end
      // is preserved even when no organization holds its customer any more
      // or the event is dropped for the row. (persistSubscriptionState does
      // the same after its row write on the remaining path.)
      const observeOnly = () => deps.orgs.recordSubscriptionObservation(subscriptionObservation(subscription), "webhook.subscription");
      const customerId = typeof subscription.customer === "string"
        ? subscription.customer
        : subscription.customer?.id;
      if (!customerId) return observeOnly();
      const org = await findOrgByStripeCustomer(deps, customerId);
      if (!org) return observeOnly(); // unlinked customer — ignore for the row
      // Defense-in-depth cross-check: every subscription we create stamps
      // `metadata.organizationId`. If the resolved-by-customer org doesn't
      // match the metadata, the customer↔org mapping is corrupt (manual
      // dashboard edit, botched migration, etc.) and acting on the event
      // would write subscription state to the wrong tenant. Drop the event
      // loudly so an operator can investigate.
      if (!assertOrgMetadataMatch(subscription.metadata, org.id, event.type, event.id)) {
        return observeOnly();
      }
      await persistSubscriptionState(deps, org.id, subscription, "webhook.subscription");

      // Emit an audit row describing what changed on this webhook —
      // owners reading /audit-log get the only timeline of
      // webhook-observed billing state changes (Portal-initiated
      // cancels/plan-changes don't route through our in-app endpoints).
      // Audit finding 2.4.
      const previousAttrs = (event.data as { previous_attributes?: Record<string, unknown> }).previous_attributes ?? {};
      const changedFields = extractAuditedSubscriptionChanges({
        eventType: event.type,
        subscription,
        previousAttrs,
      });
      if (Object.keys(changedFields).length > 0) {
        void auditService.log({
          organizationId: org.id,
          // null: the actor is Stripe / the admin on Stripe's Portal —
          // we have no Filestor user_id to attribute. The Portal-open
          // audit row (BillingPortalOpen) is the bridge a reader uses
          // to figure out which admin most recently opened the Portal.
          actorUserId: null,
          actorRole: null,
          action: AUDIT_ACTIONS.BillingWebhookSubscriptionUpdate,
          targetType: "billing",
          targetId: org.id,
          metadata: {
            via: "stripe_webhook",
            stripeEventType: event.type,
            stripeEventId: event.id,
            subscriptionId: subscription.id,
            changes: changedFields,
          },
          ipAddress: null,
          userAgent: null,
        });
      }

      // Derive the new plan tier from the active price and sync metadata
      // so the invite-member gate matches reality. On cancel/delete, we
      // intentionally LEAVE the metadata.plan alone — the org keeps the
      // most recently chosen plan label until they resubscribe.
      const inferredPlan = planFromSubscription(subscription);
      if (inferredPlan && event.type !== "customer.subscription.deleted") {
        const canSyncPlan =
          event.type === "customer.subscription.updated"
            ? await shouldSyncPlanFromSubscriptionUpdate(deps, org.id, subscription, inferredPlan)
            : true;
        if (canSyncPlan) {
          await syncPlanMetadata(deps, org.id, inferredPlan, isPerPerson(subscription));
        }
      }

      // 100% satisfaction guarantee: when the user signals cancellation,
      // refund every paid invoice's subscription portion (service charge
      // stays non-refundable per /pricing copy). Fire on:
      //   - `customer.subscription.updated` when `cancel_at_period_end`
      //     flips false → true (ordinary subscription cancellation).
      //   - `customer.subscription.updated` when a subscription schedule
      //     sets `cancel_at` to the current period end. Our in-app
      //     schedule-managed cancel path updates the schedule atomically
      //     with `end_behavior: "cancel"` instead of mutating
      //     `cancel_at_period_end` directly.
      //   - `customer.subscription.deleted` as a refund safety net for
      //     immediate cancellations and for missed update events.
      // Per-charge idempotency keys inside `refundSubscriptionOnCancellation`
      // prevent these events from double-refunding. The customer email is
      // narrower: send it for the original cancellation request, or for
      // immediate deletions that had no prior scheduled-cancel update.
      const cancelAtPeriodEndRequested =
        event.type === "customer.subscription.updated" &&
        subscription.cancel_at_period_end === true &&
        (previousAttrs as { cancel_at_period_end?: boolean })?.cancel_at_period_end === false;
      const cancelAtRequested =
        event.type === "customer.subscription.updated" &&
        subscriptionJustSetCancelAtPeriodEnd(subscription, previousAttrs);
      const isDeletion = event.type === "customer.subscription.deleted";
      const shouldProcessCancellation = cancelAtPeriodEndRequested || cancelAtRequested || isDeletion;
      const shouldSendCancellationConfirmation =
        cancelAtPeriodEndRequested ||
        cancelAtRequested ||
        (isDeletion && !subscriptionCancelsAtPeriodEnd(subscription));
      if (shouldProcessCancellation) {
        await refundSubscriptionOnCancellation(subscription.id).catch((err) => {
          // Failure to refund must NOT fail the webhook — Stripe would
          // retry and we'd re-attempt next delivery, but the cancellation
          // itself shouldn't be blocked on an automated refund. Operators
          // get a loud log and can issue the refund manually from the
          // Stripe dashboard if this keeps failing.
          console.error("Satisfaction-guarantee refund failed", {
            subscription: subscription.id,
            err,
          });
        });

        if (!shouldSendCancellationConfirmation) break;

        // Notify the customer that cancellation went through. Request-time
        // update events are the primary path. The deletion branch only
        // covers immediate-cancel configurations; scheduled deletions are
        // skipped here because they already got this email when the
        // cancellation was scheduled.
        const recipient = await resolveCustomerForEmail(customerId);
        if (recipient) {
          // Pull the most recent invoice URL so the email can deep-link
          // straight to the refund details on Stripe-hosted invoice page.
          let latestInvoiceUrl: string | null = null;
          try {
            const stripe = getStripeClient();
            const recent = await stripe.invoices.list({ customer: customerId, limit: 1 });
            latestInvoiceUrl = recent.data[0]?.hosted_invoice_url ?? null;
          } catch (err) {
            console.error("Cancellation email: invoice URL lookup failed", { customerId, err });
          }
          const accessEndsAt = readCurrentPeriodEndEpoch(subscription);
          await sendCancellationEmail({
            to: recipient.email,
            customerName: recipient.name,
            latestInvoiceUrl,
            accessEndsAtEpochSeconds: accessEndsAt,
          });
        }
      }
      break;
    }
    case "invoice.payment_succeeded":
    case "invoice.payment_failed": {
      const invoice = event.data.object as InvoiceWithLegacyFields;
      const subscriptionId = invoice.subscription;
      const subId =
        typeof subscriptionId === "string" ? subscriptionId :
        subscriptionId?.id;
      if (!subId) return;
      const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
      if (!customerId) return;
      const org = await findOrgByStripeCustomer(deps, customerId);
      if (!org) return;

      // Refetch the subscription so we record the freshest status (Stripe
      // updates an `Invoice` before flipping `Subscription.status` in
      // failure scenarios).
      const stripe = getStripeClient();
      const subscription = await stripe.subscriptions.retrieve(subId);
      // Cross-check the freshly-fetched subscription's metadata.organizationId
      // matches the customer→org resolution. Same defense-in-depth rationale
      // as the customer.subscription.* branch above.
      if (!assertOrgMetadataMatch(subscription.metadata, org.id, event.type, event.id)) {
        return;
      }
      await persistSubscriptionState(deps, org.id, subscription, "webhook.invoice");
      if (event.type === "invoice.payment_succeeded") {
        const paidPlan = planFromSubscription(subscription);
        if (paidPlan) {
          await syncPlanMetadata(deps, org.id, paidPlan, isPerPerson(subscription));
        }
      }

      // Payment receipt email — only on success, not on failure (we don't
      // have a "Sorry your card failed" template wired up and Stripe sends
      // its own dunning email for that). The `isInitialPayment` flag
      // distinguishes the welcome wording (first invoice) from the
      // renewal wording (every cycle thereafter). Stripe sets
      // `billing_reason` on each invoice — "subscription_create" for the
      // first, "subscription_cycle" for renewals.
      if (event.type === "invoice.payment_succeeded") {
        const recipient = await resolveCustomerForEmail(customerId);
        if (recipient) {
          const isInitialPayment = invoice.billing_reason === "subscription_create";
          const isPlanChange = invoice.billing_reason === "subscription_update";
          if (
            !(
              isInitialPayment &&
              subscription.metadata?.[SIGNUP_FLOW_METADATA_KEY] === SIGNUP_FLOW_NEW_VALUE
            )
          ) {
            await sendPaymentReceiptEmail({
              to: recipient.email,
              customerName: recipient.name,
              invoice,
              isInitialPayment,
              isPlanChange,
            });
          }
        }
      }
      break;
    }
    default:
      // Unhandled event types are normal — Stripe will deliver dozens we
      // don't care about. Don't error; just no-op so Stripe records it as
      // delivered.
      break;
  }
}
