import type {
  AuthenticateRequest,
  AuthenticatedRequestContext,
  ResponseStatusSet,
} from "./auth-macro";

// HTTP adapter shared by the stripe route siblings: runs session auth +
// the billing permission gate, then the Stripe-disabled answer, and writes
// `set.status` on failure.
// Middleware/, not presenters/ — presenters are pure domain→DTO mappers
// (checker-enforced); this touches request state. `stripeEnabled` is
// supplied by the caller (`isStripeEnabled()` at each route) so the gate
// stays transport-shaped rather than reaching into stripe config itself.

export type BillingAdminContext = AuthenticatedRequestContext;

export type BillingAdminResolution =
  | { ok: true; value: BillingAdminContext }
  | {
      ok: false;
      response:
        | { enabled: false }
        | { error: string; code?: string };
    };

export async function requireBillingAdmin(
  authenticate: AuthenticateRequest,
  set: ResponseStatusSet,
  options: {
    stripeEnabled: boolean;
    disabledBehavior?: "error" | "enabled-false";
    permissionMessage?: string;
  },
): Promise<BillingAdminResolution> {
  // Authenticate first (MED-669, docs/design/billing-auth-before-stripe-disabled.md):
  // an anonymous caller gets 401 and a non-manager 403 whatever the Stripe
  // configuration, matching the PAT path, whose boundary admits the token
  // before any handler runs. Only an admitted owner/admin learns the
  // disabled answer here.
  const context = await authenticate({
    skipBillingCheck: true,
    permission: { organization: ["update"] },
    forbiddenMessage: options.permissionMessage ?? "Only owners or admins can manage billing",
  });

  if (!options.stripeEnabled) {
    if (options.disabledBehavior === "enabled-false") {
      return { ok: false, response: { enabled: false } };
    }
    set.status = 503;
    return { ok: false, response: { error: "Stripe is not configured on this server" } };
  }
  return { ok: true, value: context };
}
