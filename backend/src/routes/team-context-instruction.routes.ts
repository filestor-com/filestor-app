import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import type { AuditService } from "../services/audit.service";
import type { TeamContextService } from "../services/team-context.service";
import { entry, identifier, params, type as contextType, uuid } from "../middleware/context-input";
import { toTeamEntry, toTeamList } from "./presenters/team-context.presenter";

const strict = { additionalProperties: false };
const actor = { userId: identifier, organizationId: identifier };
const expected = t.Object({ ...actor, databaseId: uuid }, strict);
const readPolicy = {
  mode: "workspace", scopes: ["context:team:read"], permission: null, billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy;


export function createTeamContextInstructionRoutes(auth: Auth, service: TeamContextService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia()
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("team-context.instructions"))
    .get("", async ({ authenticate, query }) => toTeamList(await service.list(await authenticate(), query.type)), {
      detail: { "x-filestor-api-token": readPolicy },
      query: t.Object({ type: t.Optional(contextType) }, strict),
    })
    .post("", async ({ authenticate, body, set }) => {
      const result = await service.save(await authenticate(), body.expected, body.entry);
      set.status = 201;
      return toTeamEntry(result);
    }, { ...apiTokenUnavailable, body: t.Object({ expected, entry }, strict) })
    .put("/:id", async ({ authenticate, params, body }) => toTeamEntry(await service.save(
      await authenticate(), body.expected, body.entry, { id: params.id, revision: body.revision })),
    { ...apiTokenUnavailable, params, body: t.Object({ expected, revision: uuid, entry }, strict) })
    .delete("/:id", async ({ authenticate, params, body, set }) => {
      await service.remove(await authenticate(), body.expected, params.id, body.revision);
      set.status = 204;
    }, { ...apiTokenUnavailable, params, body: t.Object({ expected, revision: uuid }, strict) });
}
