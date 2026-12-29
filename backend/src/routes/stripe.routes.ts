import { protectBillingHandoffRegistrations } from "../middleware/billing-handoff-registration";
import type { BillingMutationService } from "../services/billing-mutation.service";
import type { BillingHandoffService } from "../services/billing-handoff.service";
// Stripe route composer. The implementation is split across three
// siblings, each taking only the narrowed dependency surface its
// handlers consume:
//   stripe-checkout.routes.ts — public config + checkout/signup-attach
//                               endpoints (signup intent repo + orgs +
//                               authDeps)
//   stripe-account.routes.ts  — authenticated billing reads and account
//                               actions (orgs + orgTx + authDeps)
//   stripe-webhook.routes.ts  — public webhook endpoint (signup + orgs +
//                               orgTx + billing; NO session-auth plugin)
// This file keeps the shared wiring concern: the `StripeRouteDeps`
// bundle callers assemble once, fanned out to the sibling factories.
import { Elysia } from "elysia";
import type { Auth } from "../auth";
import type { AuthPluginDeps } from "../middleware/auth-macro";
import type { AuditService } from "../services/audit.service";
import type { SignupDeps } from "../services/signup-ports";
import type {
  BillingRepository,
  OrgUnitOfWork,
} from "../services/billing-ports";
import type { OrganizationRepositoryPort } from "../services/share-ports";
import { createStripeCheckoutRoutes } from "./stripe-checkout.routes";
import { createStripeAccountRoutes } from "./stripe-account.routes";
import { createStripeWebhookRoutes } from "./stripe-webhook.routes";

/** Route deps for the stripe surface — signup completion delegates to
 *  the slice-8 bundle; org + claim access routes through the slice-9
 *  ports. The composer fans the fields out to the sibling factories,
 *  which each declare the narrower subset they actually use. */
export interface StripeRouteDeps {
  handoffs: BillingHandoffService;
  mutations: BillingMutationService;
  signup: SignupDeps;
  orgs: OrganizationRepositoryPort;
  orgTx: OrgUnitOfWork;
  billing: BillingRepository;
  authDeps: AuthPluginDeps;
}

export function createStripeRoutes(auth: Auth, auditService: AuditService, deps: StripeRouteDeps) {
  return protectBillingHandoffRegistrations(new Elysia(), deps.authDeps.apiTokenPolicy?.enabled ?? false).app
    .use(createStripeCheckoutRoutes(auth, auditService, {
      // Only the intent repository — the anonymous checkout sub-app must
      // not hold account-provisioning deps.
      signup: { signup: deps.signup.signup },
      orgs: deps.orgs,
      authDeps: deps.authDeps,
      handoffs: deps.handoffs,
    }))
    .use(createStripeAccountRoutes(auth, auditService, {
      orgs: deps.orgs,
      orgTx: deps.orgTx,
      mutations: deps.mutations,
      authDeps: deps.authDeps,
      handoffs: deps.handoffs,
    }))
    .use(createStripeWebhookRoutes(auth, auditService, {
      signup: deps.signup,
      orgs: deps.orgs,
      orgTx: deps.orgTx,
      billing: deps.billing,
    }));
}
