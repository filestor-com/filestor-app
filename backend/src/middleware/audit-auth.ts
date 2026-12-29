import { auditRequestContext } from "./audit-request-context";
/**
 * Post-hook audit recorder for org-member mutations that flow through
 * Better Auth's catch-all (`/api/auth/organization/*`). Without this,
 * `invite-member` / `cancel-invitation` / `remove-member` /
 * `update-member-role` produce no audit-log rows — the actions are
 * defined in `AUDIT_ACTIONS` but Better Auth has no native hook to emit
 * them, so admin abuse of member roles is invisible to owners reading
 * `/api/audit-log`.
 *
 * Wiring point: `index.ts` clones the request body BEFORE passing to
 * Better Auth (Better Auth's handler consumes the body), then awaits
 * the auth response. On 2xx, this module's `recordOrgMemberAudit`
 * resolves the actor via `getRequestAuthContext` and writes an
 * `auditService.log`. Everything here is fire-and-forget — an audit
 * failure must never fail the user's mutation.
 *
 * Scope: actions where the actor already has an `activeOrganizationId`
 * (the four admin actions above). `accept-invitation` is NOT recorded
 * here because the invitee may not yet have an active org at the
 * moment of acceptance — the corresponding `invite-member` event
 * already gives owners visibility into the membership change.
 */
import type { Auth } from "../auth";
import { getRequestAuthContext } from "./auth-macro";
import {
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditService,
} from "../services/audit.service";

/** Map of Better Auth paths → the AUDIT_ACTIONS slug to record on
 *  success. Listed explicitly (no wildcards) so a future Better Auth
 *  org endpoint doesn't silently get auto-audited under a wrong label. */
const ORG_MEMBER_AUDIT_PATHS: Record<string, AuditAction> = {
  "/api/auth/organization/invite-member": AUDIT_ACTIONS.MemberInviteCreate,
  "/api/auth/organization/cancel-invitation": AUDIT_ACTIONS.MemberInviteCancel,
  "/api/auth/organization/remove-member": AUDIT_ACTIONS.MemberRemove,
  "/api/auth/organization/update-member-role": AUDIT_ACTIONS.MemberRoleChange,
};

export function auditActionForOrgMemberPath(pathname: string): AuditAction | null {
  return ORG_MEMBER_AUDIT_PATHS[pathname] ?? null;
}

/** Pull a small, safe metadata payload from the request body. Whitelisted
 *  fields only — never echo arbitrary JSON into audit metadata (the
 *  body might contain unrelated fields a future Better Auth release adds
 *  that we'd want to review before logging). */
function pickAuditMetadata(action: AuditAction, body: unknown): {
  targetId: string | null;
  metadata: Record<string, unknown> | null;
} {
  if (!body || typeof body !== "object") {
    return { targetId: null, metadata: null };
  }
  const b = body as Record<string, unknown>;
  switch (action) {
    case AUDIT_ACTIONS.MemberInviteCreate: {
      const email = typeof b.email === "string" ? b.email : null;
      const role = typeof b.role === "string" ? b.role : null;
      return { targetId: email, metadata: role ? { role } : null };
    }
    case AUDIT_ACTIONS.MemberInviteCancel: {
      const invitationId = typeof b.invitationId === "string" ? b.invitationId : null;
      return { targetId: invitationId, metadata: null };
    }
    case AUDIT_ACTIONS.MemberRemove: {
      // Better Auth's removeMember accepts `memberIdOrEmail` (the only
      // parameter name in its current API).
      const memberId = typeof b.memberIdOrEmail === "string" ? b.memberIdOrEmail : null;
      return { targetId: memberId, metadata: null };
    }
    case AUDIT_ACTIONS.MemberRoleChange: {
      const memberId = typeof b.memberId === "string" ? b.memberId : null;
      const role = typeof b.role === "string" ? b.role : null;
      return { targetId: memberId, metadata: role ? { role } : null };
    }
    default:
      return { targetId: null, metadata: null };
  }
}

export async function recordOrgMemberAudit(params: {
  auth: Auth;
  auditService: AuditService;
  request: Request;
  bodyClone: unknown;
  action: AuditAction;
}): Promise<void> {
  const { auth, auditService, request, bodyClone, action } = params;
  try {
    // Post-mutation audit read — the billing gate already ran on the
    // original request. Skipping it here also keeps this hook off the
    // billing dep: Better Auth endpoints mount outside createAuthPlugin,
    // so no AuthPluginDeps reach this path.
    const ctx = await getRequestAuthContext(auth, request.headers, { skipBillingCheck: true });
    const { targetId, metadata } = pickAuditMetadata(action, bodyClone);
    await auditService.log({
      organizationId: ctx.organizationId,
      actorUserId: ctx.user.id,
      actorRole: ctx.member.role,
      action,
      targetType: "member",
      targetId,
      metadata,
      ...auditRequestContext(request),
    });
  } catch (err) {
    // Audit must never fail the parent operation. Most-likely failure
    // mode is `getRequestAuthContext` rejecting (session expired
    // between the mutation succeeding and us reading the cookie),
    // which we log + swallow.
    //
    // Suppress one specific noise source: when a test harness tears
    // down its pg pool while a fire-and-forget audit promise is still
    // in flight, every late-arriving audit logs a "Cannot use a pool
    // after calling end" warning that's purely a test-lifecycle
    // artifact, not a real failure. Production never hits this path
    // because the pool only closes during process shutdown.
    if (isClosedPoolError(err)) return;
    const message = (err as Error).message ?? "";
    console.warn("recordOrgMemberAudit failed (swallowed)", {
      action,
      err: message,
    });
  }
}

/** Walk an error's `cause` chain looking for the pg `pg-pool` shutdown
 *  error. Drizzle wraps every DB error in `DrizzleQueryError` whose
 *  `.message` is `"Failed query: ${sql}"` — the underlying pool error
 *  hides one level deeper via `.cause`. */
function isClosedPoolError(err: unknown): boolean {
  const SENTINEL = "Cannot use a pool after calling end on the pool";
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 5; depth++) {
    const e = cur as { message?: string; cause?: unknown };
    if (typeof e.message === "string" && e.message.includes(SENTINEL)) return true;
    cur = e.cause;
  }
  return false;
}
