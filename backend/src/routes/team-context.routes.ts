import { Elysia } from "elysia";
import type { Auth } from "../auth";
import { type AuthPluginDeps } from "../middleware/auth-macro";
import type { AuditService } from "../services/audit.service";
import type { TeamContextService } from "../services/team-context.service";
import { createTeamContextInstructionRoutes } from "./team-context-instruction.routes";
import { createTeamContextPolicyRoutes } from "./team-context-policy.routes";
import { createTeamContextStorageRoutes } from "./team-context-storage.routes";

type Deps = [Auth, TeamContextService, AuditService, AuthPluginDeps];
export function createTeamContextRoutes(...deps: Deps) {
  return new Elysia({ prefix: "/api/agent-context/team" })
    .onRequest(({ set, request }) => {
      if (new URL(request.url).pathname.startsWith("/api/agent-context/team")) set.headers["cache-control"] = "private, no-store";
    })
    .use(createTeamContextPolicyRoutes(...deps))
    .use(createTeamContextStorageRoutes(...deps))
    .use(createTeamContextInstructionRoutes(...deps));
}
