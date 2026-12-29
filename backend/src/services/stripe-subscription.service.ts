import type Stripe from "stripe";
import { observeBillingNotification, type BillingMutationDiagnostic } from "./billing-mutation-diagnostics";
import {
  getOrgPlan,
  MEMBERS_BLOCK_INDIVIDUAL,
  membersBlockIndividual,
  mergePlanMetadata,
  parsePlanMetadata,
  type Plan,
} from "./organization-plan.service";
import type { BillingAssociationWriter, OrgUnitOfWork, StripeDeps, SubscriptionObservation } from "./billing-ports";
import { AUDIT_ACTIONS } from "./audit.service";
import { sendDowngradeCancelledEmail } from "./billing-email.service";
import type { RequestContext } from "./request-context";
import {
  allServiceChargePriceIds,
  classifySubscriptionItems,
  getStripeClient,
  isStripeEnabled,
  isPerPerson,
  planForPriceId,
  planFromSubscription,
  perPersonLineItems,
  planLineItems,
  readCurrentPeriodEnd,
  readCurrentPeriodEndEpoch,
  readScheduleCurrentPhaseEnd,
  readScheduleCurrentPhaseStart,
  readSubscriptionScheduleId,
  serviceChargeAmount,
  StripeConfigError,
  pickOrgSubscription,
} from "./stripe-shared.service";

/** The provider facts of one subscription as a MED-489 observation
 *  (docs/design/workspace-deletion-billing-evidence.md §3.3). */
export function subscriptionObservation(subscription: Stripe.Subscription): SubscriptionObservation {
  const customer = subscription.customer as string | { id?: string } | null | undefined;
  return {
    subscriptionId: subscription.id,
    customerId: typeof customer === "string" ? customer : customer?.id ?? null,
    // A provider object always carries a status; a missing one is recorded
    // as unknown (null), which is never terminal.
    status: subscription.status ?? null,
    currentPeriodEnd: readCurrentPeriodEnd(subscription) ?? null,
  };
}

/** Persist the local mirror of a Stripe subscription's relevant fields.
 *  Called by the webhook handler and by the in-app refresh/mutation paths
 *  (MED-489 writer ledger W2, W4–W9), each with its own label. The row
 *  write's capture trigger records the association; the observation then
 *  appends the same status to every organization whose history already
 *  holds this subscription (a displaced one included). */
export async function persistSubscriptionState(
  deps: StripeDeps,
  organizationId: string,
  subscription: Stripe.Subscription,
  writer: BillingAssociationWriter,
): Promise<void> {
  const currentPeriodEnd = readCurrentPeriodEnd(subscription);
  await deps.orgs.setSubscriptionState(organizationId, {
    stripeSubscriptionId: subscription.id,
    subscriptionStatus: subscription.status,
    currentPeriodEnd,
  }, writer);
  await deps.orgs.recordSubscriptionObservation(subscriptionObservation(subscription), writer);
}

/** Schedule cancellation for the end of the current billing period.
 *  Stripe rejects `subscriptions.update({ cancel_at_period_end: true })`
 *  while a subscription is managed by a subscription schedule. In that
 *  case, update the schedule itself to end after the current paid
 *  period with `end_behavior: "cancel"`. That drops future phases only
 *  as part of the successful schedule update; a failed update leaves the
 *  existing schedule intact. */
export async function cancelSubscriptionAtPeriodEnd(
  deps: StripeDeps,
  params: {
    organizationId: string;
    subscriptionId: string;
  },
): Promise<Stripe.Subscription> {
  const stripe = getStripeClient();
  const subscription = await stripe.subscriptions.retrieve(params.subscriptionId);
  const scheduleId = readSubscriptionScheduleId(subscription);
  if (scheduleId) {
    const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
    const currentPhaseStart = readScheduleCurrentPhaseStart(schedule);
    if (!currentPhaseStart) {
      throw new Error("Couldn't determine the current subscription schedule phase start for cancellation.");
    }
    const currentPeriodEnd = readCurrentPeriodEndEpoch(subscription) ?? readScheduleCurrentPhaseEnd(schedule);
    if (!currentPeriodEnd) {
      throw new Error("Couldn't determine the current billing period end for cancellation.");
    }
    const currentItems = subscriptionItemsForSchedule(subscription);
    if (currentItems.length === 0) {
      throw new Error("Couldn't determine the current subscription items for cancellation.");
    }
    await stripe.subscriptionSchedules.update(scheduleId, {
      end_behavior: "cancel",
      proration_behavior: "none",
      phases: [
        {
          start_date: currentPhaseStart,
          end_date: currentPeriodEnd,
          items: currentItems,
        },
      ],
    });
    return subscription;
  }

  const updated = await stripe.subscriptions.update(params.subscriptionId, {
    cancel_at_period_end: true,
  });
  await persistSubscriptionState(deps, params.organizationId, updated, "billing.cancel");
  return updated;
}

/** Open a Stripe Customer Portal session for `organizationId`. Portal
 *  handles upgrade/downgrade/cancel/invoice history without us having to
 *  build the UI. Returns the redirect URL the client should navigate to. */
export async function createPortalSession(
  deps: StripeDeps,
  params: {
    organizationId: string;
    returnUrl: string;
  },
): Promise<{ url: string }> {
  const stripe = getStripeClient();

  const row = await deps.orgs.billingRow(params.organizationId);
  if (!row?.stripeCustomerId) {
    throw new StripeConfigError("This workspace doesn't have an active subscription yet");
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: row.stripeCustomerId,
    return_url: params.returnUrl,
  });
  assertStripePortalUrl(session.url);
  return { url: session.url };
}

/** Expected origin prefix for Stripe-hosted billing-portal session URLs. */
const STRIPE_PORTAL_ORIGIN = "https://billing.stripe.com/";

/** Defense-in-depth: the only realistic way a portal session url is non-
 *  Stripe is a compromised secret key (which is game-over for billing
 *  anyway), but the frontend follows this URL via window.location.href —
 *  refusing to forward a non-Stripe origin contains the blast radius if
 *  Stripe ever changes their URL shape or a bug surfaces in their SDK.
 *  Pulled out as a pure helper so it's unit-testable without mocking the
 *  Stripe SDK. */
export function assertStripePortalUrl(url: string): void {
  if (!url.startsWith(STRIPE_PORTAL_ORIGIN)) {
    throw new Error(`Stripe portal URL did not match the expected origin: ${url}`);
  }
}

/** Look up the org whose stripe_customer_id matches — used by webhook
 *  handlers to resolve a Stripe customer back to a local org. Returns null
 *  if no org is linked (rare: webhook fired before the create call returned). */
export async function findOrgByStripeCustomer(
  deps: StripeDeps,
  stripeCustomerId: string,
): Promise<{ id: string } | null> {
  return deps.orgs.findByStripeCustomerId(stripeCustomerId);
}

/** Best-effort closer for the webhook race: if the org has a Stripe
 *  customer but no locally-mirrored subscription yet, ask Stripe directly
 *  and persist what comes back. Closes the window between the moment
 *  `checkout.confirm()` resolves on the frontend (subscription created on
 *  Stripe's side) and the moment `customer.subscription.created` lands on
 *  our webhook handler. Returns the (possibly freshly-synced) summary.
 *
 *  Costs one Stripe API call when triggered. Safe to call on every
 *  /api/stripe/subscription read because it only fires when local state
 *  is incomplete — once the webhook has caught up, this is a no-op. */
export type OrgBillingSnapshot = {
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: Date | null;
  plan: Plan;
};

export interface BillingSubscriptionSnapshot {
  billing: OrgBillingSnapshot;
  state: Awaited<ReturnType<typeof readSubscriptionUiState>>;
  memberCount: number;
}

/** One billing read use case: reconcile the webhook race, retain the local
 * fallback, and gather provider state and seat facts. The presenter owns DTOs. */
export async function readBillingSubscriptionSnapshot(
  deps: StripeDeps,
  organizationId: string,
): Promise<BillingSubscriptionSnapshot> {
  const [memberCount, subscription] = await Promise.all([
    deps.orgs.countMembers(organizationId),
    (async () => {
      const billing = await ensureLocalSubscriptionMirror(deps, organizationId).catch(async (err) => {
        console.error("ensureLocalSubscriptionMirror failed", { organizationId, err });
        const [summary, plan] = await Promise.all([
          getOrgBillingSummary(deps, organizationId),
          getOrgPlan(deps, organizationId),
        ]);
        return { ...summary, plan };
      });
      const state = await readSubscriptionUiState(organizationId, billing.stripeSubscriptionId);
      return { billing, state };
    })(),
  ]);
  return { ...subscription, memberCount };
}

export async function ensureLocalSubscriptionMirror(
  deps: StripeDeps,
  organizationId: string,
): Promise<OrgBillingSnapshot> {
  const stripe = getStripeClient();
  const row = await deps.orgs.billingRow(organizationId);
  // Nothing to sync if there's no Stripe customer yet, or if the webhook
  // already filled in the subscription id.
  const snapshot = (values?: Partial<OrgBillingSnapshot>): OrgBillingSnapshot => ({
    stripeCustomerId: row?.stripeCustomerId ?? null,
    stripeSubscriptionId: row?.stripeSubscriptionId ?? null,
    subscriptionStatus: row?.subscriptionStatus ?? null,
    currentPeriodEnd: row?.currentPeriodEnd ?? null,
    plan: parsePlanMetadata(row?.metadata) ?? "team",
    ...values,
  });
  if (!row?.stripeCustomerId || row.stripeSubscriptionId) return snapshot();

  const list = await stripe.subscriptions.list({
    customer: row.stripeCustomerId,
    status: "all",
    // We expect at most one subscription per customer in our flow, but
    // an operator could create extras out-of-band in the Stripe dashboard.
    // Fetch a small window so the metadata filter below has something to
    // pick from instead of getting whichever sub Stripe surfaces first.
    limit: 10,
  });
  const subscription = pickOrgSubscription(list.data, organizationId);
  if (!subscription) return snapshot();
  await persistSubscriptionState(deps, organizationId, subscription, "billing.mirror");
  return snapshot({
    stripeSubscriptionId: subscription.id,
    subscriptionStatus: subscription.status,
    currentPeriodEnd: readCurrentPeriodEnd(subscription),
  });
}

/** The money-back-guarantee window in seconds. Subscriptions older than
 *  this when canceled don't get auto-refunded — the operator handles
 *  beyond-window refund requests manually if at all. Surfaced as a const
 *  so the value is testable and easy to tune. */
export const REFUND_WINDOW_SECONDS = 30 * 86400;

/** Pure: is `subscription` still within the money-back-guarantee window
 *  (default 30 days from subscription creation)? Exposed for unit testing
 *  the window logic without going through the live Stripe SDK. */
export function isWithinRefundWindow(
  subscription: { created?: number | null },
  nowEpochSeconds: number,
  windowSeconds: number = REFUND_WINDOW_SECONDS,
): boolean {
  if (!subscription.created) return false;
  return nowEpochSeconds - subscription.created <= windowSeconds;
}

type InvoicePaymentChargeRefs = {
  payment: {
    payment_intent?: string | { id?: string } | null;
    charge?: string | { id?: string } | null;
  };
};

type ResolvedInvoiceCharge = {
  id: string;
  amount: number;
  amountRefunded: number;
};

/** Resolve the Charge behind either modern PaymentIntent-backed or legacy
 * direct-charge InvoicePayments. Shared by refunds and billing history. */
async function resolveInvoicePaymentCharge(
  stripe: Stripe,
  payment: InvoicePaymentChargeRefs,
): Promise<ResolvedInvoiceCharge | null> {
  const piRef = payment.payment.payment_intent;
  const piId = typeof piRef === "string" ? piRef : piRef?.id;
  if (piId) {
    const intent = await stripe.paymentIntents.retrieve(piId, { expand: ["latest_charge"] });
    const charge = intent.latest_charge;
    if (charge && typeof charge !== "string") {
      return {
        id: charge.id,
        amount: charge.amount ?? 0,
        amountRefunded: charge.amount_refunded ?? 0,
      };
    }
  }

  const chargeRef = payment.payment.charge;
  const chargeId = typeof chargeRef === "string" ? chargeRef : chargeRef?.id;
  if (!chargeId) return null;
  const charge = await stripe.charges.retrieve(chargeId);
  return {
    id: charge.id,
    amount: charge.amount ?? 0,
    amountRefunded: charge.amount_refunded ?? 0,
  };
}

/** Refund every paid invoice on `subscriptionId`, excluding the
 *  non-refundable service-charge portion. Implements the "30-day money-
 *  back guarantee" advertised on /pricing and in the signup wizard:
 *  cancellation within 30 days of subscription creation → full refund of
 *  the plan portion; cancellation after the window → no auto-refund.
 *
 *  Idempotent at the per-charge level via Stripe idempotency keys, so the
 *  webhook handler can call this on BOTH `customer.subscription.updated`
 *  (when `cancel_at_period_end` first flips true) AND
 *  `customer.subscription.deleted` (catches immediate cancellations that
 *  skip the updated step) without risk of double-refund. Already-refunded
 *  amounts are subtracted so a manual operator refund doesn't get on top
 *  of ours. */
export async function refundSubscriptionOnCancellation(subscriptionId: string): Promise<void> {
  const stripe = getStripeClient();
  const serviceIds = allServiceChargePriceIds();

  // Fetch the subscription so we can apply the 30-day window. Doing this
  // up front (rather than passing the webhook payload through) means the
  // function is callable in isolation (e.g. operator triggers a manual
  // recovery) and always uses fresh Stripe state.
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const nowEpoch = Math.floor(Date.now() / 1000);
  if (!isWithinRefundWindow(subscription, nowEpoch)) {
    // Beyond the 30-day window: no auto-refund. Log so operators have a
    // signal when an outside-window cancellation goes through — they may
    // still want to honor a refund manually as a goodwill gesture.
    console.info("Cancellation outside 30-day refund window; no auto-refund issued", {
      subscription: subscriptionId,
      created: subscription.created,
      ageDays: subscription.created ? Math.floor((nowEpoch - subscription.created) / 86400) : null,
    });
    return;
  }

  // Walk the subscription's paid invoices. limit:100 is the API max — orgs
  // with >100 paid invoices on a single subscription are a non-issue for
  // our pricing tier; auto-pagination would add complexity for no real
  // benefit.
  const invoices = await stripe.invoices.list({
    subscription: subscriptionId,
    status: "paid",
    limit: 100,
  });

  for (const invoice of invoices.data) {
    // Compute desired refund = subscription portion = total paid minus
    // the service-charge line items.
    const serviceTotal = serviceChargeAmount(invoice, serviceIds);
    const desiredRefund = (invoice.amount_paid ?? 0) - serviceTotal;
    if (desiredRefund <= 0) {
      console.info("Skip refund: invoice has no refundable subscription portion", {
        invoice: invoice.id,
        amountPaid: invoice.amount_paid,
        serviceCharge: serviceTotal,
      });
      continue;
    }

    // Locate the underlying charge. In the pinned API version, the legacy
    // top-level `invoice.charge` field is gone — payments are nested under
    // `invoice.payments[].payment.payment_intent` (or a direct `.charge`
    // for the rare legacy non-PaymentIntent path). Walk InvoicePayments
    // for the invoice and find the one whose status is "paid".
    const payments = await stripe.invoicePayments.list({
      invoice: invoice.id,
      limit: 10,
    });
    const paid = payments.data.find((p) => p.status === "paid");
    if (!paid) {
      console.info("Skip refund: invoice has no paid InvoicePayment record", { invoice: invoice.id });
      continue;
    }

    let charge: ResolvedInvoiceCharge | null = null;
    try {
      charge = await resolveInvoicePaymentCharge(stripe, paid);
    } catch (err) {
      console.error("Failed to resolve charge for refund", { invoice: invoice.id, err });
      continue;
    }
    if (!charge) {
      console.info("Skip refund: couldn't resolve underlying charge for invoice", { invoice: invoice.id });
      continue;
    }

    // Cap by remaining refundable on the charge — operator may have
    // manually refunded some portion already; we never over-refund.
    const chargeRemaining = charge.amount - charge.amountRefunded;
    const refundAmount = Math.min(desiredRefund, chargeRemaining);
    if (refundAmount <= 0) {
      console.info("Skip refund: charge has no remaining refundable amount", {
        invoice: invoice.id,
        chargeId: charge.id,
        chargeAmount: charge.amount,
        chargeAmountRefunded: charge.amountRefunded,
      });
      continue;
    }

    const refund = await stripe.refunds.create(
      {
        charge: charge.id,
        amount: refundAmount,
        reason: "requested_by_customer",
        metadata: {
          reason: "satisfaction_guarantee",
          subscription_id: subscriptionId,
        },
      },
      {
        // Per-charge idempotency key: if this function is called twice for
        // the same subscription (updated → deleted webhook sequence, or
        // Stripe retry of a single event), the second call returns the
        // already-issued refund unchanged.
        idempotencyKey: `satisfaction-refund:${charge.id}`,
      },
    );
    console.info("Satisfaction-guarantee refund issued", {
      invoice: invoice.id,
      charge: charge.id,
      amount: refund.amount,
      refundId: refund.id,
    });
  }
}

/** Thrown when downgrade is attempted while the org has more than one
 *  member. Route handler converts to 409. */
export class TeamMembersBlockDowngradeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TeamMembersBlockDowngradeError";
  }
}

/** Thrown when a reactivation is attempted but there's nothing valid to
 *  reactivate (no customer / no prior plan). Route handler → 400. */
export class NoSubscriptionToReactivateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoSubscriptionToReactivateError";
  }
}

/** Public-safe shape of an invoice for rendering on the BillingCard's
 *  Transactions list. Excludes Stripe-internal identifiers (customer id,
 *  charge id) by design — same redaction policy as `getOrgBillingSummary`. */
export type OrgTransaction = {
  id: string;
  /** Invoice creation time, ISO 8601. */
  date: string;
  /** Amount paid by the customer, in the smallest currency unit (cents). */
  amountPaid: number;
  /** Amount refunded back to the customer (sums all refunds on the
   *  invoice's payments). */
  amountRefunded: number;
  currency: string;
  status: string;
  description: string;
  /** Customer-facing Stripe-hosted invoice URL. No auth required — Stripe
   *  identifies the invoice via an opaque token in the URL itself. Safe
   *  to email or display. */
  hostedInvoiceUrl: string | null;
  /** Direct PDF download for the invoice, also Stripe-hosted. */
  invoicePdfUrl: string | null;
};

export type PlanChangeResult = {
  plan: Plan;
  immediateInvoice: boolean;
  scheduledDowngrade: boolean;
  effectiveAt: string | null;
  invoiceId: string | null;
  paymentStatus: "paid" | "open" | "requires_action" | "requires_payment_method" | "unknown";
  paymentActionRequired: boolean;
};

function readPlanChangePaymentStatus(
  invoice: Stripe.Subscription["latest_invoice"] | undefined,
): Pick<PlanChangeResult, "invoiceId" | "paymentStatus" | "paymentActionRequired"> {
  if (!invoice || typeof invoice === "string") {
    return { invoiceId: null, paymentStatus: "unknown", paymentActionRequired: false };
  }
  const invoiceId = invoice.id ?? null;
  if (invoice.status === "paid") {
    return { invoiceId, paymentStatus: "paid", paymentActionRequired: false };
  }

  const inv = invoice as Stripe.Invoice & {
    payment_intent?: string | Stripe.PaymentIntent | null;
    payments?: {
      data?: Array<{
        payment?: {
          payment_intent?: string | Stripe.PaymentIntent | null;
        };
      }>;
    };
  };
  const directPi = inv.payment_intent;
  const paymentPi = inv.payments?.data?.[0]?.payment?.payment_intent;
  const pi = typeof directPi === "object" && directPi ? directPi :
    typeof paymentPi === "object" && paymentPi ? paymentPi :
    null;
  if (pi?.status === "requires_action" || pi?.status === "requires_confirmation") {
    return { invoiceId, paymentStatus: "requires_action", paymentActionRequired: true };
  }
  if (pi?.status === "requires_payment_method") {
    return { invoiceId, paymentStatus: "requires_payment_method", paymentActionRequired: true };
  }
  if (invoice.status === "open") {
    return { invoiceId, paymentStatus: "open", paymentActionRequired: true };
  }
  return { invoiceId, paymentStatus: "unknown", paymentActionRequired: false };
}

function subscriptionItemsForSchedule(
  subscription: Stripe.Subscription,
): Array<{ price: string; quantity?: number }> {
  return (subscription.items?.data ?? [])
    .map((item) => {
      const price = item.price?.id;
      if (!price) return null;
      return {
        price,
        ...(typeof item.quantity === "number" ? { quantity: item.quantity } : {}),
      };
    })
    .filter((item): item is { price: string; quantity?: number } => item !== null);
}

function schedulePhaseItemsForUpdate(
  phase: Stripe.SubscriptionSchedule.Phase,
): Array<{ price: string; quantity?: number }> {
  return (phase.items ?? [])
    .map((item) => {
      const price = item.price;
      const priceId = typeof price === "string" ? price : price?.id;
      if (!priceId) return null;
      return {
        price: priceId,
        ...(typeof item.quantity === "number" ? { quantity: item.quantity } : {}),
      };
    })
    .filter((item): item is { price: string; quantity?: number } => item !== null);
}

function futureSchedulePhasesForUpdate(
  schedule: Stripe.SubscriptionSchedule,
  afterEpochSeconds: number,
): Array<{ start_date: number; end_date?: number; items: Array<{ price: string; quantity?: number }> }> {
  return (schedule.phases ?? [])
    .map((phase) => {
      const startDate = phase.start_date;
      if (typeof startDate !== "number" || startDate <= afterEpochSeconds) return null;
      const items = schedulePhaseItemsForUpdate(phase);
      if (items.length === 0) return null;
      return {
        start_date: startDate,
        ...(typeof phase.end_date === "number" ? { end_date: phase.end_date } : {}),
        items,
      };
    })
    .filter((phase): phase is { start_date: number; end_date?: number; items: Array<{ price: string; quantity?: number }> } => phase !== null)
    .sort((a, b) => a.start_date - b.start_date);
}

/** Swap the plan tier on the org's active subscription in place. Used
 *  by the in-app upgrade / downgrade buttons on `/billing`. Upgrades
 *  invoice immediately; downgrades are scheduled for the next billing
 *  cycle so Team entitlements remain active through the paid period.
 *  Downgrade is
 *  gated by `TeamMembersBlockDowngradeError` (route handler → 409).
 *
 *  This DOESN'T touch the cancel-at-period-end flag — if the user has
 *  scheduled cancellation, the plan change applies but cancellation
 *  proceeds as planned. (To reactivate AND change plan, use
 *  `reactivateSubscription` first.) */
export async function changeSubscriptionPlan(
  deps: StripeDeps & { orgTx?: OrgUnitOfWork },
  params: {
    organizationId: string;
    newPlan: Plan;
  },
): Promise<PlanChangeResult> {
  const stripe = getStripeClient();

  // Downgrade gate enforced at the service boundary so non-HTTP callers
  // (admin scripts, internal automation) can't bypass it. The route
  // handler catches `TeamMembersBlockDowngradeError` and maps to 409.
  if (params.newPlan === "individual") {
    const memberCount = await deps.orgs.countMembers(params.organizationId);
    if (membersBlockIndividual(memberCount)) {
      throw new TeamMembersBlockDowngradeError(MEMBERS_BLOCK_INDIVIDUAL);
    }
  }

  const row = await deps.orgs.billingRow(params.organizationId);
  if (!row?.stripeSubscriptionId) {
    throw new NoSubscriptionToReactivateError(
      "This workspace has no active subscription to change.",
    );
  }

  const observedAt = Date.now();
  const subscription = await stripe.subscriptions.retrieve(row.stripeSubscriptionId);
  const { planItemId, surchargeItemId, currentPlan } = classifySubscriptionItems(
    subscription,
    allServiceChargePriceIds(),
  );
  // Entitlements are local and payment-confirmed. Stripe mutates the
  // subscription item to Team even when an allow_incomplete upgrade invoice
  // is unpaid, so retry/payment gating must not trust the Stripe item as the
  // current paid plan.
  const localEntitlementPlan = parsePlanMetadata(row.metadata) ?? "team";
  const isUpgrade = localEntitlementPlan === "individual" && params.newPlan === "team";
  const isDowngrade = localEntitlementPlan === "team" && params.newPlan === "individual";
  const perSeat = isPerPerson(subscription);
  if (perSeat && (!planItemId || !surchargeItemId || subscription.items.has_more || subscription.items.data.length !== 2)) {
    throw new StripeConfigError("Unexpected per-person billing items");
  }
  const targetItems = perSeat
    ? await perPersonLineItems(params.newPlan)
    : planLineItems(params.newPlan, 1, true);
  const newPlanPriceId = targetItems[0]!.price;
  const newSurchargePriceId = targetItems[1]?.price;

  if (isDowngrade) {
    const currentPeriodEnd = readCurrentPeriodEndEpoch(subscription);
    if (!currentPeriodEnd) {
      throw new Error("Couldn't determine the current billing period end for downgrade scheduling.");
    }
    const scheduleId = readSubscriptionScheduleId(subscription);
    const guard = perSeat ? `preparing:${Date.now() + 600_000}:${crypto.randomUUID()}` : null;
    let createdSchedule: string | undefined;
    if (guard) {
      const previous = downgradeGuard(row.metadata);
      const abandoned = expiredPreparation(previous, observedAt) && currentPlan === "team" &&
        (!scheduleId || !(await readPendingDowngradeFromStripe(stripe, subscription, { strict: true })).scheduledDowngrade);
      await setDowngradeGuard(deps.orgTx, params.organizationId, subscription.id, guard, abandoned ? previous : undefined);
    }
    try {
      const schedule = scheduleId
        ? await stripe.subscriptionSchedules.retrieve(scheduleId)
        : await stripe.subscriptionSchedules.create({ from_subscription: row.stripeSubscriptionId });
      if (!scheduleId) createdSchedule = schedule.id;
      const currentPhaseStart = readScheduleCurrentPhaseStart(schedule);
      if (!currentPhaseStart) {
        throw new Error("Couldn't determine the current subscription schedule phase start for downgrade scheduling.");
      }
      const currentItems = subscriptionItemsForSchedule(subscription);
      if (currentItems.length === 0) {
        throw new Error("Couldn't determine the current subscription items for downgrade scheduling.");
      }
      // A removal may still be queued. Pin both items to the one remaining
      // member before the schedule takes ownership of these quantities.
      if (perSeat) {
        for (const item of currentItems) item.quantity = 1;
      }
      const preservedFuturePhases = futureSchedulePhasesForUpdate(schedule, currentPeriodEnd);
      const downgradePhase = {
        start_date: currentPeriodEnd,
        ...(preservedFuturePhases[0]?.start_date ? { end_date: preservedFuturePhases[0].start_date } : {}),
        items: targetItems,
      };
      await stripe.subscriptionSchedules.update(schedule.id, {
        end_behavior: "release",
        phases: [
          {
            start_date: currentPhaseStart,
            end_date: currentPeriodEnd,
            items: currentItems,
          },
          downgradePhase,
          ...preservedFuturePhases,
        ],
      });
    } catch (error) {
      if (guard) {
        // A leftover schedule prevents seat reconciliation. Only release
        // schedules created by this attempt, keeping joins paused on failure.
        const rollback = createdSchedule ? `rollback:${createdSchedule}` : guard;
        if (createdSchedule) {
          await setDowngradeGuard(deps.orgTx, params.organizationId, subscription.id, rollback, guard);
          await stripe.subscriptionSchedules.release(createdSchedule);
        }
        await setDowngradeGuard(deps.orgTx, params.organizationId, subscription.id, null, rollback);
      }
      throw error;
    }
    await persistSubscriptionState(deps, params.organizationId, subscription, "billing.change-plan");
    return {
      plan: params.newPlan,
      immediateInvoice: false,
      scheduledDowngrade: true,
      effectiveAt: new Date(currentPeriodEnd * 1000).toISOString(),
      invoiceId: null,
      paymentStatus: "unknown",
      paymentActionRequired: false,
    };
  }

  // Build the items[] payload. Stripe accepts a mix of updates (with
  // `id`), deletions (`{ id, deleted: true }`), and additions (no `id`).
  const items: Array<{ id?: string; price?: string; deleted?: boolean; quantity?: number }> = [];
  if (planItemId) {
    items.push({ id: planItemId, price: newPlanPriceId });
  } else {
    // Subscription somehow has no plan item — defensive add. Shouldn't
    // happen in practice because every plan-tier subscription includes
    // a plan-priced item.
    items.push({ price: newPlanPriceId });
  }
  if (surchargeItemId && newSurchargePriceId) {
    // Swap the existing surcharge item to the new plan's surcharge price.
    items.push({ id: surchargeItemId, price: newSurchargePriceId });
  } else if (surchargeItemId && !newSurchargePriceId) {
    // New plan has no surcharge configured — remove the existing surcharge item.
    items.push({ id: surchargeItemId, deleted: true });
  } else if (!surchargeItemId && newSurchargePriceId) {
    // No surcharge before, but the new plan has one — add it.
    items.push({ price: newSurchargePriceId });
  }

  if (perSeat) {
    const quantity = params.newPlan === "team" ? Math.max(1, await deps.orgs.countMembers(params.organizationId)) : 1;
    for (const item of items) if (!item.deleted) item.quantity = quantity;
  }
  const updated = await stripe.subscriptions.update(row.stripeSubscriptionId, {
    items,
    proration_behavior: isUpgrade ? "always_invoice" : "create_prorations",
    ...(isUpgrade ? {
      payment_behavior: "allow_incomplete",
      expand: ["latest_invoice.payments"],
    } : {}),
  });
  await persistSubscriptionState(deps, params.organizationId, updated, "billing.change-plan");
  const payment = isUpgrade
    ? readPlanChangePaymentStatus(updated.latest_invoice)
    : { invoiceId: null, paymentStatus: "unknown" as const, paymentActionRequired: false };
  return {
    plan: params.newPlan,
    immediateInvoice: isUpgrade,
    scheduledDowngrade: false,
    effectiveAt: null,
    ...payment,
  };
}

/** Reactivate a previously-canceled subscription.
 *
 *   In-place (sub still alive, scheduled-cancel): when the subscription
 *   has `cancel_at_period_end: true` and Stripe hasn't reaped it yet,
 *   flip the flag back to false. No new charge — the user keeps the
 *   billing cycle they already paid for.
 *
 *   Fully canceled: signal `requiresCheckout: true` so the caller routes
 *   the user back through the signup checkout. We do NOT try to create a
 *   fresh subscription on the existing customer's stored payment method:
 *   Stripe detaches the default payment method when a subscription is
 *   canceled (unless an unusual `invoice_settings.default_payment_method`
 *   is set), so re-using it succeeds ~never in practice and we'd just
 *   degrade to the checkout fallback anyway. Routing straight to checkout
 *   collects a fresh card and keeps the path predictable. */
export async function reactivateSubscription(
  deps: StripeDeps,
  params: {
    organizationId: string;
  },
  options: { diagnostic?: BillingMutationDiagnostic } = {},
): Promise<{ requiresCheckout: boolean }> {
  const stripe = getStripeClient();
  const row = await deps.orgs.billingRow(params.organizationId);
  if (!row?.stripeCustomerId) {
    throw new NoSubscriptionToReactivateError(
      "This workspace doesn't have a Stripe customer yet. Start a subscription first.",
    );
  }

  if (row.stripeSubscriptionId) {
    try {
      const sub = await stripe.subscriptions.retrieve(row.stripeSubscriptionId);
      if (sub.status !== "canceled" && sub.cancel_at_period_end) {
        const updated = await stripe.subscriptions.update(row.stripeSubscriptionId, {
          cancel_at_period_end: false,
        });
        await persistSubscriptionState(deps, params.organizationId, updated, "billing.reactivate");
        return { requiresCheckout: false };
      }
      if (sub.status !== "canceled") {
        // Already live and not scheduled to cancel — nothing to do.
        return { requiresCheckout: false };
      }
      // Fully canceled — fall through to the checkout route.
    } catch (err) {
      if (options.diagnostic) options.diagnostic("BILLING_REACTIVATION_UNCERTAIN");
      else console.error("subscriptions.retrieve failed during reactivation; routing to checkout", { err });
    }
  }

  return { requiresCheckout: true };
}

/** Recent transactions (invoices) for the org's Stripe customer. Surfaced
 *  on `/billing` so the owner sees what was charged, when, and can click
 *  through to the Stripe-hosted invoice for details. Returns at most 20
 *  invoices, most recent first — enough for a typical-tenure customer's
 *  full history without paginating. */
export async function listOrgTransactions(
  deps: StripeDeps,
  organizationId: string,
): Promise<OrgTransaction[]> {
  const row = await deps.orgs.billingRow(organizationId);
  if (!row?.stripeCustomerId) return [];

  const stripe = getStripeClient();
  const invoices = await stripe.invoices.list({
    customer: row.stripeCustomerId,
    limit: 20,
    // Expand the per-invoice payments list so we can roll up refund
    // totals without N additional round-trips.
    expand: ["data.payments"],
  });

  // For invoices with refunds, the customer-visible refund total isn't on
  // the Invoice object itself — it's on each Charge attached to each
  // InvoicePayment. Fetch lazily only when an invoice's amount_paid is
  // greater than zero (skip $0 invoices). Cap at 5 paid invoices to
  // refund-resolve per page to bound the total round-trip cost.
  const refundLookupIds = new Set(
    invoices.data
      .filter((invoice) => (invoice.amount_paid ?? 0) > 0)
      .slice(0, 5)
      .map((invoice) => invoice.id),
  );
  return Promise.all(invoices.data.map(async (inv): Promise<OrgTransaction> => {
    let amountRefunded = 0;
    if (refundLookupIds.has(inv.id)) {
      try {
        const charges = await Promise.all(
          (inv.payments?.data ?? [])
            .filter((payment) => payment.status === "paid")
            .map((payment) => resolveInvoicePaymentCharge(stripe, payment)),
        );
        amountRefunded = charges.reduce(
          (total, charge) => total + (charge?.amountRefunded ?? 0),
          0,
        );
      } catch (err) {
        // Refund-amount lookup failure shouldn't blank out the row —
        // surface the invoice without the refund column populated.
        console.error("Refund-amount lookup failed for invoice", { invoice: inv.id, err });
      }
    }
    return {
      id: inv.id ?? "",
      date: new Date((inv.created ?? 0) * 1000).toISOString(),
      amountPaid: inv.amount_paid ?? 0,
      amountRefunded,
      currency: inv.currency ?? "usd",
      status: inv.status ?? "unknown",
      description: inv.description ?? (inv.number ? `Invoice ${inv.number}` : "Invoice"),
      hostedInvoiceUrl: inv.hosted_invoice_url ?? null,
      invoicePdfUrl: inv.invoice_pdf ?? null,
    };
  }));
}

/** Re-read a subscription's current local snapshot. Convenience for the
 *  billing UI route. */
export async function getOrgBillingSummary(
  deps: StripeDeps,
  organizationId: string,
): Promise<{
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: Date | null;
}> {
  const row = await deps.orgs.billingRow(organizationId);
  if (!row) {
    return {
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      subscriptionStatus: null,
      currentPeriodEnd: null,
    };
  }
  // Project only the billing-mirror columns — the row also carries
  // `metadata`, which isn't part of this summary's contract.
  return {
    stripeCustomerId: row.stripeCustomerId,
    stripeSubscriptionId: row.stripeSubscriptionId,
    subscriptionStatus: row.subscriptionStatus,
    currentPeriodEnd: row.currentPeriodEnd,
  };
}

/** Stripe subscription statuses that should block file writes. The set is
 *  deliberately narrow:
 *   - `incomplete_expired`, `canceled`, `unpaid` → terminal failure states,
 *     no pending recovery on Stripe's side; block.
 *   - `past_due` → Stripe is still retrying the invoice. Block writes so
 *     the customer notices, but don't burn the data (reads still work).
 *  Everything else — `active`, `trialing`, `incomplete` (first invoice
 *  pending payment), `paused` — is treated as in-good-standing. `null`
 *  status (no subscription) is also allowed, because legacy orgs and
 *  self-hosted installs without Stripe must keep working. */
export const BLOCKING_SUBSCRIPTION_STATUSES = new Set<string>([
  "incomplete_expired",
  "canceled",
  "unpaid",
  "past_due",
]);

/** Returns true if `organizationId`'s current subscription status forbids
 *  writes. Always returns false when Stripe isn't enabled — we never gate
 *  an unconfigured deployment behind billing. */
export async function isOrgWriteBlockedByBilling(
  deps: StripeDeps,
  organizationId: string,
): Promise<{
  blocked: boolean;
  reason: string | null;
}> {
  if (!isStripeEnabled()) return { blocked: false, reason: null };
  const summary = await getOrgBillingSummary(deps, organizationId);
  // No customer at all → either pre-Stripe legacy org or a workspace that
  // hasn't run through checkout yet. We let those continue to operate;
  // forcing-checkout would lock existing users out and is a policy
  // decision the operator should make explicitly (not a default).
  if (!summary.stripeCustomerId) return { blocked: false, reason: null };
  if (!summary.subscriptionStatus) return { blocked: false, reason: null };
  if (BLOCKING_SUBSCRIPTION_STATUSES.has(summary.subscriptionStatus)) {
    return {
      blocked: true,
      reason: `Workspace subscription is ${summary.subscriptionStatus}. Update billing to continue making changes.`,
    };
  }
  return { blocked: false, reason: null };
}

/** Pure subscription-state check: given a billing snapshot, return
 *  true iff the org needs an active subscription to pass the signIn
 *  gate. No Stripe-enabled check here — that's the caller's job, so
 *  this stays usable from contexts where Stripe-enabled state was
 *  already verified (e.g. the subscription-required hook walking a
 *  JOIN result row-by-row, where calling `isStripeEnabled()` per row
 *  would be wasted work).
 *
 *  Treated as "requires subscription":
 *    - missing customer (org never started checkout)
 *    - missing status (customer exists but no subscription yet)
 *    - status in BLOCKING_SUBSCRIPTION_STATUSES (canceled, unpaid, etc.)
 *
 *  Treated as in-good-standing (returns false):
 *    - active, trialing, incomplete (first invoice pending), paused. */
export function orgBillingRequiresSubscription(billing: {
  stripeCustomerId: string | null;
  subscriptionStatus: string | null;
}): boolean {
  if (!billing.stripeCustomerId) return true;
  if (!billing.subscriptionStatus) return true;
  if (BLOCKING_SUBSCRIPTION_STATUSES.has(billing.subscriptionStatus)) return true;
  return false;
}

/** Strict variant of `isOrgWriteBlockedByBilling` for the signIn gate
 *  — single-org check by id.
 *
 *  Returns true when Stripe is enabled AND the org has no live
 *  subscription. Returns false when Stripe isn't configured (self-
 *  hosted) or the org has an in-good-standing subscription.
 *
 *  Used by the request auth macro as a defense-in-depth check for each
 *  protected request. The subscription-required Better Auth hook uses
 *  `orgBillingRequiresSubscription` directly on each JOIN row, so both
 *  paths share the same in-memory status rule. */
export async function requiresSubscription(
  deps: StripeDeps,
  organizationId: string,
): Promise<boolean> {
  if (!isStripeEnabled()) return false;
  const summary = await getOrgBillingSummary(deps, organizationId);
  return orgBillingRequiresSubscription(summary);
}

/** Best-effort sync of `metadata.plan` so the existing plan-gate logic
 *  ([[plan-gate]]) doesn't drift from what Stripe says is active. Failures
 *  here don't fail the parent operation — the gate defaults to "team",
 *  which is the permissive option.
 *
 *  Read-modify-write runs inside a transaction so two webhooks landing for
 *  the same org concurrently can't lose updates to OTHER metadata keys.
 *  (The plan value itself converges — both writers set the same plan
 *  inferred from the same Stripe state — but unrelated keys we may add
 *  later would race without the transaction.) */
export async function syncPlanMetadata(
  deps: { orgTx: OrgUnitOfWork },
  organizationId: string,
  plan: Plan,
  perSeat?: boolean,
): Promise<void> {
  await deps.orgTx.run(async ({ orgs }) => {
    const row = await orgs.lockBillingRow(organizationId);
    if (row) await orgs.setMetadata(organizationId, mergePlanMetadata(row.metadata, plan, perSeat));
  });
}

// ---------------------------------------------------------------------------
// Schedule / cancellation-shape helpers — moved down from the route layer
// (they operate purely on Stripe payload shapes; the account and webhook
// route siblings both consume them).
// ---------------------------------------------------------------------------

function schedulePhaseStart(phase: unknown): number | null {
  const start = (phase as { start_date?: unknown } | null | undefined)?.start_date;
  return typeof start === "number" ? start : null;
}

function schedulePhaseContainsPlan(phase: unknown, plan: Plan): boolean {
  const items = (phase as { items?: unknown[] } | null | undefined)?.items;
  if (!Array.isArray(items)) return false;
  return items.some((item) => {
    const price = (item as { price?: string | { id?: string } | null }).price;
    const priceId = typeof price === "string" ? price : price?.id;
    return planForPriceId(priceId) === plan;
  });
}

export function subscriptionCancelsAtPeriodEnd(subscription: Stripe.Subscription): boolean {
  if (subscription.cancel_at_period_end === true) return true;
  if (typeof subscription.cancel_at !== "number") return false;
  const currentPeriodEnd = readCurrentPeriodEndEpoch(subscription);
  return currentPeriodEnd !== null && subscription.cancel_at === currentPeriodEnd;
}

export class StripeScheduleLookupError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = "StripeScheduleLookupError";
    this.cause = options?.cause;
  }
}

export async function readPendingDowngradeFromStripe(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  opts: { strict?: boolean; diagnostic?: BillingMutationDiagnostic } = {},
): Promise<{ scheduledDowngrade: boolean; effectiveAt: string | null }> {
  const scheduleId = readSubscriptionScheduleId(subscription);
  if (!scheduleId) return { scheduledDowngrade: false, effectiveAt: null };

  try {
    const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
    const phases = schedule.phases ?? [];
    const currentEnd = (schedule.current_phase as { end_date?: number } | null | undefined)?.end_date;
    const nextPhase = phases.find((phase) => {
      const start = schedulePhaseStart(phase);
      return (
        typeof currentEnd === "number" &&
        start === currentEnd &&
        schedulePhaseContainsPlan(phase, "individual")
      );
    });
    const effectiveStart = schedulePhaseStart(nextPhase);
    return effectiveStart
      ? { scheduledDowngrade: true, effectiveAt: new Date(effectiveStart * 1000).toISOString() }
      : { scheduledDowngrade: false, effectiveAt: null };
  } catch (err) {
    if (opts.diagnostic) opts.diagnostic("BILLING_SCHEDULE_LOOKUP_FAILED");
    else console.error("subscriptionSchedules.retrieve for pending downgrade failed", {
      subscriptionId: subscription.id,
      scheduleId,
      err,
    });
    if (opts.strict) {
      throw new StripeScheduleLookupError("Couldn't verify the scheduled downgrade with Stripe. Please try again.", {
        cause: err,
      });
    }
    return { scheduledDowngrade: false, effectiveAt: null };
  }
}

/** Stripe-derived subscription flags the BillingCard renders on
 *  GET /api/stripe/subscription: end-of-period cancellation ("Canceling
 *  on <date>" after an in-app Cancel) and a pending Team → Individual
 *  downgrade. Neither is stored locally — the only writer is Stripe and
 *  the only reader is that endpoint, so a round-trip on read is the
 *  simplest, lowest-coordination implementation. Never throws: a Stripe
 *  hiccup falls back to the conservative "not canceling" so the UI shows
 *  the Cancel button rather than the wrong state. */
export async function readSubscriptionUiState(
  organizationId: string,
  subscriptionId: string | null,
): Promise<{ cancelAtPeriodEnd: boolean; scheduledDowngrade: boolean; effectiveAt: string | null }> {
  if (!subscriptionId) {
    return { cancelAtPeriodEnd: false, scheduledDowngrade: false, effectiveAt: null };
  }
  try {
    const stripe = getStripeClient();
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    const pending = await readPendingDowngradeFromStripe(stripe, sub);
    return {
      cancelAtPeriodEnd: subscriptionCancelsAtPeriodEnd(sub),
      scheduledDowngrade: pending.scheduledDowngrade,
      effectiveAt: pending.effectiveAt,
    };
  } catch (err) {
    console.error("subscriptions.retrieve for cancelAtPeriodEnd failed", { organizationId, err });
    return { cancelAtPeriodEnd: false, scheduledDowngrade: false, effectiveAt: null };
  }
}

function downgradeGuard(metadata: string | null): string | undefined {
  if (!metadata) return;
  try {
    const guard = JSON.parse(metadata)?.seatDowngrade;
    if (typeof guard === "string") return guard;
  } catch {
    // Malformed metadata is never authority for schedule recovery.
  }
}

function expiredPreparation(guard: string | undefined, observedAt: number): boolean {
  const expiry = guard?.match(/^preparing:(\d+):[a-f0-9-]+$/)?.[1];
  return Boolean(expiry && Number(expiry) <= observedAt);
}

/** A join cannot fit on the next Individual invoice. Check under the same
 *  row lock as both invitation acceptors, with Stripe outside the transaction. */
async function setDowngradeGuard(
  tx: OrgUnitOfWork | undefined, organizationId: string, subscriptionId: string,
  guard: string | null, expected?: string,
): Promise<void> {
  if (!tx) throw new Error("Missing organization transaction for per-seat billing");
  await tx.run(async ({ orgs }) => {
    const row = await orgs.lockBillingRow(organizationId);
    if (!row || row.stripeSubscriptionId !== subscriptionId) throw new Error("Subscription changed");
    const metadata = JSON.parse(mergePlanMetadata(row.metadata, parsePlanMetadata(row.metadata) ?? "team", true));
    if (expected && metadata.seatDowngrade !== expected) {
      if (guard) throw new Error("Downgrade attempt changed");
      return;
    }
    if (guard?.startsWith("releasing:") || guard?.startsWith("rollback:")) {
      metadata.seatDowngrade = guard;
    } else if (guard) {
      if (membersBlockIndividual(await orgs.countMembers(organizationId))) {
        throw new TeamMembersBlockDowngradeError(MEMBERS_BLOCK_INDIVIDUAL);
      }
      if (metadata.seatDowngrade && !expected) throw new Error("Downgrade already scheduled");
      metadata.seatDowngrade = guard;
    } else {
      delete metadata.seatDowngrade;
    }
    await orgs.setMetadata(organizationId, JSON.stringify(metadata));
  });
}

export type CancelScheduledDowngradeResult =
  | { ok: true }
  | { ok: false; reason: "no-subscription" | "no-scheduled-downgrade" };

/** Release the subscription schedule carrying a pending Team → Individual
 *  downgrade, then notify the caller (fire-and-forget email) and audit.
 *  Precondition misses come back as a result union for the controller to
 *  map; `StripeScheduleLookupError` (schedule unreadable — retryable,
 *  mapped to 502 centrally) and raw Stripe errors propagate. The schedule
 *  lookup is `strict` so an unverifiable schedule is never released. */
export async function cancelScheduledDowngrade(
  deps: StripeDeps & { orgTx?: OrgUnitOfWork },
  ctx: Pick<RequestContext, "organizationId" | "user" | "audit">,
  options: { diagnostic?: BillingMutationDiagnostic } = {},
): Promise<CancelScheduledDowngradeResult> {
  const summary = await deps.orgs.billingRow(ctx.organizationId);
  if (!summary?.stripeSubscriptionId) {
    return { ok: false, reason: "no-subscription" };
  }
  const stripe = getStripeClient();
  const observedAt = Date.now();
  const sub = await stripe.subscriptions.retrieve(summary.stripeSubscriptionId);
  const scheduleId = readSubscriptionScheduleId(sub);
  const guard = isPerPerson(sub) && planFromSubscription(sub) === "team" ? downgradeGuard(summary.metadata) : undefined;
  if (!scheduleId) {
    // Recover a completed release or an abandoned preparation only after
    // the live subscription confirms there is no schedule to cancel.
    if (guard && (guard.startsWith("releasing:") || guard.startsWith("rollback:") || expiredPreparation(guard, observedAt))) {
      await setDowngradeGuard(deps.orgTx, ctx.organizationId, sub.id, null, guard);
      return { ok: true };
    }
    return { ok: false, reason: "no-scheduled-downgrade" };
  }
  const pending = await readPendingDowngradeFromStripe(stripe, sub, { strict: true, diagnostic: options.diagnostic });
  if (!pending.scheduledDowngrade) {
    if (guard === `rollback:${scheduleId}`) {
      await stripe.subscriptionSchedules.release(scheduleId);
      await setDowngradeGuard(deps.orgTx, ctx.organizationId, sub.id, null, guard);
      return { ok: true };
    }
    return { ok: false, reason: "no-scheduled-downgrade" };
  }
  const release = isPerPerson(sub) ? `releasing:${scheduleId}` : null;
  if (release) await setDowngradeGuard(deps.orgTx, ctx.organizationId, sub.id, release);
  await stripe.subscriptionSchedules.release(scheduleId);
  if (release) await setDowngradeGuard(deps.orgTx, ctx.organizationId, sub.id, null, release);
  if (ctx.user.email && pending.effectiveAt) {
    const notification = sendDowngradeCancelledEmail({
      to: ctx.user.email,
      effectiveAt: pending.effectiveAt,
    }, options.diagnostic);
    if (options.diagnostic) observeBillingNotification(notification, options.diagnostic, "BILLING_DOWNGRADE_CANCEL_EMAIL_FAILED");
    else void notification;
  }
  void ctx.audit({
    action: AUDIT_ACTIONS.BillingPlanChange,
    targetType: "subscription",
    targetId: scheduleId,
    metadata: {
      plan: "team",
      viaStripe: true,
      canceledScheduledDowngrade: true,
      priorEffectiveAt: pending.effectiveAt,
    },
  });
  return { ok: true };
}
