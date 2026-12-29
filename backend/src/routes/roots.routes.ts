import { apiTokenActionBoundDelete, apiTokenActionProofGate, apiTokenActionProofParamsGate } from "../middleware/api-token-boundary";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { Elysia, t } from "elysia";
import { appBaseUrl, type Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import type { RootService } from "../services/root.service";
import type { AuditService } from "../services/audit.service";
import {
  corsCheckToBody,
  createRootInputFromDto,
  toPublicRoot,
  versioningCheckToResponse,
  versioningUpdateToResponse,
} from "./presenters/root.presenter";

/** roots:manage pre-gate for every management handler. It must run inside
 *  authenticate() — before the billing check — so a viewer in a
 *  billing-blocked org gets 403, not 402/503 (the pre-refactor contract).
 *  RootService re-asserts the same permission as defense in depth. */
const MANAGE_ROOTS: AuthContextOptions = { permission: { roots: ["manage"] } };

/** Thin controllers: authenticate → call the use-case → map through
 *  RootPresenter. Audit emission and provider branching live in
 *  RootService; error→HTTP mapping for thrown domain errors lives in the
 *  auth plugin's onError (services/errors.ts). */

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["roots:read"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_PROBE = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["roots:manage"], permission: { roots: ["manage"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

// Storage credentials/bindings, access policy and version-recovery settings
// require the reviewed fresh-human-proof continuation. C/2 does not supply it.
const TOKEN_MUTATION = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["roots:manage"], permission: { roots: ["manage"] },
  billing: "strict", humanProof: "required",
} satisfies ApiTokenRoutePolicy },
  // J/4.2 proof gate (§5.1 step 6): after validation, before the handler.
  beforeHandle: apiTokenActionProofGate };
// Same policy for a params-only route: its gate never reads (or parses) a body.
const TOKEN_MUTATION_PARAMS = { ...TOKEN_MUTATION, beforeHandle: apiTokenActionProofParamsGate };

export function createRootsRoutes(
  auth: Auth,
  rootService: RootService,
  auditService: AuditService,
  authDeps: AuthPluginDeps,
) {
  return new Elysia({ prefix: "/api/roots" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .get("/", async ({ authenticate }) => {
      const ctx = await authenticate();
      // Viewers of restricted roots without ACL grants don't see those
      // roots at all — `listVisibleRoots` hides them. Admins/
      // editors/owners see everything (scope returns { kind: "all" }).
      const roots = await rootService.listVisibleRoots(ctx);
      return roots.map(toPublicRoot);
    }, TOKEN_READ)
    .get("/bootstrap", async ({ authenticate }) => {
      const ctx = await authenticate();
      const { canManage, roots } = await rootService.bootstrap(ctx);
      return { canManage, roots: roots.map(toPublicRoot) };
    }, TOKEN_READ)
    .post(
      "/",
      async ({ authenticate, body, set }) => {
        const ctx = await authenticate(MANAGE_ROOTS);
        const { name, input } = createRootInputFromDto(body);
        const root = await rootService.createRoot(ctx, name, input);
        set.status = 201;
        return toPublicRoot(root);
      },
      { ...TOKEN_MUTATION,
        body: t.Object({
          name: t.String(),
          // provider is required now — there's no implicit "local" default
          // since local-disk storage was removed in migration 0015.
          provider: t.Union([
            t.Literal("r2"),
            t.Literal("s3"),
            t.Literal("agent"),
          ]),
          bucket: t.Optional(t.String()),
          endpoint: t.Optional(t.String()),
          region: t.Optional(t.String()),
          accessKeyId: t.Optional(t.String()),
          secretAccessKey: t.Optional(t.String()),
          prefix: t.Optional(t.String()),
          agentId: t.Optional(t.String()),
          agentRootPath: t.Optional(t.String()),
        })
      }
    )
    .delete(
      "/:id",
      async ({ authenticate, params, request }) => {
        const ctx = await authenticate(MANAGE_ROOTS);
        await rootService.deleteRoot(ctx, params.id, apiTokenActionBoundDelete(request));
        return { ok: true };
      },
      { ...TOKEN_MUTATION_PARAMS, params: t.Object({ id: t.String() }) }
    )
    .patch(
      "/:id",
      async ({ authenticate, params, body }) => {
        const ctx = await authenticate(MANAGE_ROOTS);
        await rootService.updateReadMode(ctx, params.id, body.readMode);
        return { ok: true, readMode: body.readMode };
      },
      { ...TOKEN_MUTATION,
        params: t.Object({ id: t.String() }),
        body: t.Object({
          readMode: t.Union([t.Literal("open"), t.Literal("restricted")]),
        }),
      },
    )
    // --- Versioning ---------------------------------------------------
    // R2/S3 only. Agent-backed roots report `supported: false` so the UI
    // renders the toggle as "not available" — defense-in-depth since the
    // frontend already gates by provider.
    .get(
      "/:id/versioning",
      async ({ authenticate, params, set }) => {
        const ctx = await authenticate(MANAGE_ROOTS);
        const result = await rootService.getVersioning(ctx, params.id);
        const { status, body } = versioningCheckToResponse(result);
        set.status = status;
        return body;
      },
      { ...TOKEN_PROBE, params: t.Object({ id: t.String() }) },
    )
    .patch(
      "/:id/versioning",
      async ({ authenticate, params, body, set }) => {
        const ctx = await authenticate(MANAGE_ROOTS);
        const result = await rootService.updateVersioning(ctx, params.id, body.enabled);
        const { status, body: responseBody } = versioningUpdateToResponse(result);
        set.status = status;
        return responseBody;
      },
      { ...TOKEN_MUTATION,
        params: t.Object({ id: t.String() }),
        body: t.Object({ enabled: t.Boolean() }),
      },
    )
    // --- CORS check ---------------------------------------------------
    // Tells the /storage UI whether the bucket's CORS rules allow the
    // app's origin to issue GET previews. R2/S3 only — agent-backed
    // roots are reported as `supported: false`. Read-only probe; no
    // mutation route paired with it (CORS is configured at the
    // provider dashboard).
    .get(
      "/:id/cors",
      async ({ authenticate, params }) => {
        const ctx = await authenticate(MANAGE_ROOTS);
        const expectedOrigin = appBaseUrl();
        const result = await rootService.checkCors(ctx, params.id, expectedOrigin);
        return corsCheckToBody(result, expectedOrigin);
      },
      { ...TOKEN_PROBE, params: t.Object({ id: t.String() }) },
    );
}
