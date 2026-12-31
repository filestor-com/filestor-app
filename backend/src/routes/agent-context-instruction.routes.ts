import { entry, expected, params, type as contextType, uuid } from "../middleware/context-input";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AgentContextService } from "../services/agent-context.service";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import type { AuditService } from "../services/audit.service";
import { toContextEntry, toContextList } from "./presenters/agent-context.presenter";

const readPolicy = {
  mode: "workspace", scopes: ["context:read"], permission: null, billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy;

export function createAgentContextInstructionRoutes(auth: Auth, service: AgentContextService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia()
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("agent-context.routes"))
    .onBeforeHandle(({ set }) => { set.headers["cache-control"] = "private, no-store"; })
    .get("", async ({ authenticate, query }) => toContextList(await service.list(await authenticate(), query.type)), {
      detail: { "x-filestor-api-token": readPolicy },
      query: t.Object({ type: t.Optional(contextType) }, { additionalProperties: false }),
    })
    .post("", async ({ authenticate, body, set }) => {
      const created = await service.create(await authenticate(), body.expected, body.entry);
      set.status = 201;
      return toContextEntry(created);
    }, { ...apiTokenUnavailable, body: t.Object({ expected, entry }, { additionalProperties: false }) })
    .put("/:id", async ({ authenticate, params, body }) =>
      toContextEntry(await service.replace(await authenticate(), body.expected, params.id, body.revision, body.entry)),
    { ...apiTokenUnavailable, params, body: t.Object({ expected, revision: uuid, entry }, { additionalProperties: false }) })
    .delete("/:id", async ({ authenticate, params, body, set }) => {
      await service.remove(await authenticate(), body.expected, params.id, body.revision);
      set.status = 204;
    }, { ...apiTokenUnavailable, params, body: t.Object({ expected, revision: uuid }, { additionalProperties: false }) });
}
