import Stripe from "stripe";
import type { Plan } from "./organization-plan.service";

// Shared primitives for the stripe domain modules: client/config
// plumbing, plan↔price mapping, and pure readers over Stripe payload
// shapes. Everything here is consumed by at least two of the sibling
// services (checkout / subscription / webhook); single-consumer code
// stays in its own module.

/** Stripe's TypeScript declarations don't always carry the legacy
 *  `current_period_end` field on `Subscription` (newer API versions moved
 *  it onto the subscription item). Real responses still surface it at
 *  the top level for backward compatibility, so we keep the field
 *  reachable without forcing every call site to write its own cast. */
export type SubscriptionWithLegacyFields = Stripe.Subscription & {
  current_period_end?: number;
  current_period_start?: number;
};

/** Same story for invoices: `subscription` and `billing_reason` are
 *  present in actual payloads but missing from the typed surface. */
export type InvoiceWithLegacyFields = Stripe.Invoice & {
  subscription?: string | { id: string };
  billing_reason?: string;
};

type CustomerLike = string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined;

/** Stripe is treated as optional infrastructure: if STRIPE_SECRET_KEY isn't
 *  set, every Stripe-facing route degrades to a 503/no-op rather than
 *  crashing the backend. This matches how Google OAuth is gated by
 *  GOOGLE_CLIENT_ID/SECRET. Without the price IDs we couldn't subscribe
 *  anyone anyway, so all three vars must be present for "enabled" to be
 *  true. */
export function isStripeEnabled(): boolean {
  return Boolean(
    process.env.STRIPE_SECRET_KEY &&
    process.env.STRIPE_PRICE_INDIVIDUAL &&
    process.env.STRIPE_PRICE_TEAM,
  );
}

let cachedClient: Stripe | null = null;
let injectedClient: Stripe | null = null;

export function getStripeClient(): Stripe {
  // Test-only injection: when a test boots `__setStripeClientForTests`,
  // every call within the test returns that fake instead of the real
  // Stripe singleton. Reset to `null` in afterEach. Production code never
  // touches this path — the `__` prefix marks it as test-internal.
  if (injectedClient) return injectedClient;
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new StripeConfigError("STRIPE_SECRET_KEY is not configured");
  }
  if (!cachedClient) {
    cachedClient = new Stripe(process.env.STRIPE_SECRET_KEY, {
      // Pin a known-good version. Stripe's SDK still talks to whatever the
      // dashboard default is when omitted; pinning surfaces breaking schema
      // changes as test failures instead of mysterious runtime errors.
      // The SDK types `apiVersion` as its own bundled version literal
      // (stripe@22.5 → 2026-07-29.dahlia). The pin is a runtime contract
      // with Stripe — bumping it is its own change — so widen the type here.
      apiVersion: "2026-04-22.dahlia" as Stripe.LatestApiVersion,
      // Identify ourselves in Stripe's logs/dashboard.
      appInfo: { name: "filestor-web", version: "0.0.1" },
    });
  }
  return cachedClient;
}

/** Test-only: swap the Stripe client with a fake so suites can drive
 *  Stripe-SDK-calling code without network. Pass `null` to clear. Also
 *  clears the cached real client so the next non-test call rebuilds
 *  cleanly. */
export function __setStripeClientForTests(client: Stripe | null): void {
  injectedClient = client;
  cachedClient = null;
}

export class StripeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeConfigError";
  }
}

/** Map our internal plan name → the Stripe Price ID configured for it.
 *  Throws if Stripe isn't configured — callers should pre-check
 *  isStripeEnabled() and degrade rather than swallow this. */
export function priceIdForPlan(plan: Plan, legacy = false): string {
  if (legacy) {
    const previous = plan === "individual" ? process.env.STRIPE_LEGACY_PRICE_INDIVIDUAL : process.env.STRIPE_LEGACY_PRICE_TEAM;
    if (previous) return previous;
  }
  const priceId =
    plan === "individual" ? process.env.STRIPE_PRICE_INDIVIDUAL :
    plan === "team" ? process.env.STRIPE_PRICE_TEAM :
    undefined;
  if (!priceId) {
    throw new StripeConfigError(`No Stripe price configured for plan "${plan}"`);
  }
  return priceId;
}

/** Every configured service-charge Price ID, across all plan tiers. The
 *  refund-on-cancel flow uses this set to identify the line items that are
 *  EXCLUDED from the "100% satisfaction guarantee" refund — the service
 *  charge is non-refundable by policy (and called out as such in /pricing
 *  + the signup wizard). */
export function allServiceChargePriceIds(): Set<string> {
  const ids = new Set<string>();
  if (process.env.STRIPE_PRICE_INDIVIDUAL_SERVICE) ids.add(process.env.STRIPE_PRICE_INDIVIDUAL_SERVICE);
  if (process.env.STRIPE_PRICE_TEAM_SERVICE) ids.add(process.env.STRIPE_PRICE_TEAM_SERVICE);
  if (process.env.STRIPE_LEGACY_PRICE_INDIVIDUAL_SERVICE) ids.add(process.env.STRIPE_LEGACY_PRICE_INDIVIDUAL_SERVICE);
  if (process.env.STRIPE_LEGACY_PRICE_TEAM_SERVICE) ids.add(process.env.STRIPE_LEGACY_PRICE_TEAM_SERVICE);
  return ids;
}

/** Reverse of priceIdForPlan: given a price ID off a webhook payload, figure
 *  out which plan tier it represents. Returns null for an unknown price
 *  (e.g. the operator changed prices in Stripe dashboard but didn't update
 *  the env vars, OR the price ID matched the service-charge add-on rather
 *  than a plan tier) — webhook handlers fall back to leaving plan unchanged. */
export function planForPriceId(priceId: string | null | undefined): Plan | null {
  if (!priceId) return null;
  if (priceId === process.env.STRIPE_PRICE_INDIVIDUAL || priceId === process.env.STRIPE_LEGACY_PRICE_INDIVIDUAL) return "individual";
  if (priceId === process.env.STRIPE_PRICE_TEAM || priceId === process.env.STRIPE_LEGACY_PRICE_TEAM) return "team";
  return null;
}

/** Only legacy subscriptions may omit the service charge. */
export function serviceChargePriceIdForPlan(plan: Plan, legacy = false): string | null {
  if (legacy) {
    const previous = plan === "individual" ? process.env.STRIPE_LEGACY_PRICE_INDIVIDUAL_SERVICE : process.env.STRIPE_LEGACY_PRICE_TEAM_SERVICE;
    const previousBase = plan === "individual" ? process.env.STRIPE_LEGACY_PRICE_INDIVIDUAL : process.env.STRIPE_LEGACY_PRICE_TEAM;
    // A configured legacy catalog entry can explicitly have no second item.
    if (previousBase || previous) return previous || null;
  }
  if (plan === "individual") return process.env.STRIPE_PRICE_INDIVIDUAL_SERVICE ?? null;
  if (plan === "team") return process.env.STRIPE_PRICE_TEAM_SERVICE ?? null;
  return null;
}

export const PER_PERSON_PRICING = "per_person_v1";

export function isPerPerson(object: { metadata?: Stripe.Metadata | null }): boolean {
  return object.metadata?.filestorPricing === PER_PERSON_PRICING;
}

/** Metadata key marking a Checkout Session as part of the new-signup
 *  flow (account does not yet exist; will be created post-payment by
 *  `attachSignupCheckoutToOrg`). The webhook handler keys off this to
 *  skip its usual customer→org resolution for these sessions — the
 *  org is created by the client after `confirm()` succeeds, not by
 *  the webhook.
 *
 *  Resub / in-app upgrade flows continue to omit this key; they always
 *  have an existing org and go through `createSignupCheckoutSession`. */
export const SIGNUP_FLOW_METADATA_KEY = "signupFlow";
export const SIGNUP_FLOW_NEW_VALUE = "new";

/** A legacy subscription may have a single item. Every new seat needs
 *  two distinct recurring prices so refunds can exclude the service fee. */
export function planLineItems(plan: Plan, quantity = 1, legacy = false): Array<{ price: string; quantity: number }> {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || (plan === "individual" && quantity !== 1)) {
    throw new StripeConfigError("Invalid seat quantity");
  }
  const items = [{ price: priceIdForPlan(plan, legacy), quantity }];
  const surcharge = serviceChargePriceIdForPlan(plan, legacy);
  if (!legacy && (!surcharge || planForPriceId(surcharge) || process.env.STRIPE_PRICE_TEAM === process.env.STRIPE_PRICE_INDIVIDUAL)) {
    throw new StripeConfigError("Distinct plan and service prices are required");
  }
  if (surcharge) items.push({ price: surcharge, quantity });
  return items;
}

/** Validate before opening a checkout or changing a per-person plan.
 *  In particular, an old $5 Individual price must never reach checkout. */
export async function perPersonLineItems(plan: Plan, quantity = 1) {
  const items = planLineItems(plan, quantity);
  const stripe = getStripeClient();
  await Promise.all(items.map(async ({ price: id }, index) => {
    const price = await stripe.prices.retrieve(id);
    if (!price.active || price.currency !== "usd" || price.tax_behavior !== "exclusive" ||
        price.billing_scheme !== "per_unit" || price.transform_quantity ||
        price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 ||
        price.recurring.usage_type !== "licensed" || price.unit_amount !== (index === 0 ? 1000 : 100)) {
      throw new StripeConfigError("Invalid monthly per-person pricing");
    }
  }));
  return items;
}

export function readSubscriptionScheduleId(subscription: Stripe.Subscription): string | null {
  const schedule = subscription.schedule;
  if (typeof schedule === "string") return schedule;
  return schedule?.id ?? null;
}

function readScheduleCurrentPhaseBoundary(
  schedule: Stripe.SubscriptionSchedule,
  boundary: "start_date" | "end_date",
): number | null {
  const currentPhase = schedule.current_phase as Record<string, unknown> | null | undefined;
  const current = currentPhase?.[boundary];
  if (typeof current === "number") return current;
  const firstPhase = schedule.phases?.[0] as unknown as Record<string, unknown> | undefined;
  const first = firstPhase?.[boundary];
  return typeof first === "number" ? first : null;
}

export function readScheduleCurrentPhaseEnd(schedule: Stripe.SubscriptionSchedule): number | null {
  return readScheduleCurrentPhaseBoundary(schedule, "end_date");
}

export function readScheduleCurrentPhaseStart(schedule: Stripe.SubscriptionSchedule): number | null {
  return readScheduleCurrentPhaseBoundary(schedule, "start_date");
}

/** Stripe sometimes returns `current_period_end` at the top level (legacy)
 *  and sometimes only on the subscription item (newer schema). */
export function readCurrentPeriodEndEpoch(subscription: Stripe.Subscription): number | null {
  const topLevel = (subscription as SubscriptionWithLegacyFields).current_period_end;
  if (typeof topLevel === "number") return topLevel;
  const item = subscription.items?.data?.[0] as { current_period_end?: number } | undefined;
  return typeof item?.current_period_end === "number" ? item.current_period_end : null;
}

export function readCurrentPeriodEnd(subscription: Stripe.Subscription): Date | null {
  const epoch = readCurrentPeriodEndEpoch(subscription);
  return epoch === null ? null : new Date(epoch * 1000);
}

/** Pick the subscription whose `metadata.organizationId` matches — pure
 *  helper extracted for unit testing. This is the defensive filter that
 *  protects `ensureLocalSubscriptionMirror` against dashboard-created
 *  subscriptions and accidental cross-org customer reuse: we set
 *  `metadata.organizationId` on every subscription we create (via
 *  `subscription_data.metadata` in `createSignupCheckoutSession`), so
 *  anything without that marker can't be ours. */
export function pickOrgSubscription<S extends { metadata?: { organizationId?: string | null } | null }>(
  subscriptions: readonly S[],
  organizationId: string,
): S | null {
  return subscriptions.find((s) => s.metadata?.organizationId === organizationId) ?? null;
}

/** Sum of all line-item amounts on an invoice whose price IDs match the
 *  configured service-charge add-ons. Used by the refund-on-cancel flow
 *  to exclude the (non-refundable) service charge from the refund total.
 *
 *  The price-id lookup is API-version-tolerant. In Stripe API
 *  2026-04-22.dahlia (which we pin), the legacy top-level `line.price`
 *  field is gone — the canonical path is now
 *  `line.pricing.price_details.price` (a string ID, can also be an
 *  expanded Price object). We read the new path first and fall back to
 *  the old shape so the helper survives future SDK regressions in either
 *  direction. */
export function serviceChargeAmount(
  invoice: {
    lines?: {
      data?: Array<{
        amount?: number;
        // Newer (2025+) shape: nested under pricing.price_details.
        pricing?: { price_details?: { price?: string | { id?: string | null } | null } | null } | null;
        // Legacy top-level field, kept for fixtures and pre-2025 APIs.
        price?: { id?: string | null } | null;
      }>;
    } | null;
  },
  serviceChargePriceIds: ReadonlySet<string>,
): number {
  let total = 0;
  for (const line of invoice.lines?.data ?? []) {
    const priceRef = line.pricing?.price_details?.price;
    const priceId =
      typeof priceRef === "string" ? priceRef :
      priceRef?.id ??
      line.price?.id ??
      null;
    if (priceId && serviceChargePriceIds.has(priceId)) {
      total += line.amount ?? 0;
    }
  }
  return total;
}

/** Identify which subscription items represent the plan tier vs the
 *  service-charge add-on. Exposed for unit testing the classification —
 *  used by the in-app plan-change flow to swap the right item without
 *  disturbing the surcharge (or vice versa). */
export function classifySubscriptionItems(
  subscription: { items?: { data?: Array<{ id?: string; price?: { id?: string | null } | null }> } | null },
  serviceChargePriceIds: ReadonlySet<string>,
): { planItemId: string | null; surchargeItemId: string | null; currentPlan: Plan | null } {
  let planItemId: string | null = null;
  let surchargeItemId: string | null = null;
  let currentPlan: Plan | null = null;
  for (const item of subscription.items?.data ?? []) {
    const priceId = item.price?.id;
    if (!priceId) continue;
    const itemPlan = planForPriceId(priceId);
    if (itemPlan) {
      if (item.id) planItemId = item.id;
      currentPlan = itemPlan;
    } else if (item.id && serviceChargePriceIds.has(priceId)) {
      surchargeItemId = item.id;
    }
  }
  return { planItemId, surchargeItemId, currentPlan };
}

export function planFromSubscription(subscription: Stripe.Subscription): Plan | null {
  return classifySubscriptionItems(subscription, new Set()).currentPlan;
}

export async function resolveStripeCustomerForEmail(
  stripe: Stripe,
  customerRef: CustomerLike,
): Promise<{ email: string | null; name: string | null } | null> {
  if (customerRef && typeof customerRef !== "string") {
    if (customerRef.deleted) return null;
    return { email: customerRef.email ?? null, name: customerRef.name ?? null };
  }
  if (!customerRef) return null;
  const customer = await stripe.customers.retrieve(customerRef);
  if (customer.deleted) return null;
  return { email: customer.email ?? null, name: customer.name ?? null };
}
