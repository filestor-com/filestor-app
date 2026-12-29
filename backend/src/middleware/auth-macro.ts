import { auditRequestContext } from "./audit-request-context";
import { authorizedApiTokenContext, credentialErrorResponse } from "./api-token-boundary";
import { readApiTokenCredential, sessionAuthCookieNames } from "./api-token-credentials";
import { type ApiTokenAccessPolicyService, CredentialPolicyError, type AuthorizedApiTokenContext, isPlatformApiTokenContext, type PlatformApiTokenContext } from "../services/api-token-access-policy.service";
import { ensureDevAuthContext, isAuthEnabled, type Auth } from "../auth";
import { AgentOfflineError } from "../services/agent-registry.service";
import { Elysia } from "elysia";
import { roles, statement } from "@filestor/shared/permissions";
import type { AuditService, BoundAuditEvent } from "../services/audit.service";
import { applyDomainError } from "./domain-error-response";

// Custom error class so Elysia's onError hook can identify auth failures
// and return the correct status code + JSON body. `code` is an optional
// machine-readable string the frontend can branch on (e.g.
// "SUBSCRIPTION_REQUIRED" → route to /signup?resume=1).
export class AuthError extends Error {
  constructor(public statusCode: number, message: string, public code?: string) {
    super(message);
  }
}

export type AuthContextOptions = {
  /** Skip the subscription-required check. Use for routes that MUST
   *  remain reachable for orgs without a live subscription so the user
   *  can complete or restore billing — `/api/stripe/*` and `/api/signup/*`
   *  in practice — or end public exposure: share-link listing and
   *  revocation (`GET /api/shares`, `DELETE /api/shares/:id`). Every other
   *  protected route should keep the default (check enforced) so unpaid
   *  orgs can't reach the app even with a session in hand. Session-only:
   *  an API token's billing comes from its route policy. */
  skipBillingCheck?: boolean;
  /** Optional static Better Auth permission gate for route macros. Path-aware
   * ACL decisions stay in the route/service layer. */
  permission?: Partial<Record<keyof typeof statement, string[]>>;
  /** Route-specific text for a failed static permission check. */
  forbiddenMessage?: string;
};

/** Per-request billing gate, injected at the composition root. The
 *  production wiring binds stripe.service's `requiresSubscription`
 *  against the org repository; tests substitute a stub. */
export interface AuthPluginDeps {
  apiTokenPolicy?: ApiTokenAccessPolicyService;
  requiresSubscription: (organizationId: string) => Promise<boolean>;
}

export async function getRequestAuthContext(
  auth: Auth,
  headers: Headers,
  opts: AuthContextOptions = {},
  authEnabled = isAuthEnabled(),
  deps?: AuthPluginDeps,
) {
  // Standalone session resolution has no matched-route PAT authority. Never
  // forward Authorization to Better Auth or silently fall back to a cookie.
  if (headers.has("authorization")) {
    readApiTokenCredential(headers, sessionAuthCookieNames(auth));
    throw new CredentialPolicyError("AUTH_METHOD_NOT_ALLOWED");
  }
  if (!authEnabled) {
    const context = await ensureDevAuthContext();
    return {
      ...context,
      principal: { kind: "session" as const, sessionId: context.session.id, impersonated: context.session.impersonatedBy != null },
      billingAuthorized: true,
    };
  }

  // Better Auth derives both calls from the same request headers. Start them
  // together so the membership lookup does not add a second serial network /
  // database phase to every authenticated request.
  // getActiveMember rejects when there is no session. Settle that lookup so
  // it cannot win the Promise.all race and bypass our typed 401 response
  // before getSession has returned null. For authenticated requests, preserve
  // unexpected membership errors instead of masking them as "no membership".
  const activeMemberPromise = auth.api.getActiveMember({ headers }).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  const [session, activeMemberResult] = await Promise.all([
    auth.api.getSession({ headers }),
    activeMemberPromise,
  ]);
  if (!session) {
    throw new AuthError(401, "Unauthorized");
  }

  if (!activeMemberResult.ok) {
    // Better Auth rejects (rather than resolving null) when the session has
    // no active org or the user is no longer a member of it — e.g. just
    // removed from the org. Those are the same "no membership" outcome as
    // a null result; anything else is unexpected and propagates.
    const code = (activeMemberResult.error as { body?: { code?: unknown } } | null)?.body?.code;
    if (code === "MEMBER_NOT_FOUND" || code === "NO_ACTIVE_ORGANIZATION") {
      throw new AuthError(403, "No active organization", "NO_ACTIVE_ORGANIZATION");
    }
    throw activeMemberResult.error;
  }

  const activeMember = activeMemberResult.value;
  if (!activeMember) {
    throw new AuthError(403, "No active organization", "NO_ACTIVE_ORGANIZATION");
  }

  const organizationId = session.session.activeOrganizationId!;

  if (opts.permission) {
    const role = roles[activeMember.role as keyof typeof roles];
    if (!role || !role.authorize(opts.permission as never).success) {
      throw new AuthError(403, opts.forbiddenMessage ?? "Forbidden");
    }
  }

  // Subscription gate (defense-in-depth alongside the subscription-required
  // signIn hook). The hook refuses NEW sign-ins for unsubscribed orgs;
  // this per-request check catches sessions minted by paths the hook
  // doesn't run on — most notably the deferred-account wizard's
  // signUp-before-confirm(), which mints a session to survive a
  // potential 3DS redirect before payment has cleared. Without this
  // check, that session could be used to hit /api/files etc. between
  // signUp and a successful attach. Fail closed with a retryable 503
  // when the lookup is unavailable so existing sessions cannot bypass
  // the same billing boundary that the sign-in hook enforces.
  if (!opts.skipBillingCheck) {
    let blocked = false;
    try {
      // Missing wiring fails closed, same as a DB outage — the billing
      // boundary must never silently open because a route group forgot
      // the dep.
      if (!deps?.requiresSubscription) {
        throw new Error("requiresSubscription dependency is not wired");
      }
      blocked = await deps.requiresSubscription(organizationId);
    } catch (err) {
      console.error("auth-macro: requiresSubscription failed (treating as unavailable)", {
        organizationId,
        err,
      });
      throw new AuthError(
        503,
        "Billing check is temporarily unavailable. Please try again in a moment.",
        "BILLING_CHECK_UNAVAILABLE",
      );
    }
    if (blocked) {
      throw new AuthError(
        402,
        "Complete your subscription to access this workspace.",
        "SUBSCRIPTION_REQUIRED",
      );
    }
  }

  return {
    // Impersonation provenance travels with the principal so platform
    // authority (`isAppAdmin`) can refuse it; anything but an explicit
    // null/absent `impersonatedBy` counts as impersonated.
    principal: { kind: "session" as const, sessionId: session.session.id, impersonated: session.session.impersonatedBy != null },
    user: session.user,
    session: session.session,
    member: activeMember,
    organizationId,
    // A successful strict request gate is stronger than the legacy file-write
    // billing policy. Downstream authorizers can reuse that verdict instead of
    // loading and interpreting the same organization row again.
    billingAuthorized: !opts.skipBillingCheck,
  };
}

// C/1 PAT audit metadata lives in services/audit.service.ts, so services that
// write audit rows in their own transactions apply the same facts.
export { tokenAuditMetadata } from "../services/audit.service";
import { tokenAuditMetadata } from "../services/audit.service";

// Canonical definition lives in services/audit.service.ts so the
// service layer never imports a middleware type — re-exported here for
// existing consumers.
export type { BoundAuditEvent } from "../services/audit.service";

export type AuthenticatedRequestContext = (Awaited<ReturnType<typeof getRequestAuthContext>> | AuthorizedApiTokenContext | PlatformApiTokenContext) & {
  audit: (event: BoundAuditEvent) => Promise<void>;
};

export type AuthenticateRequest = (
  opts?: AuthContextOptions,
) => Promise<AuthenticatedRequestContext>;

/** Elysia auth chokepoint. `authenticate()` is lazy, so this plugin is safe to
 * register on route groups that also contain anonymous endpoints. The macro
 * form is available for new routes; migrated handlers can use the derived
 * function without repeating error translation. */
export function createAuthPlugin(auth: Auth, auditService?: AuditService, deps?: AuthPluginDeps) {
  // AUTH_ENABLED is startup configuration. Capture it with the app/plugin
  // instead of consulting mutable process state on every request. Besides
  // matching production semantics, this keeps independently-booted test apps
  // isolated when one suite exercises the explicit dev-bypass configuration.
  const authEnabled = isAuthEnabled();

  const resolveContext = async (request: Request, opts: AuthContextOptions) => {
    const tokenContext = authorizedApiTokenContext(request, deps?.apiTokenPolicy);
    if (!tokenContext) return getRequestAuthContext(auth, request.headers, opts, authEnabled, deps);
    if (!deps?.apiTokenPolicy) throw new CredentialPolicyError("AUTH_METHOD_NOT_ALLOWED");
    // K/1 decision 2: the literal `platform` billing exemption, admitted only
    // for a context the boundary built from a registered `platform`-mode
    // route policy. It is never billing authorization for any other route.
    if (isPlatformApiTokenContext(tokenContext)) {
      // K/1b: a proof-required platform context reaches a handler only after
      // the boundary's gate redeemed an action proof for it (as below).
      if (tokenContext.proofRequired === true && tokenContext.actionProof !== true) throw new CredentialPolicyError("ACTION_REAUTH_REQUIRED");
      deps.apiTokenPolicy.requirePermission(tokenContext, opts.permission ?? null);
      return tokenContext;
    }
    if (!tokenContext.billingAuthorized) throw new CredentialPolicyError("AUTH_METHOD_NOT_ALLOWED");
    // Defense in depth for §5.1: a proof-required context reaches a handler
    // only after the boundary's gate redeemed an action proof for it.
    if (tokenContext.proofRequired === true && tokenContext.actionProof !== true) throw new CredentialPolicyError("ACTION_REAUTH_REQUIRED");
    deps.apiTokenPolicy.requirePermission(tokenContext, opts.permission ?? null);
    return tokenContext;
  };

  // Elysia deduplicates named plugins by name + seed. Route groups that only
  // authenticate and groups that also emit audit events intentionally close
  // over different capabilities, so they must not collapse to the same plugin
  // instance when both are mounted on one app.
  //
  // The derive is `scoped`: `authenticate` reaches the route group that
  // mounts this plugin (and the sub-apps it composes) — never sibling
  // groups. As `global`, the last-mounted copy won app-wide, so an auth-only
  // group silently replaced the audit-bound `authenticate` of every group
  // mounted after it (groups 500 / shares 400 in production, see #181).
  // A route group that forgets to mount this plugin now has no
  // `authenticate` at all and fails closed (500), rather than borrowing a
  // neighbour's.
  return new Elysia({
    name: "filestor-auth-context",
    seed: auditService ? "audit-bound" : "auth-only",
  })
    .derive({ as: "scoped" }, ({ request }) => ({
      authenticate: async (opts: AuthContextOptions = {}) => {
        const tokenContext = authorizedApiTokenContext(request, deps?.apiTokenPolicy);
        const context = await resolveContext(request, opts);
        const audit = (event: BoundAuditEvent): Promise<void> => {
          if (!auditService) {
            throw new Error("Audit service is not registered for this route group");
          }
          return auditService.log({
            ...event,
            organizationId: context.organizationId,
            actorUserId: context.user.id,
            actorRole: context.member.role,
            ...auditRequestContext(request),
            // Non-overridable C/1 metadata; J/4 adds only the boolean
            // `actionProof` (decision 10), never the request ID.
            ...(tokenContext ? { metadata: tokenAuditMetadata(event.metadata, tokenContext.principal.tokenId,
              "actionProof" in tokenContext && tokenContext.actionProof === true) } : {}),
          });
        };
        return { ...context, audit };
      },
    }))
    .macro({
      auth: (opts: true | AuthContextOptions) => ({
        resolve: async ({ request }) => ({
          authContext: await resolveContext(request, opts === true ? {} : opts),
        }),
      }),
    })
    .onError({ as: "global" }, ({ error, set }) => {
      const credentialError = credentialErrorResponse(error, set);
      if (credentialError) return credentialError;
      if (error instanceof AuthError) {
        set.status = error.statusCode;
        return { error: error.message, ...(error.code ? { code: error.code } : {}) };
      }
      if (error instanceof AgentOfflineError) {
        set.status = 503;
        return { error: error.message };
      }
      // Domain errors — every existing typed error is inventoried in
      // domain-error-response.ts so a slice can drop a per-handler catch
      // without the response downgrading to 500. Context-specific
      // mappings (share masking, WS closes, 200-shaped payloads) stay
      // per-handler by design.
      return applyDomainError(error, set);
    });
}

export type ResponseStatusSet = { status?: number | string };
