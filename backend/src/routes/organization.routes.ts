import { apiTokenActionProofGate, authorizedApiTokenContext } from "../middleware/api-token-boundary";
import { API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS, type ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import {
  AuthError,
  createAuthPlugin,
  type AuthPluginDeps,
} from "../middleware/auth-macro";
import { isOwnerRole } from "../permissions";
import { maybeRateLimitOwnershipTransfer, sessionClientHeaders } from "../security";
import { type AuditService } from "../services/audit.service";
import { MEMBERS_BLOCK_INDIVIDUAL, type OrganizationPlanService } from "../services/organization-plan.service";
import type { OwnershipTransferService } from "../services/ownership-transfer.service";

export { getOrgPlan, type Plan } from "../services/organization-plan.service";

/** Organization use cases — plan reads/changes via `plans`, the owner
 *  step-up check and the ordered role swap (MED-598) via `ownershipTransfer`,
 *  and the shared auth-plugin billing gate. */
export interface OrganizationRouteDeps {
  plans: OrganizationPlanService;
  ownershipTransfer: OwnershipTransferService;
  authDeps: AuthPluginDeps;
}

/**
 * Step-up verification for org ownership transfer. The basic auth macro
 * already proves "you hold a valid session cookie"; this proves "you also
 * know the current password," which raises the bar significantly when an
 * attacker has session-cookie theft (XSS, session-fixation, lost laptop)
 * but not credential theft. Ownership transfer is irrevocable from the
 * losing side — once a member is promoted to `owner`, the previous owner
 * is demoted to admin and can no longer reverse the change.
 *
 * Verification works by calling Better Auth's `signInEmail` endpoint and
 * treating any non-throw as proof of password match: on success it returns
 * a session token (which we ignore); on a 2FA-enabled account it returns
 * `{ twoFactorRedirect: true }` AFTER the password check passes; on bad
 * password it throws an APIError. OAuth-only users have no `credential`
 * account → throws → ownership transfer denied for them, which matches
 * the conservative posture: an OAuth-only owner must set a password
 * before transferring.
 *
 * The side-effect of an extra session row in the DB per call is
 * negligible (ownership transfer is a rare event) and the cookie is
 * never propagated to the caller since we don't pass response headers
 * through.
 */
async function verifyCurrentPassword(auth: Auth, email: string, password: string, request: Request): Promise<boolean> {
  try {
    await auth.api.signInEmail({ body: { email, password, rememberMe: false }, headers: sessionClientHeaders(request) });
    return true;
  } catch {
    return false;
  }
}

// Explicit C/3 policies; all domain and provider checks remain in place.

const TOKEN_WORKSPACE_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["workspace:read"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

// F/2a (docs/design/api-token-organization-mutations.md §4): the owner-only
// plan change admits a PAT through the same authenticate() path as a
// session — strict billing, the static organization:update gate at the
// boundary and the handler's live owner check. The handler is unchanged.
const SET_PLAN = API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS["organization.setPlan"];
const TOKEN_SET_PLAN = { detail: { "x-filestor-api-token": {
  mode: "organization-mutation", operation: "organization.setPlan", scopes: [SET_PLAN.scope], permission: SET_PLAN.permission,
  billing: SET_PLAN.billing, humanProof: SET_PLAN.humanProof,
} satisfies ApiTokenRoutePolicy } };

// F/2b (§6): a PAT may transfer only with a redeemed J/4 action proof, which
// replaces the session's password step-up. The proof gate is the route's
// first beforeHandle (census-checked).
const TRANSFER = API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS["organization.transferOwnership"];
const TOKEN_TRANSFER = { detail: { "x-filestor-api-token": {
  mode: "organization-mutation", operation: "organization.transferOwnership", scopes: [TRANSFER.scope], permission: TRANSFER.permission,
  billing: TRANSFER.billing, humanProof: TRANSFER.humanProof,
} satisfies ApiTokenRoutePolicy } };
const NOT_OWNER = { error: "Only the organization owner can transfer ownership", code: "FORBIDDEN" } as const;

export function createOrganizationRoutes(
  auth: Auth,
  auditService: AuditService,
  deps: OrganizationRouteDeps,
) {
  const { plans, ownershipTransfer, authDeps } = deps;
  return new Elysia({ prefix: "/api/organization" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .post(
      "/transfer-ownership",
      async ({ request, authenticate, body, set }) => {
        // Independent per-IP rate limiter so password brute-force through
        // this endpoint can't hide behind the missing `/api/auth/sign-in`
        // counter pollution. A PAT never offers a password, and reaches this
        // handler only after the gate spent its human approval, so the
        // limiter (whose 429 would waste that approval) applies to sessions.
        if (!authorizedApiTokenContext(request, authDeps.apiTokenPolicy)) {
          const limited = maybeRateLimitOwnershipTransfer(request);
          if (limited) return limited;
        }

        const context = await authenticate();
        const {
          organizationId,
          member: activeMember,
          user: { id: userId },
          audit,
        } = context;


        // One service use case: owner and self-target checks, the password
        // step-up (its failure audited), the MED-598 ordered role swap and
        // the success audit. The route only maps the outcome.
        const result = await ownershipTransfer.transferOwnership(
          { organizationId, actorUserId: userId, actorMemberId: activeMember.id, actorRole: activeMember.role, targetMemberId: body.memberId },
          context.principal.kind === "apiToken"
            ? { kind: "actionProof", tokenId: context.principal.tokenId, expiresAt: context.principal.expiresAt }
            : { kind: "password", password: body.password, checkPassword: (email, password) => verifyCurrentPassword(auth, email, password, request) },
          audit,
        );
        if (result.kind === "not-owner") {
          set.status = 403;
          return NOT_OWNER;
        }
        if (result.kind === "invalid-token") {
          set.status = 401;
          return { error: "Invalid API token", code: "INVALID_API_TOKEN" };
        }
        if (result.kind === "self-target") {
          set.status = 400;
          return { error: "Choose a different member to receive ownership" };
        }
        if (result.kind === "password-required") {
          set.status = 422;
          return { error: "Password is required" };
        }
        if (result.kind === "step-up-failed") {
          set.status = 401;
          return { error: "Password verification failed" };
        }
        if (result.kind === "target-not-found") {
          set.status = 404;
          return { error: "Member not found" };
        }

        return { ok: true };
      },
      { ...TOKEN_TRANSFER,
        // PAT pre-gate refusals, after the boundary admitted the token and
        // before validation and the proof gate: a password is never accepted
        // through a token, and a transfer that can never execute (not the
        // owner, or the token's own membership as target) creates no action
        // request for a human to approve.
        transform: ({ request, body }) => {
          const tokenContext = authorizedApiTokenContext(request, authDeps.apiTokenPolicy);
          if (!tokenContext) return;
          const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
          if (Object.hasOwn(input, "password")) throw new AuthError(400, "A password is not accepted with an API token", "INVALID_BODY");
          if (!isOwnerRole(tokenContext.member.role)) throw new AuthError(403, NOT_OWNER.error, NOT_OWNER.code);
          if (input.memberId === tokenContext.member.id) throw new AuthError(400, "Choose a different member to receive ownership");
        },
        beforeHandle: [apiTokenActionProofGate],
        body: t.Object({
          memberId: t.String(),
          password: t.Optional(t.String({ minLength: 1 })),
        }),
      },
    )
    .get(
      "/plan",
      async ({ authenticate }) => {
        const { organizationId } = await authenticate();
        return { plan: await plans.getPlan(organizationId) };
      }, TOKEN_WORKSPACE_READ
    )
    .put(
      "/plan",
      async ({ authenticate, body, set }) => {
        const result = await plans.changePlan(await authenticate(), body.plan);
        if (result.kind === "not-owner") {
          set.status = 403;
          return { error: "Only the organization owner can change the plan" };
        }
        if (result.kind === "stripe-required") {
          set.status = 409;
          return { error: "Plan changes go through Stripe Billing when a subscription is active. Open Manage billing in your organization settings to switch plans." };
        }
        if (result.kind === "members-block-individual") {
          set.status = 409;
          return { error: MEMBERS_BLOCK_INDIVIDUAL };
        }
        return { ok: true, plan: result.plan };
      },
      { ...TOKEN_SET_PLAN,
        body: t.Object({
          plan: t.Union([t.Literal("individual"), t.Literal("team")]),
        }),
      },
    );
}
