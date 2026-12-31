import { Elysia } from "elysia";
import type { Auth } from "../auth";
import { type AuthPluginDeps } from "../middleware/auth-macro";
import type { AgentContextService } from "../services/agent-context.service";
import type { AuditService } from "../services/audit.service";
import { createAgentContextInstructionRoutes } from "./agent-context-instruction.routes";
import { createAgentContextStorageRoutes } from "./agent-context-storage.routes";

export function createAgentContextRoutes(auth: Auth, service: AgentContextService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/agent-context" })
    .use(createAgentContextInstructionRoutes(auth, service, audit, deps))
    .use(createAgentContextStorageRoutes(auth, service, audit, deps));
}
