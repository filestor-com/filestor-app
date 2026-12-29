/**
 * Factory for the Better Auth request handler used by both
 * `src/index.ts` and the test harness in `tests/helpers/auth-app.ts`.
 *
 * Centralizing this here keeps the harness from drifting from
 * production wiring — every cross-cutting concern attached to the
 * Better Auth catch-all (rate-limit, security headers, attempt
 * tracking, audit hook) lives in one place and runs the same way in
 * both contexts.
 */
import type { Auth } from "../auth";
import { authRateLimitAccount, maybeRateLimitAuthRequest, recordAuthAttempt, withSecurityHeaders } from "../security";
import type { AuditService } from "../services/audit.service";
import { auditActionForOrgMemberPath, recordOrgMemberAudit } from "./audit-auth";
import { projectInvitationIds } from "./invitation-id-projection";
import { refuseOrganizationUpdate } from "./organization-update-guard";
import type { InvitationIdVisibilityService } from "../services/invitation-id-visibility";
import {
  authAuditEventForPath,
  authAuditEventNeedsBody,
  recordAuthEventAudit,
  resolveAuthAuditPreContext,
  type AuthAuditDeps,
} from "./audit-auth-events";

/** Optional composition-owned observation of the exact detached audit task. */
export type AuthAuditCompletionObserver = (kind: "auth-event" | "member", completion: Promise<void>) => void | PromiseLike<void>;

export interface AuthHandlerDeps extends AuthAuditDeps {
  invitationIdVisibility: Pick<InvitationIdVisibilityService, "idsVisible">;
}

export function createAuthHandler(
  auth: Auth,
  auditService: AuditService,
  authAuditDeps: AuthHandlerDeps,
  dispatch: (request: Request) => Promise<Response> = request => auth.handler(request),
  observeAuditCompletion?: AuthAuditCompletionObserver,
) {
  // Production callers omit this hook. Observation is synchronous, but neither
  // the task nor an observer result is awaited by the HTTP response path.
  const observe = (kind: "auth-event" | "member", completion: Promise<void>) => {
    if (!observeAuditCompletion) return;
    try { void Promise.resolve(observeAuditCompletion(kind, completion)).catch(() => {}); }
    catch { /* observer failures cannot alter auth response/error behavior */ }
  };
  const { invitationIdVisibility } = authAuditDeps;
  return async (request: Request): Promise<Response> => {
    const account = await authRateLimitAccount(request);
    const rateLimited = maybeRateLimitAuthRequest(request, account);
    if (rateLimited) {
      return rateLimited;
    }

    // MED-671: Better Auth would write `data.metadata` (the plan) from any
    // admin or owner; plans change only through PUT /api/organization/plan.
    // MED-668: an update with no updatable field would become an empty
    // Drizzle SET and a bare 500. Both are refused before Better Auth runs.
    const refusedOrganizationUpdate = await refuseOrganizationUpdate(request);
    if (refusedOrganizationUpdate) {
      return withSecurityHeaders(refusedOrganizationUpdate);
    }

    // For org-member mutations (invite / cancel / remove / role-change)
    // and the security-relevant auth events (sign-in / sign-out /
    // password-reset / 2FA toggles), Better Auth's catch-all handles the
    // work but has no native audit hook — and the request body is
    // consumed by `auth.handler`, so we have to clone it BEFORE the
    // handler runs if we want to read `email` / `memberId` / `role` /
    // reset `token` for the audit row. Skipping the clone for non-audit
    // paths avoids reading the body unnecessarily.
    const pathname = new URL(request.url).pathname;
    const auditAction = auditActionForOrgMemberPath(pathname);
    const authEvent = authAuditEventForPath(pathname, request.method);
    let bodyClone: unknown = null;
    if (auditAction || (authEvent && authAuditEventNeedsBody(authEvent))) {
      try {
        bodyClone = await request.clone().json();
      } catch {
        // Malformed body — let Better Auth handle the validation error.
        // We just won't have body-derived audit metadata in that case.
      }
    }

    // Sign-out revokes the session row and reset-password consumes the
    // verification row, so snapshot the actor's identity up front.
    const preContext = authEvent
      ? await resolveAuthAuditPreContext({
          auth,
          request,
          event: authEvent,
          bodyClone,
          deps: authAuditDeps,
        })
      : null;

    const response = withSecurityHeaders(await dispatch(request));
    recordAuthAttempt(request, response, account);

    if (auditAction && response.ok) {
      observe("member", recordOrgMemberAudit({
        auth,
        auditService,
        request,
        bodyClone,
        action: auditAction,
      }));
    }
    if (authEvent) {
      observe("auth-event", recordAuthEventAudit({
        auth,
        request,
        response,
        event: authEvent,
        bodyClone,
        preContext,
        deps: authAuditDeps,
      }));
    }
    // MED-601: recheck live ID visibility on rows Better Auth returned.
    return projectInvitationIds({ auth, visibility: invitationIdVisibility, request, response });
  };
}
