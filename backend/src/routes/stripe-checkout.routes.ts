import { protectBillingHandoffRegistrations } from "../middleware/billing-handoff-registration";
import { billingHandoffPolicy, billingHandoffInput, billingHandoffInputError, deferBillingCheckoutBody, requireBillingHandoff, billingHandoffFailure } from "../middleware/billing-handoff-auth";
import type { BillingHandoffService } from "../services/billing-handoff.service";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { appBaseUrl } from "../auth";
import {
  createAuthPlugin,
  type AuthPluginDeps,
} from "../middleware/auth-macro";
import type { AuditService } from "../services/audit.service";
import { isStripeEnabled } from "../services/stripe-shared.service";
import {
  AlreadySubscribedError,
  AttachCheckoutError,
  attachSignupCheckoutToOrg,
} from "../services/stripe-checkout.service";
import { maybeRateLimit } from "../security";
import {
  startSignupCheckout,
  SignupIntentError,
} from "../services/signup-intent.service";
import type { SignupDeps } from "../services/signup-ports";
import type { OrganizationRepositoryPort } from "../services/share-ports";
import { requireBillingAdmin } from "../middleware/billing-gate";

/** Narrowed dep surface for the checkout/signup stripe endpoints —
 *  no `orgTx` (checkout never writes plan metadata), no `billing`
 *  (webhook claims are the webhook sibling's concern), and only the
 *  signup-intent repository out of the slice-8 bundle: the anonymous
 *  checkout handler reads/updates the intent row and must not be able
 *  to reach account provisioning. */
export interface StripeCheckoutRouteDeps {
  handoffs: BillingHandoffService;
  signup: Pick<SignupDeps, "signup">;
  orgs: OrganizationRepositoryPort;
  authDeps: AuthPluginDeps;
}

/** Stripe checkout + signup-attach routes:
 *
 *  Public:
 *  - GET  /api/stripe/config — whether billing is enabled at all.
 *  - POST /api/stripe/checkout-session-signup — anonymous pre-account
 *    checkout session for the signup wizard (rate-limited + intent-gated).
 *
 *  Protected (org-member auth, owner/admin only):
 *  - POST /api/stripe/checkout-session — creates a Stripe Checkout Session
 *    (ui_mode: "elements") and returns its client_secret. The frontend wires
 *    it into `<CheckoutElementsProvider>` and finalizes via
 *    `useCheckout().confirm()`. Stripe handles customer ↔ subscription
 *    creation atomically; webhooks finish the local mirror.
 *  - POST /api/stripe/attach-signup-session — links a paid anonymous
 *    Checkout Session to the freshly-created org. */
export function createStripeCheckoutRoutes(
  auth: Auth,
  auditService: AuditService,
  deps: StripeCheckoutRouteDeps,
) {
  const { signup: signupDeps } = deps;
  return protectBillingHandoffRegistrations(new Elysia(), deps.authDeps.apiTokenPolicy?.enabled ?? false).app
    .use(createAuthPlugin(auth, auditService, deps.authDeps))
    .get("/api/stripe/config", () => ({ enabled: isStripeEnabled() }), apiTokenUnavailable)
    // ANONYMOUS — used by the signup wizard's step 4 BEFORE any account
    // exists. Creates a Stripe Checkout Session keyed by email (Stripe
    // creates the customer record at checkout time); the customer→org
    // link is established post-payment by /attach-signup-session once
    // the client has created the Better Auth account.
    //
    // Anti-abuse layers (all required — auth-less route + Stripe cost
    // amplification means weak defense lets one bad actor pollute the
    // operator's Stripe dashboard with thousands of victim-email customers
    // OR rack up Stripe API quota):
    //   1. Per-IP rate limit (20/15min) via the dedicated
    //      "checkout-signup" bucket. Note: this routes through
    //      `maybeRateLimit`, NOT `maybeRateLimitAuthRequest` — the latter
    //      only matches `/api/auth/*` prefixes, so it would silently
    //      no-op here. Sized for shared-egress NAT (small office /
    //      co-working) where a tighter cap would lock out legitimate
    //      users; override via RATE_LIMIT_CHECKOUT_SIGNUP_MAX.
    //   2. signup intent required — created only after email-code or
    //      Google identity proof, and carrying the billing identity
    //      server-side so callers cannot spoof victim emails.
    .post(
      "/api/stripe/checkout-session-signup",
      async ({ request, body, set }) => {
        if (!isStripeEnabled()) {
          set.status = 503;
          return { error: "Stripe is not configured on this server" };
        }
        // 20 requests per 15min per IP. Sized for shared-egress NAT
        // (small office / co-working / corp VPN) where 2 new signups +
        // retries + React StrictMode double-mounts of PaymentStep can
        // quickly burn through a tighter cap. Still bounds floods —
        // 20 Stripe customer rows / 15min is well under "noticeable in
        // operator dashboard" territory. Override via env when seeing
        // real lockouts in shared environments.
        const limited = maybeRateLimit(
          request,
          "checkout-signup",
          15 * 60 * 1000,
          Number(process.env.RATE_LIMIT_CHECKOUT_SIGNUP_MAX ?? 20),
        );
        if (limited) return limited;
        try {
          return await startSignupCheckout(signupDeps, {
            intentToken: body.intentToken,
            plan: body.plan,
            returnUrl: `${appBaseUrl()}/signup?completed=1&sessionId={CHECKOUT_SESSION_ID}`,
          });
        } catch (err) {
          if (err instanceof SignupIntentError) {
            set.status = err.statusCode;
            return { error: err.message };
          }
          // No structured errors to catch here — the pre-account path
          // skips the AlreadySubscribedError guard (no org to check).
          // Anonymous caller: Stripe's or the database's text stays in
          // the server log (docs/design/security-signup-completion-errors.md).
          console.error("signup checkout session failed", err);
          set.status = 500;
          return { error: "Couldn't start checkout" };
        }
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          intentToken: t.String({ minLength: 20, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$" }),
          plan: t.Union([t.Literal("individual"), t.Literal("team")]),
        }),
      },
    )
    // AUTH REQUIRED — second leg of the new-signup payment flow. The
    // client just created its Better Auth account (which auto-
    // provisioned an org); this endpoint validates the now-paid
    // anonymous Checkout Session and links Stripe customer +
    // subscription to that org. Only the org owner may call it (the
    // session-create hook makes the just-signed-up user the owner by
    // default).
    .post(
      "/api/stripe/attach-signup-session",
      async ({ authenticate, body, set }) => {
        const billingContext = await requireBillingAdmin(authenticate, set, {
          stripeEnabled: isStripeEnabled(),
          permissionMessage: "Only owners or admins can attach billing",
        });
        if (!billingContext.ok) return billingContext.response;
        const { organizationId, user } = billingContext.value;
        if (!user.email) {
          set.status = 400;
          return { error: "Authenticated user has no email" };
        }
        try {
          await attachSignupCheckoutToOrg(deps, {
            organizationId,
            ownerEmail: user.email,
            sessionId: body.sessionId,
          });
          return { ok: true };
        } catch (err) {
          if (err instanceof AttachCheckoutError) {
            set.status = err.statusCode;
            return { error: err.message };
          }
          // Unexpected (Stripe, database): log it, answer a fixed body.
          console.error("attach signup checkout failed", err);
          set.status = 500;
          return { error: "Couldn't attach checkout" };
        }
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          // Stripe Checkout Session IDs are `cs_` followed by alphanumeric
          // + underscores. The pattern + lower bound rejects malformed
          // inputs at the schema layer so we don't burn a Stripe
          // `sessions.retrieve` round-trip on obvious garbage.
          sessionId: t.String({ pattern: "^cs_[A-Za-z0-9_]+$", minLength: 5, maxLength: 200 }),
        }),
      },
    )
    .post(
      "/api/stripe/checkout-session",
      async ({ request, authenticate, body, set }) => {
        const billingContext = await requireBillingHandoff(request, authenticate, set, {
          operation: "billing.checkout.create", apiTokenPolicy: deps.authDeps.apiTokenPolicy, auditService,
          stripeEnabled: isStripeEnabled(),
        });
        if (!billingContext.ok) return billingContext.response;
        const { organizationId, user } = billingContext.value;
        // Better Auth types `user.email` as `string` (non-nullable). If
        // an empty value ever slips through (DB migration, future
        // schema change), Stripe's `customers.create` rejects the
        // empty email and the route's generic-error catch below maps
        // it to a 400 with Stripe's message.
        try {
          const result = await deps.handoffs.checkout({
            organizationId,
            email: user.email,
            name: user.name ?? user.email,
            plan: body.plan,
            // `return_url` is hit on redirect-based 3DS authentication
            // flows — the customer authenticates on their bank's page and
            // is bounced back here. `completed=1` tells the wizard to
            // jump straight to step 5 (success) rather than the resume
            // flow's step 3. The inline path (no 3DS redirect) never
            // visits this URL because we pass `redirect: "if_required"`
            // to `checkout.confirm()`.
            returnUrl: `${appBaseUrl()}/signup?completed=1`,
          });
          return result;
        } catch (err) {
          const failure = billingHandoffFailure(request, deps.authDeps.apiTokenPolicy, "billing.checkout.create", err, set);
          if (failure) return failure;
          // `createSignupCheckoutSession`'s only structured throw is
          // `AlreadySubscribedError` (the double-subscribe guard).
          // `StripeConfigError` from `priceIdForPlan` is blocked by the
          // route-level `isStripeEnabled()` check above, so it can't
          // reach this catch. Everything else falls through to the
          // generic 400 mapper, which surfaces Stripe's actual error
          // text to the client.
          if (err instanceof AlreadySubscribedError) {
            // 409 Conflict: the org's state forbids creating a new
            // Checkout Session. Frontend should route to the Customer
            // Portal for plan changes / cancellation instead.
            set.status = 409;
            return { error: err.message };
          }
          const message = err instanceof Error ? err.message : "Couldn't start checkout";
          set.status = 400;
          return { error: message };
        }
      },
      { ...billingHandoffPolicy("billing.checkout.create"),
        parse: deferBillingCheckoutBody,
        transform: billingHandoffInput(deps.authDeps.apiTokenPolicy, "billing.checkout.create"),
        error: billingHandoffInputError(deps.authDeps.apiTokenPolicy, "billing.checkout.create"),
        body: t.Object({
          plan: t.Union([t.Literal("individual"), t.Literal("team")]),
        }),
      },
    );
}
