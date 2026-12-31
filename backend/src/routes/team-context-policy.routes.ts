import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { TeamContextService } from "../services/team-context.service";
import { identifier, uuid } from "../middleware/context-input";
import { toTeamStorage } from "./presenters/team-context.presenter";

const strict = { additionalProperties: false };
const actor = { userId: identifier, organizationId: identifier };
const expected = t.Object({ ...actor, databaseId: uuid }, strict);

export function createTeamContextPolicyRoutes(auth: Auth, service: TeamContextService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia()
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("team-context.policy"))
    .put("/policy", async ({ authenticate, body }) =>
      toTeamStorage(await service.policy(await authenticate(), body.expected, body.policyRevision, body.mode)),
    { ...apiTokenUnavailable, body: t.Object({ expected, policyRevision: uuid,
      mode: t.Union([t.Literal("optional"), t.Literal("required")]) }, strict) });
}
