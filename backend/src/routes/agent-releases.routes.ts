import { createAgentCredentialRateLimiter } from "../middleware/agent-credential-rate-limit";
import { apiTokenActionProofGate, apiTokenActionProofParamsGate, apiTokenActionReviewedState, apiTokenUnavailable } from "../middleware/api-token-boundary";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { Elysia, t } from "elysia";
import type { AgentRelease } from "@filestor/shared/contracts";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { AgentReleaseService } from "../services/agent-release.service";
import type { AgentService } from "../services/agent.service";
import type { AuditService } from "../services/audit.service";
import { toUpdateManifest } from "./presenters/agent-release.presenter";

// K/1a (docs/design/api-token-platform-authority.md §6.1): the catalog read
// on `platform:releases:read`, behind the live token platform predicate, with
// no workspace billing gate.
const TOKEN_PLATFORM_RELEASES_READ = { detail: { "x-filestor-api-token": {
  mode: "platform", operation: "agentReleases.list", scopes: ["platform:releases:read"], permission: null,
  billing: "platform", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };
// K/1b (§6.2–§6.4): publish and delete on `platform:releases:manage`,
// proof-required through their J/4 platform descriptors. The gate is each
// route's first local beforeHandle (census-checked); delete reads no body.
const TOKEN_PLATFORM_RELEASE_PUBLISH = { detail: { "x-filestor-api-token": {
  mode: "platform", operation: "agentReleases.publish", scopes: ["platform:releases:manage"], permission: null,
  billing: "platform", humanProof: "required",
} satisfies ApiTokenRoutePolicy }, beforeHandle: apiTokenActionProofGate };
const TOKEN_PLATFORM_RELEASE_DELETE = { detail: { "x-filestor-api-token": {
  mode: "platform", operation: "agentReleases.delete", scopes: ["platform:releases:manage"], permission: null,
  billing: "platform", humanProof: "required",
} satisfies ApiTokenRoutePolicy }, beforeHandle: apiTokenActionProofParamsGate };

export function createAgentReleasesRoutes(
  auth: Auth,
  agentReleaseService: AgentReleaseService,
  agentService: AgentService,
  // Audit-bound for uniformity with every other route group (these
  // handlers don't emit). The plugin's derive is scoped per group, so an
  // auth-only plugin here would no longer affect other groups (#181).
  auditService: AuditService,
  authDeps: AuthPluginDeps,
) {
  const rateLimitCredentials = createAgentCredentialRateLimiter();
  return new Elysia({ prefix: "/api/agent-releases" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    // Manifest endpoint — the agent polls this from the customer's machine.
    // Authentication is via X-Agent-Id + X-Agent-Secret headers ONLY. The
    // secret intentionally never travels in a query string so it can't land
    // in CDN / proxy access logs.
    .get(
      "/latest",
      async ({ request, query, set }) => {
        const limited = rateLimitCredentials(request);
        if (limited) return limited;
        const id = request.headers.get("x-agent-id");
        const secret = request.headers.get("x-agent-secret");
        if (!id || !secret) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const agent = await agentService.authenticate(id, secret);
        if (!agent) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const result = await agentReleaseService.checkForUpdate(agent.id, query);
        return toUpdateManifest(result);
      },
      { ...apiTokenUnavailable,
        query: t.Object({
          os: t.String(),
          arch: t.String(),
          // The agent's own pinned channel (SEC-18b).
          channel: t.String(),
          currentVersion: t.Optional(t.String()),
        }),
      },
    )
    // Agent reports a successful self-update. Auth via headers only — see
    // /latest above for the rationale.
    .post(
      "/ack",
      async ({ request, set }) => {
        const limited = rateLimitCredentials(request);
        if (limited) return limited;
        const id = request.headers.get("x-agent-id");
        const secret = request.headers.get("x-agent-secret");
        if (!id || !secret) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const agent = await agentService.authenticate(id, secret);
        if (!agent) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        await agentService.markUpdateApplied(agent.id);
        return { ok: true };
      },
      { ...apiTokenUnavailable,
        body: t.Object({
          version: t.String(),
        }),
      },
    )
    // Platform authority only (enforced in the service — ForbiddenError →
    // 403): list releases. Agent releases are a platform-level concern (the
    // operator's signed-binary catalog), not a per-org one.
    .get("/", async ({ authenticate }) => {
      const ctx = await authenticate();
      return (await agentReleaseService.listReleases(ctx)) satisfies AgentRelease[];
    }, TOKEN_PLATFORM_RELEASES_READ)
    // App-admin only: publish a new release. Invalid input → 400
    // (ValidationError via the global mapper). A redeemed token publish
    // carries its reviewed-state verifier; every other request passes none.
    .post(
      "/",
      async ({ authenticate, body, request, set }) => {
        const ctx = await authenticate();
        const created = await agentReleaseService.publishRelease(ctx, {
          version: body.version,
          channel: body.channel,
          os: body.os,
          arch: body.arch,
          url: body.url,
          sha256: body.sha256,
          ed25519Signature: body.ed25519Signature,
          mandatory: body.mandatory,
          releaseNotes: body.releaseNotes,
        }, apiTokenActionReviewedState(request));
        set.status = 201;
        return created satisfies AgentRelease;
      },
      { ...TOKEN_PLATFORM_RELEASE_PUBLISH,
        body: t.Object({
          version: t.String(),
          channel: t.Optional(t.String()),
          os: t.String(),
          arch: t.String(),
          url: t.String(),
          sha256: t.String(),
          ed25519Signature: t.String(),
          mandatory: t.Optional(t.Boolean()),
          releaseNotes: t.Optional(t.String()),
        }),
      },
    )
    // App-admin only: delete (yank) a release. An invalid ID → 400 for
    // both principals (decision 33).
    .delete(
      "/:id",
      async ({ authenticate, params, request }) => {
        const ctx = await authenticate();
        await agentReleaseService.deleteRelease(ctx, params.id, apiTokenActionReviewedState(request));
        return { ok: true };
      },
      { ...TOKEN_PLATFORM_RELEASE_DELETE, params: t.Object({ id: t.String() }) },
    );
}
