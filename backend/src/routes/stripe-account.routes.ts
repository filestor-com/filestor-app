import { protectBillingHandoffRegistrations } from "../middleware/billing-handoff-registration";
import { billingHandoffPolicy, billingHandoffInput, billingHandoffInputError, requireBillingHandoff, billingHandoffFailure } from "../middleware/billing-handoff-auth";
import type { BillingHandoffService } from "../services/billing-handoff.service";
import { billingReadPolicy, createBillingReadErrorMask, requireBillingRead } from "../middleware/billing-read-auth";
import { billingMutationPolicy, billingMutationInput, billingMutationError, deferBillingMutationBody, requireBillingMutation, billingMutationFailure } from "../middleware/billing-mutation-auth";
import type { BillingMutationService } from "../services/billing-mutation.service";
import { presentBillingCancellation, presentBillingReactivation, presentBillingDowngradeCancellation, presentBillingPlanChange } from "./presenters/billing-mutation.presenter";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { appBaseUrl } from "../auth";
import {
  createAuthPlugin,
  type AuthPluginDeps,
} from "../middleware/auth-macro";
import { type AuditService } from "../services/audit.service";
import {
  isStripeEnabled,
  StripeConfigError,
} from "../services/stripe-shared.service";
import {
  readBillingSubscriptionSnapshot,
  listOrgTransactions,
} from "../services/stripe-subscription.service";
import type { OrgUnitOfWork } from "../services/billing-ports";
import type { OrganizationRepositoryPort } from "../services/share-ports";
import { presentBillingSubscription } from "./presenters/billing-subscription.presenter";

/** Where the Stripe Customer Portal sends an owner back to: the section they
 *  left (docs/design/ui-refresh.md § 7, PR 9). The in-app plan change that
 *  falls back to the Portal returns to the same place. */
const BILLING_RETURN_PATH = "/settings/billing";

/** Narrowed dep surface for the account/billing endpoints — no `signup`
 *  (no checkout/intent work here) and no `billing` (webhook claims are
 *  the webhook sibling's concern). */
export interface StripeAccountRouteDeps {
  handoffs: BillingHandoffService;
  mutations: BillingMutationService;
  orgs: OrganizationRepositoryPort;
  orgTx: OrgUnitOfWork;
  authDeps: AuthPluginDeps;
}

/** Stripe billing-account routes — owner/admin session authority plus
 *  explicit billing:read recovery GETs and billing:manage POST adapters:
 *  - GET  /api/stripe/subscription — current billing summary for the UI.
 *  - GET  /api/stripe/transactions — invoice history for the BillingCard.
 *  - POST /api/stripe/portal-session — opens a Customer Portal session.
 *  - POST /api/stripe/cancel-subscription — schedule end-of-period cancel.
 *  - POST /api/stripe/change-plan — in-app upgrade/downgrade.
 *  - POST /api/stripe/cancel-scheduled-downgrade — release the schedule.
 *  - POST /api/stripe/reactivate-subscription — un-cancel or return an ambiguous checkout hint. */
export function createStripeAccountRoutes(
  auth: Auth,
  auditService: AuditService,
  deps: StripeAccountRouteDeps,
) {
  return protectBillingHandoffRegistrations(new Elysia(), deps.authDeps.apiTokenPolicy?.enabled ?? false).app
    .use(createBillingReadErrorMask(deps.authDeps.apiTokenPolicy))
    .use(createAuthPlugin(auth, auditService, deps.authDeps))
    .get("/api/stripe/subscription", async ({ request, authenticate, set }) => {
      const billingContext = await requireBillingRead(request, authenticate, set, {
        apiTokenPolicy: deps.authDeps.apiTokenPolicy,
        stripeEnabled: isStripeEnabled(),
      });
      if (!billingContext.ok) return billingContext.response;
      const { organizationId } = billingContext.value;
      return presentBillingSubscription(await readBillingSubscriptionSnapshot(deps, organizationId));
    }, billingReadPolicy("billing.subscription.get"))
    .get("/api/stripe/transactions", async ({ request, authenticate, set }) => {
      // Customer-visible transaction history for the BillingCard list.
      // Owner/admin-gated to match the rest of the billing surface — viewers
      // and editors don't need this and we'd rather not expose them to
      // financial data unnecessarily.
      const billingContext = await requireBillingRead(request, authenticate, set, {
        apiTokenPolicy: deps.authDeps.apiTokenPolicy,
        stripeEnabled: isStripeEnabled(),
      });
      if (!billingContext.ok) return billingContext.response;
      const { organizationId } = billingContext.value;
      try {
        const transactions = await listOrgTransactions(deps, organizationId);
        return { enabled: true, transactions } as const;
      } catch (err) {
        console.error("listOrgTransactions failed", { organizationId, err });
        set.status = 500;
        return { error: "Couldn't load transactions" };
      }
    }, billingReadPolicy("billing.transactions.list"))
    .post("/api/stripe/portal-session", async ({ request, authenticate, set }) => {
      const billingContext = await requireBillingHandoff(request, authenticate, set, {
        operation: "billing.portal.create", apiTokenPolicy: deps.authDeps.apiTokenPolicy, auditService,
        stripeEnabled: isStripeEnabled(),
      });
      if (!billingContext.ok) return billingContext.response;
      const { organizationId, audit } = billingContext.value;
      const returnUrl = `${appBaseUrl()}${BILLING_RETURN_PATH}`;
      try {
        return await deps.handoffs.portal({ organizationId, returnUrl }, audit);
      } catch (err) {
        const failure = billingHandoffFailure(request, deps.authDeps.apiTokenPolicy, "billing.portal.create", err, set);
        if (failure) return failure;
        if (err instanceof StripeConfigError) {
          set.status = 400;
          return { error: err.message };
        }
        throw err;
      }
    }, { ...billingHandoffPolicy("billing.portal.create"), parse: 'none',
      transform: billingHandoffInput(deps.authDeps.apiTokenPolicy, "billing.portal.create"),
      error: billingHandoffInputError(deps.authDeps.apiTokenPolicy, "billing.portal.create"),
    })
    .post("/api/stripe/cancel-subscription", async ({ request, authenticate, set }) => {
      const context = await requireBillingMutation(request, authenticate, set, {
        operation: "billing.subscription.cancel", apiTokenPolicy: deps.authDeps.apiTokenPolicy, auditService,
        stripeEnabled: isStripeEnabled(),
      });
      if (!context.ok) return context.response;
      try {
        const result = await deps.mutations.cancel(context.value);
        if (result === 'no-subscription') {
          set.status = 400;
          return { error: "This workspace doesn't have an active subscription to cancel." };
        }
        return presentBillingCancellation();
      } catch (error) {
        return billingMutationFailure(request, deps.authDeps.apiTokenPolicy, 'billing.subscription.cancel', error, set);
      }
    }, { ...billingMutationPolicy('billing.subscription.cancel'), parse: 'none',
      transform: billingMutationInput(deps.authDeps.apiTokenPolicy, 'billing.subscription.cancel'),
      error: billingMutationError(deps.authDeps.apiTokenPolicy, 'billing.subscription.cancel'),
    })
    .post("/api/stripe/change-plan", async ({ request, authenticate, body, set }) => {
      const context = await requireBillingMutation(request, authenticate, set, {
        operation: "billing.subscription.plan.change", apiTokenPolicy: deps.authDeps.apiTokenPolicy, auditService,
        stripeEnabled: isStripeEnabled(),
      });
      if (!context.ok) return context.response;
      try {
        return presentBillingPlanChange(await deps.mutations.changePlan(context.value, body.plan, `${appBaseUrl()}${BILLING_RETURN_PATH}`));
      } catch (error) {
        return billingMutationFailure(request, deps.authDeps.apiTokenPolicy, 'billing.subscription.plan.change', error, set);
      }
    }, { ...billingMutationPolicy('billing.subscription.plan.change'),
      parse: deferBillingMutationBody,
      transform: billingMutationInput(deps.authDeps.apiTokenPolicy, 'billing.subscription.plan.change'),
      error: billingMutationError(deps.authDeps.apiTokenPolicy, 'billing.subscription.plan.change'),
      body: t.Object({ plan: t.Union([t.Literal('individual'), t.Literal('team')]) }),
    })
    .post("/api/stripe/cancel-scheduled-downgrade", async ({ request, authenticate, set }) => {
      const context = await requireBillingMutation(request, authenticate, set, {
        operation: "billing.subscription.downgrade.cancel", apiTokenPolicy: deps.authDeps.apiTokenPolicy, auditService,
        stripeEnabled: isStripeEnabled(),
      });
      if (!context.ok) return context.response;
      try {
        const result = await deps.mutations.cancelDowngrade(context.value);
        if (!result.ok) {
          set.status = result.reason === 'no-subscription' ? 400 : 409;
          return { error: result.reason === 'no-subscription'
            ? 'This workspace has no active subscription to change.' : 'No downgrade is scheduled for this workspace.' };
        }
        return presentBillingDowngradeCancellation();
      } catch (error) {
        return billingMutationFailure(request, deps.authDeps.apiTokenPolicy, 'billing.subscription.downgrade.cancel', error, set);
      }
    }, { ...billingMutationPolicy('billing.subscription.downgrade.cancel'), parse: 'none',
      transform: billingMutationInput(deps.authDeps.apiTokenPolicy, 'billing.subscription.downgrade.cancel'),
      error: billingMutationError(deps.authDeps.apiTokenPolicy, 'billing.subscription.downgrade.cancel'),
    })
    .post("/api/stripe/reactivate-subscription", async ({ request, authenticate, set }) => {
      const context = await requireBillingMutation(request, authenticate, set, {
        operation: "billing.subscription.reactivate", apiTokenPolicy: deps.authDeps.apiTokenPolicy, auditService,
        stripeEnabled: isStripeEnabled(),
      });
      if (!context.ok) return context.response;
      try {
        return presentBillingReactivation(await deps.mutations.reactivate(context.value));
      } catch (error) {
        return billingMutationFailure(request, deps.authDeps.apiTokenPolicy, 'billing.subscription.reactivate', error, set);
      }
    }, { ...billingMutationPolicy('billing.subscription.reactivate'), parse: 'none',
      transform: billingMutationInput(deps.authDeps.apiTokenPolicy, 'billing.subscription.reactivate'),
      error: billingMutationError(deps.authDeps.apiTokenPolicy, 'billing.subscription.reactivate'),
    });
}
