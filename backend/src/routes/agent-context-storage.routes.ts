import { expected, identifier, params } from "../middleware/context-input";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AgentContextService } from "../services/agent-context.service";
import type { AuditService } from "../services/audit.service";
import { toContextStorage } from "./presenters/agent-context.presenter";

export function createAgentContextStorageRoutes(auth: Auth, service: AgentContextService, audit: AuditService, deps: AuthPluginDeps) {
  const manage = { permission: { roots: ["manage"] } };
  return new Elysia({ prefix: "/storage" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("agent-context.storage"))
    .onBeforeHandle(({ set }) => { set.headers["cache-control"] = "private, no-store"; })
    .get("", async ({ authenticate }) => toContextStorage(await service.storage(await authenticate())), apiTokenUnavailable)
    .post("", async ({ authenticate, body, set }) => {
      await service.attach(await authenticate(manage), body.expected, body.rootId);
      set.status = 204;
    }, { ...apiTokenUnavailable, body: t.Object({ expected, rootId: identifier }, { additionalProperties: false }) })
    .delete("/:id", async ({ authenticate, params, body, set }) => {
      await service.detach(await authenticate(manage), body.expected, params.id);
      set.status = 204;
    }, { ...apiTokenUnavailable, params, body: t.Object({ expected }, { additionalProperties: false }) });
}
