import type { Group, GroupAcl, GroupCreated, GroupMember } from "@filestor/shared/contracts";
import { apiTokenActionBoundDelete, apiTokenActionProofGate, apiTokenActionProofParamsGate } from "../middleware/api-token-boundary";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { GroupService } from "../services/group.service";
import type { AuditService } from "../services/audit.service";

// Static role gate, checked by the auth macro BEFORE the billing gate so a
// viewer in a lapsed org gets 403 (not 402) — the pre-refactor precedence.
// GroupService re-asserts the same permission as a backstop.
const MANAGE_GROUPS: AuthContextOptions = { permission: { member: ["create"] } };

// Explicit C/3 policies; all domain and provider checks remain in place.

const TOKEN_GROUP_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["groups:read"], permission: { member: ["create"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_GROUP_CREATE = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["groups:manage"], permission: { member: ["create"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_GROUP_ACCESS = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["groups:manage"], permission: { member: ["create"] },
  billing: "strict", humanProof: "required",
} satisfies ApiTokenRoutePolicy },
  // J/4.2 proof gate (§5.1 step 6): after validation, before the handler.
  beforeHandle: apiTokenActionProofGate };
// Same policy for a params-only route: its gate never reads (or parses) a body.
const TOKEN_GROUP_ACCESS_PARAMS = { ...TOKEN_GROUP_ACCESS, beforeHandle: apiTokenActionProofParamsGate };

export function createGroupsRoutes(
  auth: Auth,
  groupService: GroupService,
  auditService: AuditService,
  authDeps: AuthPluginDeps,
) {
  return new Elysia({ prefix: "/api/groups" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    // Typed errors (ValidationError → 400, ForbiddenError → 403) map via
    // the auth plugin's onError; anything else is a generic 500 that never
    // echoes the raw driver message.
    .use(createUnexpectedErrorMask("groups.routes"))
    .get("/", async ({ authenticate }) => {
      const ctx = await authenticate(MANAGE_GROUPS);
      return (await groupService.listGroups(ctx)) satisfies Group[];
    }, TOKEN_GROUP_READ)
    .post(
      "/",
      async ({ authenticate, body, set }) => {
        const ctx = await authenticate(MANAGE_GROUPS);
        const created = await groupService.createGroup(ctx, body.name);
        set.status = 201;
        return created satisfies GroupCreated;
      },
      { ...TOKEN_GROUP_CREATE, body: t.Object({ name: t.String() }) },
    )
    .delete(
      "/:id",
      async ({ authenticate, params, request }) => {
        const ctx = await authenticate(MANAGE_GROUPS);
        await groupService.deleteGroup(ctx, params.id, apiTokenActionBoundDelete(request));
        return { ok: true };
      },
      { ...TOKEN_GROUP_ACCESS_PARAMS, params: t.Object({ id: t.String() }) },
    )
    // Members --------------------------------------------------------------
    .get(
      "/:id/members",
      async ({ authenticate, params }) => {
        const ctx = await authenticate(MANAGE_GROUPS);
        return (await groupService.listGroupMembers(ctx, params.id)) satisfies GroupMember[];
      },
      { ...TOKEN_GROUP_READ, params: t.Object({ id: t.String() }) },
    )
    .post(
      "/:id/members",
      async ({ authenticate, params, body }) => {
        const ctx = await authenticate(MANAGE_GROUPS);
        await groupService.addGroupMember(ctx, params.id, body.userId);
        return { ok: true };
      },
      { ...TOKEN_GROUP_ACCESS,
        params: t.Object({ id: t.String() }),
        body: t.Object({ userId: t.String() }),
      },
    )
    .delete(
      "/:id/members/:userId",
      async ({ authenticate, params }) => {
        const ctx = await authenticate(MANAGE_GROUPS);
        await groupService.removeGroupMember(ctx, params.id, params.userId);
        return { ok: true };
      },
      { ...TOKEN_GROUP_ACCESS_PARAMS, params: t.Object({ id: t.String(), userId: t.String() }) },
    )
    // ACL ------------------------------------------------------------------
    .get(
      "/:id/acl",
      async ({ authenticate, params }) => {
        const ctx = await authenticate(MANAGE_GROUPS);
        return (await groupService.listGroupAcls(ctx, params.id)) satisfies GroupAcl[];
      },
      { ...TOKEN_GROUP_READ, params: t.Object({ id: t.String() }) },
    )
    .put(
      "/:id/acl",
      async ({ authenticate, params, body }) => {
        const ctx = await authenticate(MANAGE_GROUPS);
        await groupService.grantAcl(
          ctx,
          params.id,
          body.rootId,
          body.permission ?? "viewer",
          body.path ?? "",
        );
        return { ok: true };
      },
      { ...TOKEN_GROUP_ACCESS,
        params: t.Object({ id: t.String() }),
        body: t.Object({
          rootId: t.String(),
          // Grants are read-scope only; "viewer" is the one level (and the
          // default). Writes come from the org role alone.
          permission: t.Optional(t.Literal("viewer")),
          // Folder path within the root the grant applies to.
          // "" / omitted = whole root.
          path: t.Optional(t.String()),
        }),
      },
    )
    // Body-bearing DELETE (path goes in body, not URL, to avoid encoding
    // headaches with slashes).
    .delete(
      "/:id/acl",
      async ({ authenticate, params, body }) => {
        const ctx = await authenticate(MANAGE_GROUPS);
        await groupService.revokeAcl(ctx, params.id, body.rootId, body.path ?? "");
        return { ok: true };
      },
      { ...TOKEN_GROUP_ACCESS,
        params: t.Object({ id: t.String() }),
        body: t.Object({
          rootId: t.String(),
          path: t.Optional(t.String()),
        }),
      },
    );
}
