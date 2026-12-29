import type { ApiArea, ApiField } from "./types";

const plan: ApiField = { name: "plan", type: "\"individual\" | \"team\"", required: true, description: "The plan." };
const disabled = "If billing isn't set up on the server, it returns 503.";
const planBodyNote = "The body must be exactly `{ plan }`, sent as `application/json`; anything else returns 400 `INVALID_BODY`.";

export const billingArea: ApiArea = {
  slug: "billing",
  title: "Billing",
  blurb: "The workspace's subscription, invoices, plan changes and Stripe handoffs.",
  intro:
    "Billing acts on the token's workspace and needs a workspace owner or admin. These endpoints keep working while the subscription " +
    "has lapsed, so a token can restart or fix it. Payments run through Stripe, and a successful response never means a payment has completed: " +
    "read the subscription again to see where it stands.",
  prefixes: ["/api/stripe"],
  groups: [
    {
      id: "read",
      title: "Subscription and invoices",
      endpoints: [
        {
          id: "get-subscription", method: "GET", path: "/api/stripe/subscription", title: "Get the subscription", scopes: ["billing:read"],
          summary: "Returns the workspace's plan, subscription status and any scheduled cancellation or downgrade.",
          response: "200 with a Subscription, or `{ enabled: false }` if billing isn't set up on the server.",
          notes: [
            "It isn't a plain read. If Filestor knows the workspace's Stripe customer but hasn't recorded its subscription yet, for example because Stripe's confirmation hasn't arrived, this request looks the subscription up in Stripe and saves it to Filestor's own copy of the billing state before answering. It only records what Stripe already has, so calling it again is fine, but because it can write, the `filestor` command-line tool treats it as a write: it needs `--confirm` and is never retried automatically.",
            "A query string or a body returns 400 `INVALID_QUERY` or `INVALID_BODY`.",
          ],
        },
        {
          id: "list-transactions", method: "GET", path: "/api/stripe/transactions", title: "List invoices", scopes: ["billing:read"],
          summary: "Lists the workspace's 20 most recent invoices, newest first. A workspace without a Stripe customer has none.",
          response: "200 with `{ enabled: true, transactions: Transaction[] }`, or `{ enabled: false }` if billing isn't set up on the server.",
          notes: ["If Stripe can't be reached, it returns 500 `Couldn't load transactions`."],
        },
      ],
    },
    {
      id: "handoffs",
      title: "Checkout and the billing portal",
      intro: "These start a Stripe flow that a person finishes in the browser.",
      endpoints: [
        {
          id: "create-checkout", method: "POST", path: "/api/stripe/checkout-session", title: "Start a checkout", scopes: ["billing:manage"],
          summary:
            "Starts a Stripe Checkout for a new subscription, e.g. after the old one has ended. It returns the session's client secret, " +
            "not a URL: the payment form is a page that embeds Stripe Checkout with it, so there is no link to send someone.",
          body: [plan],
          exampleBody: { plan: "team" },
          response: "200 with `{ clientSecret }`. The subscription starts only once payment succeeds.",
          notes: [
            planBodyNote,
            "A subscription that hasn't ended (`active`, `trialing`, `past_due`, `incomplete`, `paused` or `unpaid`, checked with Stripe) returns 409: use the billing portal or change the plan instead. Other failures return 400 `Couldn't start checkout`.",
            disabled,
          ],
        },
        {
          id: "create-portal", method: "POST", path: "/api/stripe/portal-session", title: "Open the billing portal", scopes: ["billing:manage"],
          summary:
            "Creates a Stripe Customer Portal session, where a person can update the payment method, see invoices and manage the subscription. " +
            "Open the URL in a browser; it returns to Filestor's billing settings.",
          response: "200 with `{ url }`, a Stripe-hosted `https://billing.stripe.com/…` link.",
          notes: [
            "A workspace with no Stripe customer yet returns 400. A query string or a body returns 400 `INVALID_QUERY` or `INVALID_BODY`.",
            disabled,
          ],
        },
      ],
    },
    {
      id: "changes",
      title: "Plan and cancellation",
      intro: "These change the workspace's existing Stripe subscription. None takes a query string, and only Change the plan takes a body.",
      endpoints: [
        {
          id: "change-plan", method: "POST", path: "/api/stripe/change-plan", title: "Change the plan", scopes: ["billing:manage"],
          summary:
            "Moves the subscription to another plan. An upgrade to Team is invoiced at once. A downgrade to Individual is scheduled for the end of " +
            "the current billing period, so Team features stay until then, and needs the workspace to have no other members.",
          body: [plan],
          exampleBody: { plan: "individual" },
          response: "200 with a PlanChange.",
          notes: [
            planBodyNote,
            "If an upgrade's invoice needs the customer to act, e.g. to confirm the card, the response has `ok: false`, `paymentActionRequired: true` and a `portalUrl` to open in a browser.",
            "A downgrade while the workspace has other members returns 409. A workspace without a subscription returns 400.",
            disabled,
          ],
        },
        {
          id: "cancel-subscription", method: "POST", path: "/api/stripe/cancel-subscription", title: "Cancel the subscription", scopes: ["billing:manage"],
          summary: "Cancels the subscription at the end of the current billing period. The workspace keeps working until then.",
          response: "200 with `{ ok: true, cancelAtPeriodEnd: true }`.",
          notes: ["A workspace without a subscription returns 400.", disabled],
        },
        {
          id: "reactivate-subscription", method: "POST", path: "/api/stripe/reactivate-subscription", title: "Reactivate the subscription", scopes: ["billing:manage"],
          summary:
            "Undoes a scheduled cancellation, with no new charge; a subscription that isn't canceling is left as it is. If the subscription has ended, " +
            "or Stripe couldn't confirm its state, nothing changes and the response has `requiresCheckout: true`: start a new checkout instead.",
          response: "200 with `{ ok: true, plan, requiresCheckout }`.",
          notes: ["A workspace that has never had a Stripe customer returns 400.", disabled],
        },
        {
          id: "cancel-downgrade", method: "POST", path: "/api/stripe/cancel-scheduled-downgrade", title: "Cancel a scheduled downgrade", scopes: ["billing:manage"],
          summary: "Keeps the workspace on its current plan by canceling a downgrade scheduled for the end of the period.",
          response: "200 with `{ ok: true, scheduledDowngrade: false }`.",
          notes: [
            "A workspace without a subscription returns 400, and one with no downgrade scheduled returns 409. If Stripe can't confirm the schedule, it returns 502: try again.",
            disabled,
          ],
        },
      ],
    },
  ],
  objects: [
    {
      name: "Subscription",
      description: "The workspace's billing state, as Get the subscription returns it.",
      fields: [
        { name: "enabled", type: "true", description: "Billing is set up on the server. When it isn't, the response is only `{ enabled: false }`." },
        { name: "plan", type: "\"individual\" | \"team\"", description: "The workspace's current plan." },
        { name: "hasCustomer / hasSubscription", type: "boolean", description: "Whether the workspace has a Stripe customer and a subscription." },
        { name: "subscriptionStatus", type: "string | null", description: "Stripe's status, e.g. `active`, `past_due` or `canceled`." },
        { name: "currentPeriodEnd", type: "string | null", description: "When the current billing period ends." },
        { name: "cancelAtPeriodEnd", type: "boolean", description: "Whether the subscription ends at `currentPeriodEnd`." },
        { name: "scheduledDowngrade / scheduledDowngradeEffectiveAt", type: "boolean / string | null", description: "Whether a downgrade is scheduled, and when it takes effect." },
        { name: "memberCount", type: "integer", description: "The workspace's members. Downgrading to Individual needs this to be 1." },
      ],
    },
    {
      name: "Transaction",
      description: "One invoice.",
      fields: [
        { name: "id", type: "string", description: "Stripe's invoice ID." },
        { name: "date", type: "string", description: "When the invoice was created, ISO 8601." },
        { name: "amountPaid / amountRefunded", type: "integer", description: "In the currency's smallest unit, e.g. cents. Refunds are looked up only for the five most recent paid invoices; older ones show 0." },
        { name: "currency", type: "string", description: "A lowercase ISO currency code, e.g. `usd`." },
        { name: "status", type: "string", description: "Stripe's invoice status, e.g. `paid` or `open`." },
        { name: "description", type: "string", description: "The invoice's description, or its number." },
        { name: "hostedInvoiceUrl / invoicePdfUrl", type: "string | null", description: "Stripe-hosted links to the invoice page and its PDF." },
      ],
    },
    {
      name: "PlanChange",
      description: "The result of Change the plan.",
      fields: [
        { name: "ok", type: "boolean", description: "`false` only when payment needs action." },
        { name: "plan", type: "\"individual\" | \"team\"", description: "The plan you asked for." },
        { name: "immediateInvoice", type: "boolean", description: "Whether an invoice was raised now (an upgrade)." },
        { name: "scheduledDowngrade / effectiveAt", type: "boolean / string | null", description: "Whether the change waits for the end of the period, and when it takes effect." },
        { name: "invoiceId", type: "string | null", description: "The upgrade's invoice." },
        { name: "paymentStatus", type: "string", description: "`paid`, `open`, `requires_action`, `requires_payment_method` or `unknown`." },
        { name: "paymentActionRequired / portalUrl", type: "true / string", description: "Present only when `ok` is false: open `portalUrl` in a browser to complete the payment." },
      ],
    },
  ],
};
