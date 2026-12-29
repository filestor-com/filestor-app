import { toAuditLog } from "./presenters/audit.presenter";
import { apiTokenActionProofGate, apiTokenActionReviewedState } from "../middleware/api-token-boundary";
import { CredentialPolicyError, type ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { ApiTokenActionProofError } from "../services/api-token-action-proof.service";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { AuditService } from "../services/audit.service";
import { DomainError, ValidationError } from "../services/errors";

/**
 * Two surfaces here:
 *
 *  Per-org audit listing (`GET /api/audit-log`) — owner/admin of the
 *  active org can read their own events. The shared auth permission gate
 *  applies the same authority threshold as the rest of the management UI.
 *
 *  Platform retention (`GET|PATCH /api/admin/audit-settings`) —
 *  app_admin only, enforced inside the service (`retentionSettings` /
 *  `updateRetentionDays`). Retention is a platform policy decision, not
 *  a per-org choice (a tenant changing their own retention would defeat
 *  the point of the audit log).
 */
/** An absent filter is null; a present one must be a real date — an
 *  Invalid Date would otherwise reach the query builder and 500. */
function parseDateParam(name: string, value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ValidationError(`Invalid ${name} date`);
  return date;
}

// Explicit C/3 policies; all domain and provider checks remain in place.

const TOKEN_ORG_AUDIT = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["audit:read"], permission: { organization: ["update"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };
// K/1a (docs/design/api-token-platform-authority.md §6.1): the retention read
// on `platform:audit:read`, behind the live token platform predicate, with no
// workspace billing gate.
const TOKEN_PLATFORM_RETENTION_READ = { detail: { "x-filestor-api-token": {
  mode: "platform", operation: "audit.getRetention", scopes: ["platform:audit:read"], permission: null,
  billing: "platform", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };
// K/1b (§6.3): the retention change on `platform:audit:manage`,
// proof-required through its J/4 platform descriptor.
const TOKEN_PLATFORM_RETENTION_UPDATE = { detail: { "x-filestor-api-token": {
  mode: "platform", operation: "audit.updateRetention", scopes: ["platform:audit:manage"], permission: null,
  billing: "platform", humanProof: "required",
} satisfies ApiTokenRoutePolicy }, beforeHandle: apiTokenActionProofGate };

export function createAuditRoutes(auth: Auth, auditService: AuditService, authDeps: AuthPluginDeps) {
  // Audit-bound for uniformity with every other route group (these
  // handlers don't emit). The plugin's derive is scoped per group, so an
  // auth-only plugin here would no longer affect other groups (#181).
  const app = new Elysia().use(createAuthPlugin(auth, auditService, authDeps));

  app.get(
    "/api/audit-log",
    async ({ authenticate, query }) => {
      const { organizationId } = await authenticate({
        permission: { organization: ["update"] },
        forbiddenMessage: "Only owners or admins can read the audit log",
      });
      const limit = query.limit ? Number.parseInt(query.limit, 10) : 50;
      const before = parseDateParam("before", query.before);
      const since = parseDateParam("since", query.since);
      return toAuditLog(await auditService.listOrganizationLog({
        organizationId,
        actorUserId: query.actor ?? null,
        action: query.action ?? null,
        since,
        before,
        beforeId: query.beforeId ?? null,
        limit: Number.isFinite(limit) ? limit : 50,
      }));
    },
    { ...TOKEN_ORG_AUDIT,
      query: t.Object({
        actor: t.Optional(t.String()),
        action: t.Optional(t.String()),
        since: t.Optional(t.String()),
        before: t.Optional(t.String()),
        beforeId: t.Optional(t.String()),
        limit: t.Optional(t.String()),
      }),
    },
  );

  app.get("/api/admin/audit-settings", async ({ authenticate }) => {
    const ctx = await authenticate();
    return auditService.retentionSettings(ctx);
  }, TOKEN_PLATFORM_RETENTION_READ);

  app.patch(
    "/api/admin/audit-settings",
    async ({ authenticate, body, request, set }) => {
      const ctx = await authenticate();
      try {
        // K/1b: a redeemed token update carries its reviewed-state verifier.
        return await auditService.updateRetentionDays(ctx, body.retentionDays, apiTokenActionReviewedState(request));
      } catch (err) {
        // DomainErrors (ForbiddenError → 403), credential refusals and J/4
        // proof outcomes (409/503) map via the global onError; only the
        // retention-range validation lands here (400).
        if (err instanceof DomainError || err instanceof CredentialPolicyError || err instanceof ApiTokenActionProofError) throw err;
        set.status = 400;
        return { error: (err as Error).message };
      }
    },
    { ...TOKEN_PLATFORM_RETENTION_UPDATE,
      body: t.Object({
        retentionDays: t.Number(),
      }),
    },
  );

  return app;
}
