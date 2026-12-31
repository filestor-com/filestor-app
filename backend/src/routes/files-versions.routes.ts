import { captureFileTargets } from "../middleware/agent-context-delivery";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
// Version-history file controllers (R2/S3 only — agent-backed roots
// report `supported: false` or 400 via the service's domain errors).
// Mounted by files.routes.ts.
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { FilesService } from "../services/files.service";
import type { AuditService } from "../services/audit.service";

/** The slice of FilesService the version controllers consume. */
export type FilesVersionsSurface = Pick<
  FilesService,
  "listVersions" | "restoreVersion" | "undeleteVersion"
>;

export interface FilesVersionsRouteDeps {
  files: FilesVersionsSurface;
  audit: AuditService;
  authDeps: AuthPluginDeps;
}

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["files:read"], permission: { files: ["read"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_WRITE = { transform: captureFileTargets, detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["files:write"], permission: { files: ["write"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

export function createFilesVersionsRoutes(auth: Auth, deps: FilesVersionsRouteDeps) {
  const { files, audit } = deps;
  return new Elysia()
    .use(createAuthPlugin(auth, audit, deps.authDeps))
    // Reads (list versions) follow the same canRead gate as the rest of
    // the file-read endpoints. Writes (restore, undelete) gate on
    // canWriteFiles — both enforced inside FilesService.
    .get(
      "/api/files/versions",
      async ({ authenticate, query }) => {
        const ctx = await authenticate();
        return files.listVersions(ctx, query.path);
      },
      { ...TOKEN_READ, query: t.Object({ path: t.String() }) },
    )
    .post(
      "/api/files/restore",
      async ({ authenticate, body }) => {
        const ctx = await authenticate();
        await files.restoreVersion(ctx, body.path, body.versionId);
        return { ok: true };
      },
      { ...TOKEN_WRITE, body: t.Object({ path: t.String(), versionId: t.String() }) },
    )
    .post(
      "/api/files/undelete",
      async ({ authenticate, body }) => {
        const ctx = await authenticate();
        await files.undeleteVersion(ctx, body.path);
        return { ok: true };
      },
      { ...TOKEN_WRITE, body: t.Object({ path: t.String() }) },
    );
}
