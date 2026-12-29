import type Stripe from "stripe";
import { mergePlanMetadata, MEMBERS_BLOCK_INDIVIDUAL, type Plan } from "./organization-plan.service";
import { sendPaymentReceiptEmail } from "./billing-email.service";
import type { StripeDeps } from "./billing-ports";
import {
  getStripeClient,
  isPerPerson,
  PER_PERSON_PRICING,
  perPersonLineItems,
  readCurrentPeriodEnd,
  resolveStripeCustomerForEmail,
  SIGNUP_FLOW_METADATA_KEY,
  SIGNUP_FLOW_NEW_VALUE,
} from "./stripe-shared.service";
import { persistSubscriptionState } from "./stripe-subscription.service";

/** Thrown when a caller tries to start a new Checkout Session for an org
 *  that already has a live subscription. The route handler surfaces this
 *  as a 409 so the frontend can route the user to the Customer Portal
 *  instead of double-charging them. */
export class AlreadySubscribedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AlreadySubscribedError";
  }
}

/** Subscription statuses that should block starting a *new* Checkout
 *  Session — i.e. statuses where Stripe still considers the subscription
 *  alive in some form (active, paused, retrying, etc). Terminal statuses
 *  (`canceled`, `incomplete_expired`) are intentionally absent: if the
 *  prior sub is dead, a fresh checkout is the right thing to do. */
const LIVE_SUBSCRIPTION_STATUSES = new Set<string>([
  "active",
  "trialing",
  "past_due",
  "incomplete",
  "paused",
  "unpaid",
]);

/** Statuses that should block the deferred-account *attach* path
 *  (`attachSignupCheckoutToOrg`). Strictly narrower than
 *  `LIVE_SUBSCRIPTION_STATUSES`: `incomplete` is intentionally EXCLUDED.
 *
 *  Why: `incomplete` means Stripe created the subscription but the
 *  first invoice has not been paid yet (typical when the customer's
 *  card is declined on the immediate first charge). The user would
 *  reasonably retry the wizard with a different card, producing a NEW
 *  paid sub. If attach refused, they'd be stuck — the in-app Cancel
 *  button doesn't surface for incomplete subs they never finished
 *  paying for. Allowing attach to replace it is the right outcome
 *  (the old `incomplete` sub auto-transitions to `incomplete_expired`
 *  on Stripe's side within 24h, costing the user nothing). */
export const ATTACH_BLOCKING_STATUSES = new Set<string>([
  "active",
  "trialing",
  "past_due",
  "paused",
  "unpaid",
]);

/** Lazy: create the Stripe customer for `organizationId` if one doesn't
 *  exist yet, otherwise return the existing customer id. The DB row is the
 *  source of truth — Stripe is allowed to outlive a stale local row, but
 *  the local row never points at a stripe id that doesn't exist (we always
 *  refresh on first call). */
export async function ensureCustomerForOrg(
  deps: StripeDeps,
  params: {
    organizationId: string;
    email: string;
    name: string;
  },
): Promise<string> {
  const stripe = getStripeClient();

  const row = await deps.orgs.billingRow(params.organizationId);

  if (row?.stripeCustomerId) {
    return row.stripeCustomerId;
  }

  // Idempotency key defends against the TOCTOU race in this function: two
  // concurrent callers (e.g., React StrictMode double-mount of PaymentStep
  // in dev, or a user mashing Back/Continue between steps 3 and 4) both
  // read `stripeCustomerId === null` and would otherwise both call
  // `customers.create`, producing two Stripe customers — one populated +
  // subscribed, one orphaned-empty. Stripe dedupes any request with the
  // same idempotency key for 24h, so both racers get the SAME customer.id
  // back, both DB writes store the same value, and the dashboard stays
  // clean. The key is org-scoped because every org gets exactly one
  // long-lived Stripe customer.
  const customer = await stripe.customers.create(
    {
      email: params.email,
      name: params.name,
      metadata: { organizationId: params.organizationId },
    },
    {
      idempotencyKey: `customer-create:${params.organizationId}`,
    },
  );

  await deps.orgs.setStripeCustomerId(params.organizationId, customer.id, "checkout.customer");

  return customer.id;
}

/** Create a Stripe Checkout Session in subscription mode for the signup
 *  flow. Stripe handles customer ↔ subscription creation and payment-
 *  method attach atomically — we no longer maintain that orchestration
 *  ourselves. The session is created with the SDK's "elements" UI mode
 *  (Custom Checkout / PaymentElement); the returned `client_secret`
 *  feeds `<CheckoutElementsProvider>` from
 *  `@stripe/react-stripe-js/checkout`.
 *
 *  The org row already has to exist (we link the session to it via the
 *  Stripe customer record + session metadata). `ensureCustomerForOrg`
 *  is called before the session create so Stripe's customer/subscription
 *  events can resolve back to our org via `stripe_customer_id`.
 *
 *  Throws `AlreadySubscribedError` when the org already has a live
 *  subscription — the caller must route the user to the Customer Portal
 *  for plan changes instead of double-charging them. */
export async function createSignupCheckoutSession(
  deps: StripeDeps,
  params: {
    organizationId: string;
    email: string;
    name: string;
    plan: Plan;
    returnUrl: string;
  },
): Promise<{ clientSecret: string }> {
  const stripe = getStripeClient();

  // Guard against double-subscribe: if the org already has a non-terminal
  // subscription, a fresh Checkout Session would charge the customer a
  // second time. The check reads from our local mirror first; if the local
  // mirror says "live", we re-fetch from Stripe before throwing so a stale
  // status (e.g. Stripe-side cancel whose webhook hasn't landed) doesn't
  // wrongly block a legitimate resubscribe.
  const existing = await deps.orgs.billingRow(params.organizationId);
  if (existing?.subscriptionStatus && LIVE_SUBSCRIPTION_STATUSES.has(existing.subscriptionStatus)) {
    let stillLive = true;
    if (existing.stripeSubscriptionId) {
      try {
        const fresh = await stripe.subscriptions.retrieve(existing.stripeSubscriptionId);
        await persistSubscriptionState(deps, params.organizationId, fresh, "checkout.refresh");
        stillLive = LIVE_SUBSCRIPTION_STATUSES.has(fresh.status);
      } catch (err) {
        // 404 from Stripe = subscription no longer exists, so the local
        // "live" status was stale. Any other Stripe error: be conservative
        // and keep the gate closed so we don't accidentally double-charge
        // during a Stripe outage or transient network blip.
        const status = (err as { statusCode?: number }).statusCode;
        stillLive = status !== 404;
      }
    }
    if (stillLive) {
      throw new AlreadySubscribedError(
        "This workspace already has an active subscription. Manage it from the billing portal.",
      );
    }
  }

  const members = await deps.orgs.countMembers(params.organizationId);
  if (params.plan === "individual" && members > 1) {
    throw new AlreadySubscribedError(MEMBERS_BLOCK_INDIVIDUAL);
  }
  const lineItems = await perPersonLineItems(params.plan, Math.max(1, members));
  const customerId = await ensureCustomerForOrg(deps, {
    organizationId: params.organizationId,
    email: params.email,
    name: params.name,
  });

  const handoffId = crypto.randomUUID();
  await deps.orgs.registerBillingHandoff({ id: handoffId, organizationId: params.organizationId, customerId });
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create({
      ui_mode: "elements",
      mode: "subscription",
      customer: customerId,
      line_items: lineItems,
      automatic_tax: { enabled: true },
      billing_address_collection: "required",
      customer_update: { address: "auto" },
      // `return_url` is hit only on redirect-based authentication flows
      // (rare 3DS variants). For the common inline path the customer never
      // navigates here; the frontend transitions on its own once
      // `checkout.confirm()` resolves successfully.
      return_url: params.returnUrl,
      subscription_data: {
        metadata: { organizationId: params.organizationId, plan: params.plan, billingHandoffId: handoffId, filestorPricing: PER_PERSON_PRICING },
      },
      metadata: { organizationId: params.organizationId, plan: params.plan, billingHandoffId: handoffId, filestorPricing: PER_PERSON_PRICING },
    });
  } catch (error) {
    const status = (error as { statusCode?: unknown } | null)?.statusCode;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 500 && status !== 409) {
      await deps.orgs.failBillingHandoff(handoffId);
    }
    throw error;
  }

  if (!session.client_secret) {
    // Stripe always populates client_secret on `ui_mode: "elements"` sessions.
    // A missing value here means something deeply wrong; fail loudly.
    throw new Error("Stripe returned a Checkout Session without a client_secret");
  }
  if (!session.id) throw new Error("Stripe returned a Checkout Session without an id");
  await deps.orgs.openBillingHandoff(handoffId, session.id);
  return { clientSecret: session.client_secret };
}

/** Anonymous variant of `createSignupCheckoutSession` for the pre-account
 *  signup wizard. The Better Auth user + org don't exist yet — payment
 *  must succeed before any local state is created (no payment, no
 *  account). Stripe creates the customer record itself from
 *  `customer_email`; the customer-org link is established post-payment
 *  by `attachSignupCheckoutToOrg`.
 *
 *  Why two functions instead of one with conditional org/email args:
 *  the resub path has org-side guards (AlreadySubscribedError, lazy
 *  customer creation via `ensureCustomerForOrg`) that don't apply
 *  pre-account. Keeping them separate stops the resub path from
 *  growing branches it doesn't need and stops the anon path from
 *  carrying org-resolution code that would always be dead. */
export async function createSignupCheckoutSessionAnonymous(params: {
  signupIntentId: string;
  email: string;
  name: string;
  plan: Plan;
  returnUrl: string;
}): Promise<{ clientSecret: string; sessionId: string }> {
  const stripe = getStripeClient();

  const session = await stripe.checkout.sessions.create({
    ui_mode: "elements",
    mode: "subscription",
    // `customer_email` (vs `customer`) lets Stripe create the customer
    // record at checkout time. The customer + subscription end up linked
    // to this email; `attachSignupCheckoutToOrg` later reads them back
    // and stamps them onto the org row created by the client.
    customer_email: params.email,
    line_items: await perPersonLineItems(params.plan),
    automatic_tax: { enabled: true },
    billing_address_collection: "required",
    return_url: params.returnUrl,
    // Metadata fields:
    //   signupFlow=new — webhook handler key. Subscription / invoice
    //     events for these sessions look up the org by customer_id,
    //     which is populated post-payment by the attach endpoint.
    //     Until the attach runs, no org exists, so the lookup returns
    //     null and the handler no-ops.
    //   signupEmail — defense-in-depth tag for the attach endpoint to
    //     verify the session it's being asked to attach matches the
    //     authenticated user's email (no cross-account hijack).
    //   plan — surfaces the chosen tier for `syncPlanMetadata` once
    //     the org exists.
    subscription_data: {
      metadata: {
        [SIGNUP_FLOW_METADATA_KEY]: SIGNUP_FLOW_NEW_VALUE,
        filestorPricing: PER_PERSON_PRICING,
        signupIntentId: params.signupIntentId,
        signupEmail: params.email,
        plan: params.plan,
      },
    },
    metadata: {
      [SIGNUP_FLOW_METADATA_KEY]: SIGNUP_FLOW_NEW_VALUE,
      filestorPricing: PER_PERSON_PRICING,
      signupIntentId: params.signupIntentId,
      signupEmail: params.email,
      plan: params.plan,
    },
  });

  if (!session.client_secret) {
    throw new Error("Stripe returned a Checkout Session without a client_secret");
  }
  return { clientSecret: session.client_secret, sessionId: session.id };
}

/** Thrown when the attach endpoint can't link the Checkout Session to
 *  the org — either the session isn't paid yet, doesn't exist, the
 *  email doesn't match, or it's already been attached to a different
 *  org. Routes turn this into a 400 with the user-visible message. */
export class AttachCheckoutError extends Error {
  constructor(message: string, public statusCode: number = 400) {
    super(message);
    this.name = "AttachCheckoutError";
  }
}

/** Link a completed anonymous Checkout Session to a freshly-created org.
 *
 *  Called by `POST /api/stripe/attach-signup-session` after the client
 *  (a) confirmed payment via `useCheckout().confirm()`, (b) created
 *  the Better Auth account via `/api/auth/sign-up/email`, and (c) now
 *  holds a session cookie carrying the just-auto-provisioned org id.
 *
 *  Validations (all required — any failure throws AttachCheckoutError
 *  WITHOUT writing to the DB or Stripe):
 *   - Session exists.
 *   - Session.status === "complete" and payment is settled.
 *   - Session.metadata.signupFlow === "new" (refuse to attach resub
 *     sessions through this path; they belong to a different org by
 *     construction).
 *   - Session.metadata.signupEmail matches the org owner's email (the
 *     org passed in must be the same identity that initiated checkout).
 *   - Customer hasn't already been attached to a DIFFERENT org. (Same-
 *     org reattach is idempotent — useful for retry-after-network-blip.)
 *
 *  On success, the org row gets `stripe_customer_id`,
 *  `stripe_subscription_id`, `subscription_status`, and
 *  `current_period_end` populated; the subscription + customer
 *  metadata on Stripe's side get stamped with `organizationId` so the
 *  webhook handler's `assertOrgMetadataMatch` defense passes on every
 *  subsequent event for this customer; metadata.plan on the org is
 *  synced so the plan gate uses the chosen tier. */
export async function attachSignupCheckoutToOrg(
  deps: StripeDeps,
  params: {
    organizationId: string;
    ownerEmail: string;
    sessionId: string;
  },
): Promise<void> {
  const stripe = getStripeClient();

  // Pull the session WITH the inflated subscription + customer objects
  // so a single Stripe round-trip gives us everything we need.
  const session = await stripe.checkout.sessions.retrieve(params.sessionId, {
    expand: ["subscription", "customer"],
  });

  if (session.status !== "complete") {
    throw new AttachCheckoutError("Payment not yet complete", 409);
  }
  // `paid` is the success state for subscription mode. `no_payment_required`
  // happens on $0 trials but we don't currently offer any — treat it as
  // valid for forward compatibility.
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") {
    throw new AttachCheckoutError("Payment not confirmed", 409);
  }
  if (session.metadata?.[SIGNUP_FLOW_METADATA_KEY] !== SIGNUP_FLOW_NEW_VALUE) {
    throw new AttachCheckoutError("Session was not initiated through signup", 400);
  }
  const sessionEmail = session.metadata?.signupEmail ?? session.customer_email;
  if (typeof sessionEmail !== "string" || sessionEmail.toLowerCase() !== params.ownerEmail.toLowerCase()) {
    throw new AttachCheckoutError("Session email doesn't match", 403);
  }

  const customerId = typeof session.customer === "string"
    ? session.customer
    : session.customer?.id ?? null;
  const subscriptionId = typeof session.subscription === "string"
    ? session.subscription
    : session.subscription?.id ?? null;
  if (!customerId) {
    throw new AttachCheckoutError("Stripe session has no customer", 500);
  }
  if (!subscriptionId) {
    throw new AttachCheckoutError("Stripe session has no subscription", 500);
  }

  // Same-customer reattach to the same org is idempotent (the client
  // may retry after a network blip). Reattach to a DIFFERENT org would
  // re-link a paid customer's billing to someone else's workspace —
  // refuse loudly.
  const existing = await deps.orgs.findByStripeCustomerId(customerId);
  if (existing && existing.id !== params.organizationId) {
    throw new AttachCheckoutError("Stripe customer already linked to a different workspace", 409);
  }

  // Re-read the TARGET org's current billing state. If the org already
  // carries a live (non-terminal) subscription whose id DIFFERS from
  // the incoming one, attaching would silently orphan the existing
  // Stripe subscription — it would keep billing the customer monthly
  // without any in-app way to cancel it (the local mirror would now
  // point at the new subscription only). This shouldn't normally happen
  // in the wizard flow (a user with an active sub wouldn't re-enter
  // signup), but an OAuth user who walked the wizard twice — or any
  // logged-in user replaying the flow — would hit this without a guard.
  // For safety, refuse and tell the caller to manage billing through
  // the existing in-app flow.
  const targetOrgBilling = await deps.orgs.billingRow(params.organizationId);
  const isFirstSubscriptionAttachment = targetOrgBilling?.stripeSubscriptionId !== subscriptionId;
  if (
    targetOrgBilling?.stripeSubscriptionId &&
    targetOrgBilling.stripeSubscriptionId !== subscriptionId &&
    targetOrgBilling.subscriptionStatus &&
    ATTACH_BLOCKING_STATUSES.has(targetOrgBilling.subscriptionStatus)
  ) {
    throw new AttachCheckoutError(
      "This workspace already has an active subscription. Manage it from the billing page.",
      409,
    );
  }

  // Refetch the subscription so persistSubscriptionState gets fresh
  // status + period_end (the inflated session.subscription is good
  // but a fresh retrieve is safer for race resilience).
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);

  // Persist plan metadata IN THE SAME UPDATE as the Stripe linkage so
  // getOrgPlan() returns the correct tier immediately. Without this,
  // a `checkout.session.completed` webhook (which would normally call
  // syncPlanMetadata) is SKIPPED for signupFlow=new sessions, and the
  // subsequent customer.subscription.created webhook might no-op if
  // it raced ahead of this attach call (no org found yet). The plan
  // gate and billing UI both read getOrgPlan(); without this write
  // an individual-plan signup would default to "team" until a later
  // webhook happens to resync.
  const plan = session.metadata?.plan;
  const validPlan: Plan | null =
    plan === "individual" || plan === "team" ? plan : null;
  const mergedMetadata = await readAndMergePlanMetadata(
    deps,
    params.organizationId,
    validPlan,
    isPerPerson(subscription),
  );

  const attached = await deps.orgs.attachStripeBilling(params.organizationId, {
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscription.id,
    subscriptionStatus: subscription.status,
    currentPeriodEnd: readCurrentPeriodEnd(subscription),
    ...(mergedMetadata !== null ? { metadata: mergedMetadata } : {}),
  }, "signup.attach");
  if (!attached) throw new AttachCheckoutError("Workspace no longer exists", 409);

  // Stamp the subscription + customer on Stripe's side with the org id
  // so the webhook handler's defense-in-depth org-mismatch check passes
  // on every subsequent event. We tolerate failures here (log + continue)
  // because the local mirror is already correct — the worst case is a
  // future webhook event being dropped due to the missing stamp, which
  // would page an operator who can re-stamp via dashboard.
  try {
    await stripe.subscriptions.update(subscription.id, {
      metadata: {
        organizationId: params.organizationId,
        plan: validPlan ?? "",
        [SIGNUP_FLOW_METADATA_KEY]: SIGNUP_FLOW_NEW_VALUE,
      },
    });
  } catch (err) {
    console.error("Failed to stamp subscription metadata during attach", { err });
  }
  try {
    await stripe.customers.update(customerId, {
      metadata: { organizationId: params.organizationId },
    });
  } catch (err) {
    console.error("Failed to stamp customer metadata during attach", { err });
  }

  if (isFirstSubscriptionAttachment) {
    await sendSignupWelcomeReceiptEmail({
      stripe,
      session,
      customerId,
      subscriptionId: subscription.id,
    });
  }
}

async function sendSignupWelcomeReceiptEmail(params: {
  stripe: Stripe;
  session: Stripe.Checkout.Session;
  customerId: string;
  subscriptionId: string;
}): Promise<void> {
  try {
    let invoice: Stripe.Invoice | null = null;
    const sessionInvoice = params.session.invoice;
    if (sessionInvoice && typeof sessionInvoice !== "string") {
      invoice = sessionInvoice;
    } else if (typeof sessionInvoice === "string") {
      invoice = await params.stripe.invoices.retrieve(sessionInvoice);
    } else {
      const invoices = await params.stripe.invoices.list({
        customer: params.customerId,
        subscription: params.subscriptionId,
        limit: 1,
      });
      invoice = invoices.data[0] ?? null;
    }
    if (!invoice || invoice.status !== "paid") return;

    const customer = await resolveStripeCustomerForEmail(params.stripe, params.session.customer);
    const email = customer?.email ?? params.session.customer_email;
    if (!email) return;

    await sendPaymentReceiptEmail({
      to: email,
      customerName: customer?.name ?? params.session.customer_details?.name ?? null,
      invoice,
      isInitialPayment: true,
    });
  } catch (err) {
    console.error("Signup welcome/receipt email failed", {
      sessionId: params.session.id,
      customerId: params.customerId,
      err,
    });
  }
}

/** Read the org's current JSON metadata blob and merge a new
 *  `plan` value into it, returning the serialized result. Returns
 *  null when `plan` is null (caller should skip the metadata field
 *  in the UPDATE rather than writing JSON.stringify(null)). Pulled
 *  out of `attachSignupCheckoutToOrg` so the merge logic stays
 *  inline-readable in the main function. */
async function readAndMergePlanMetadata(
  deps: StripeDeps,
  organizationId: string,
  plan: Plan | null,
  perSeat: boolean,
): Promise<string | null> {
  if (plan === null) return null;
  const metadata = await deps.orgs.metadata(organizationId);
  return mergePlanMetadata(metadata, plan, perSeat);
}
