import { apiTokenActionBoundDelete, apiTokenActionProofGate, apiTokenActionProofParamsGate, apiTokenUnavailable } from "../middleware/api-token-boundary";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { Elysia, t } from "elysia";
import type { StorageAgent } from "@filestor/shared/contracts";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { AgentReleaseService } from "../services/agent-release.service";
import type { AgentService } from "../services/agent.service";
import type { AgentTunnelService } from "../services/agent-tunnel.service";
import { maybeRateLimit } from "../security";
import type { AuditService } from "../services/audit.service";
import { toInstallerRelease } from "./presenters/agent-release.presenter";

// Explicit C/3 policies; all domain and provider checks remain in place.

const TOKEN_AGENT_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["agents:read"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_AGENT_CONTROL = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["agents:manage"], permission: { roots: ["manage"] },
  billing: "strict", humanProof: "required",
} satisfies ApiTokenRoutePolicy },
  // J/4.2 proof gate (§5.1 step 6): after validation, before the handler.
  beforeHandle: apiTokenActionProofGate };
// Same policy for a params-only route: its gate never reads (or parses) a body.
const TOKEN_AGENT_CONTROL_PARAMS = { ...TOKEN_AGENT_CONTROL, beforeHandle: apiTokenActionProofParamsGate };

export function createAgentsRoutes(
  auth: Auth,
  agentService: AgentService,
  agentTunnelService: AgentTunnelService,
  agentReleaseService: AgentReleaseService,
  auditService: AuditService,
  authDeps: AuthPluginDeps,
) {
  return new Elysia({ prefix: "/api/agents" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .get("/", async ({ authenticate }) => {
      const { organizationId } = await authenticate();
      return (await agentService.listByOrganization(organizationId)) satisfies StorageAgent[];
    }, TOKEN_AGENT_READ)
    // The installers the enrollment card offers (FIX-3): the newest stable
    // release per os/arch, for anyone who may create an agent. Session-only;
    // the release catalog itself stays platform-only.
    .get("/installers", async ({ authenticate }) => {
      await authenticate({ permission: { roots: ["manage"] } });
      const releases = await agentReleaseService.listInstallerReleases();
      return releases.map(toInstallerRelease);
    }, apiTokenUnavailable)
    .post(
      "/",
      async ({ authenticate, body, set }) => {
        const ctx = await authenticate({
          permission: { roots: ["manage"] },
        });
        set.status = 201;
        return await agentService.createAgent(ctx, body.name, body.tunnelHostname);
      },
      { ...TOKEN_AGENT_CONTROL,
        body: t.Object({
          name: t.String(),
          // Mandatory (docs/design/agent-tunnel-mandatory.md); the service
          // answers 400 TUNNEL_HOSTNAME_REQUIRED/INVALID for a blank or
          // malformed value.
          tunnelHostname: t.String(),
        }),
      },
    )
    .delete(
      "/:id",
      async ({ authenticate, params, request }) => {
        const ctx = await authenticate({
          permission: { roots: ["manage"] },
        });
        await agentService.deleteAgent(ctx, params.id, apiTokenActionBoundDelete(request));
        return { ok: true };
      },
      { ...TOKEN_AGENT_CONTROL_PARAMS, params: t.Object({ id: t.String() }) },
    )
    .put(
      "/:id/tunnel",
      async ({ authenticate, params, body }) => {
        const ctx = await authenticate({
          permission: { roots: ["manage"] },
        });
        const result = await agentTunnelService.setTunnel(
          ctx,
          params.id,
          body.action,
          body.hostname,
        );
        return { ok: true, ...result };
      },
      { ...TOKEN_AGENT_CONTROL,
        params: t.Object({ id: t.String() }),
        body: t.Object({
          action: t.Union([t.Literal("enable"), t.Literal("rotate"), t.Literal("disable")]),
          hostname: t.Optional(t.String()),
        }),
      },
    )
    .post(
      "/enroll",
      async ({ request, body, set }) => {
        // Unauthenticated: the enrollment token is the bearer of trust.
        const limited = maybeRateLimit(
          request,
          "agent-enroll",
          15 * 60 * 1000,
          Number(process.env.RATE_LIMIT_AGENT_ENROLL_MAX ?? 10),
        );
        if (limited) return limited;
        try {
          const result = await agentService.enroll(body.token);
          return result;
        } catch (e) {
          set.status = 401;
          return { error: (e as Error).message };
        }
      },
      { ...apiTokenUnavailable, body: t.Object({ token: t.String({ minLength: 32, maxLength: 256 }) }) },
    );
}
