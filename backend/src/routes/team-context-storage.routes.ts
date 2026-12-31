import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { TeamContextService } from "../services/team-context.service";
import { identifier, params, uuid } from "../middleware/context-input";
import { toTeamStorage } from "./presenters/team-context.presenter";

const strict = { additionalProperties: false };
const actor = { userId: identifier, organizationId: identifier };
const expected = t.Object({ ...actor, databaseId: uuid }, strict);

export function createTeamContextStorageRoutes(auth: Auth, service: TeamContextService, audit: AuditService, deps: AuthPluginDeps) {
  const manage = { permission: { roots: ["manage"] } };
  return new Elysia({ prefix: "/storage" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("team-context.storage"))
    .get("", async ({ authenticate }) => toTeamStorage(await service.storage(await authenticate())), apiTokenUnavailable)
    .post("", async ({ authenticate, body, set }) => {
      await service.attach(await authenticate(manage), body.expected, body.rootId);
      set.status = 204;
    }, { ...apiTokenUnavailable, body: t.Object({ expected: t.Object({ ...actor, databaseId: t.Null() }, strict), rootId: identifier }, strict) })
    .delete("/:databaseId", async ({ authenticate, params, body, set }) => {
      await service.detach(await authenticate(manage), body.expected, params.databaseId);
      set.status = 204;
    }, { ...apiTokenUnavailable, params: t.Object({ databaseId: uuid }), body: t.Object({ expected }, strict) });
}
