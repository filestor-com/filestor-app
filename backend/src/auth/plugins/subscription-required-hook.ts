/**
 * Subscription-required hook for Better Auth.
 *
 * After a successful signIn (email/password), OAuth callback, or
 * second-factor verify, this hook checks whether the just-signed-in
 * user has a live Stripe subscription on ANY org they belong to. If
 * none does, the just-created session is dropped and the request fails
 * with 402 Payment Required. NO GRACE PERIOD — every unpaid signIn
 * attempt is refused, regardless of when the account was created.
 *
 * Why no grace period: the prior 24h grace was designed to let a user
 * who bailed mid-wizard sign back in and complete payment via
 * /signup?resume=1. It turned out to be a license-evasion loophole:
 * any orphan account (signUp succeeded, payment didn't) could log in
 * and use the app for a full day before the gate kicked in. Recovery
 * for orphans is now an out-of-band operator/support task (or a
 * future email-link recovery flow). The bar to access the app is
 * "you paid" — full stop.
 *
 * In-wizard flow is unaffected: the payment-first wizard uses a
 * pre-auth signup intent and only creates the Better Auth user/session
 * after Stripe confirms payment. Only later sign-in attempts hit this
 * hook, and by then the subscription either exists (allowed) or doesn't
 * (blocked).
 *
 * OAuth: Better Auth's OAuth callback creates the user inline, so the
 * same hook (matched at `/callback/*`) catches OAuth-bail-before-pay
 * too.
 *
 * MFA: Better Auth's `twoFactor` plugin deletes the provisional session
 * and clears `newSession` when a first-factor signIn requires MFA.
 * The real session is minted on the second-factor verify endpoint,
 * which is why the matcher below also
 * covers `/two-factor/verify-*`.
 *
 * Multi-org: the gate walks EVERY membership the user has (not just
 * `session.activeOrganizationId`). SignIn is allowed if ANY org has
 * a live subscription; the block only fires when every org requires
 * one. Prevents penalizing multi-workspace users whose default-
 * pointed org happens to be the unpaid one.
 *
 * Fail mode: if the DB lookup throws (Postgres down, network blip),
 * the hook fails CLOSED — drops the session and returns 503
 * SERVICE_UNAVAILABLE with `code: "BILLING_CHECK_UNAVAILABLE"`. This
 * is safer for a billing gate than fail-open (which would re-open
 * the loophole during DB outages) and the 503 distinguishes
 * "transient, retry" from "subscription required, see /signup".
 */
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { isStripeEnabled, orgBillingRequiresSubscription } from "../../services/stripe.service";
import type { OrganizationRepositoryPort, UserOrgBilling } from "../../services/share-ports";

export type { UserOrgBilling } from "../../services/share-ports";

/** The billing lookups the gate needs — a slice of the org repository
 *  port. `listUserOrgsBilling` covers the per-signIn JOIN;
 *  `billingRow` covers the invitation flow's pending-org check.
 *  Injected by the composition root (`createAuth` / the invitation
 *  service's `orgs` dep) so this plugin never touches `getDb`. */
export type SubscriptionGateDeps = Pick<
  OrganizationRepositoryPort,
  "listUserOrgsBilling" | "billingRow"
>;

/**
 * Same "does ANY org this user belongs to have a live subscription?" rule the
 * hook applies, exposed for the invitation Google callback — a session-minting
 * path that does NOT go through Better Auth:
 * `createInvitationGoogleSession` in `services/invitation.service.ts` writes
 * its own `session` row, so no after-hook ever fires for it. (Paid signup
 * completion in `services/signup-intent.service.ts` is the other such path
 * and calls this too, via `sessionForExistingAccount`; see AGENTS.md "Two
 * paths mint sessions OUTSIDE Better Auth".)
 *
 * `pendingOrganizationId` folds in an org the user is about to join but isn't
 * a member of yet (the invitation's org), so the check can run before the
 * membership transaction commits.
 *
 * Throws on DB failure — callers are expected to treat that as fail-closed,
 * matching the hook's 503 behavior.
 */
export async function signInBlockedByBilling(
  userId: string,
  pendingOrganizationId: string | undefined,
  deps: SubscriptionGateDeps,
): Promise<boolean> {
  if (!isStripeEnabled()) return false;
  const orgs = await deps.listUserOrgsBilling(userId);
  if (pendingOrganizationId) {
    const pending = await deps.billingRow(pendingOrganizationId);
    if (pending) orgs.push(pending);
  }
  if (orgs.length === 0) return false;
  return orgs.every((org) => orgBillingRequiresSubscription(org));
}

/** Pure-ish hook handler factored out so tests can drive it with a
 *  fake `ctx` + injected billing-lookup. The plugin wrapper below
 *  delegates here with the injected repository-backed implementation. */
export async function applySubscriptionRequiredHook(
  // Better Auth middleware ctx surface; type-cast inside since the full
  // shape isn't exported.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any,
  deps: SubscriptionGateDeps,
): Promise<void> {
  // APIError/redirect does not stop Better Auth's after-hook chain. Never
  // replace an earlier failure or bill a first-factor MFA challenge, even
  // if an upstream cleanup left its provisional newSession behind. Normal
  // OAuth success redirects remain eligible for billing after our MFA hook.
  const returned = ctx.context.returned;
  if ((isAPIError(returned) && returned.statusCode >= 400) || returned?.twoFactorRedirect === true) {
    ctx.context.setNewSession(null);
    return;
  }
  const newSession = ctx.context.newSession as
    | {
        user: { id: string; createdAt: Date | string };
        session: { token: string; activeOrganizationId?: string | null };
      }
    | null
    | undefined;
  if (!newSession) return;

  // Stripe disabled (self-hosted) → never gate. Checked early so the
  // DB lookup is skipped entirely on self-hosted deploys.
  if (!isStripeEnabled()) return;

  // Single JOIN pulls billing fields for every org the user is a member
  // of. Wrapped in try/catch so the hook FAILS CLOSED if the DB lookup
  // throws — a Postgres outage shouldn't silently re-open the bypass
  // loophole. A 503 is more useful than the accidental 500 the bare
  // throw would otherwise produce: it tells the frontend "transient,
  // retry" instead of looking like a code bug.
  let orgs: UserOrgBilling[];
  try {
    orgs = await deps.listUserOrgsBilling(newSession.user.id);
  } catch (err) {
    ctx.context.setNewSession(null);
    // Log enough context to distinguish a real DB outage (Postgres
    // unreachable, connection pool exhausted) from a coding bug in
    // the JOIN query — both surface as the same generic 503 to the
    // client. Include the path so operators can tell which session-
    // minting endpoint triggered it, the userId so a customer report
    // can be correlated, and the full error (with stack) so a bug
    // in the lookup itself isn't hidden behind the friendly user
    // message. `err: err` (not `err.message`) preserves stack.
    console.error("subscription-required-hook: org-billing lookup failed", {
      path: ctx.path,
      userId: newSession.user.id,
      err,
    });
    deleteSessionCookie(ctx);
    await ctx.context.internalAdapter.deleteSession(newSession.session.token);
    throw new APIError("SERVICE_UNAVAILABLE", {
      message: "Billing check is temporarily unavailable. Please try again in a moment.",
      code: "BILLING_CHECK_UNAVAILABLE",
    });
  }
  if (orgs.length === 0) return; // no orgs → nothing to gate

  // Walk every org. Allow signIn if ANY org has a live subscription.
  // Only block when EVERY org requires one — prevents penalizing
  // multi-workspace users whose default-pointed org is unpaid. Uses
  // the shared `orgBillingRequiresSubscription` so this stays in
  // lockstep with `requiresSubscription(orgId)`'s definition of
  // "needs to pay".
  for (const org of orgs) {
    if (!orgBillingRequiresSubscription(org)) {
      // Found a paid org — signIn allowed.
      return;
    }
  }

  // EVERY org the user belongs to requires subscription AND grace
  // window has expired → drop the session and refuse with 402. The
  // frontend detects the response code on /login and surfaces a
  // /signup?resume=1 CTA so the user can complete checkout.
  //
  // `skipDontRememberMe = false` (the default) clears EVERY session-
  // related cookie including the don't-remember-me preference. Unlike
  // `two-factor-oauth-hook` (which deliberately keeps that cookie alive
  // because the user is mid-MFA-detour and will sign back in shortly),
  // this hook is rejecting the signIn outright — any preference from
  // the just-rejected attempt should reset.
  ctx.context.setNewSession(null);
  deleteSessionCookie(ctx);
  await ctx.context.internalAdapter.deleteSession(newSession.session.token);
  throw new APIError("PAYMENT_REQUIRED", {
    message: "Complete your subscription to log in.",
    code: "SUBSCRIPTION_REQUIRED",
  });
}

export function subscriptionRequiredHook(deps: SubscriptionGateDeps): BetterAuthPlugin {
  return {
    id: "subscription-required-hook",
    hooks: {
      after: [
        {
          matcher(context) {
            // Matches every Better Auth path that mints a real session
            // — the gate must cover ALL of them or it leaks a billing
            // bypass:
            //
            //   /sign-in/email, /sign-in/username — email/password.
            //   /sign-in/social — OAuth initiate (no session yet, hook
            //     no-ops on `!newSession`; the real gating happens on
            //     the callback below). Its ID-token branch, which would
            //     mint a session here, is disabled in auth.ts.
            //   /callback/:provider — OAuth callback (session created
            //     inline by Better Auth).
            //   /two-factor/verify-totp, /verify-otp, /verify-backup-code
            //     — MFA-enabled users: the FIRST-factor signIn clears
            //     the provisional `newSession` via the two-factor plugin;
            //     the real session is minted at the second-factor verify
            //     endpoint via `setSessionCookie`, which is when our
            //     hook needs to inspect the new session.
            //
            // Intentionally NOT matched: /sign-up/* — the payment-first
            // completion endpoint calls Better Auth only after Stripe
            // confirms the Checkout Session.
            //
            // `path` is undefined for Better Auth's pathless server-only
            // ("virtual") endpoints — never a session-minting route.
            const path = context.path ?? "";
            return (
              path.startsWith("/sign-in/") ||
              path.startsWith("/callback/") ||
              path.startsWith("/two-factor/verify-")
            );
          },
          handler: createAuthMiddleware(async (ctx) => {
            await applySubscriptionRequiredHook(ctx, deps);
          }),
        },
      ],
    },
  };
}
