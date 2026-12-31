import { captureFileTargets } from "../middleware/agent-context-delivery";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
// Write-side file controllers. Thin: resolve auth context, apply the
// transport body caps, delegate the use-case to FilesService. Typed
// errors (exclusive-create collision 409, unsupported move/copy 400,
// upload over the file cap 413) map in services/errors.ts. Mounted by
// files.routes.ts.
import { Elysia, t } from "elysia";
import type { CreateEntryRequest, MoveEntryRequest, RenameEntryRequest } from "@filestor/shared/contracts";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { FilesService } from "../services/files.service";
import type { AuditService } from "../services/audit.service";
import {
  getMaxRequestBodyBytes,
  getMaxUploadBytes,
  maybeRejectOversizedBody,
} from "../security";

/** The slice of FilesService the write controllers consume. */
export type FilesWriteSurface = Pick<
  FilesService,
  | "createEntry"
  | "rename"
  | "move"
  | "copy"
  | "deleteEntry"
  | "bulkDelete"
  | "saveUpload"
  | "updateTextFile"
>;

export interface FilesWriteRouteDeps {
  files: FilesWriteSurface;
  audit: AuditService;
  authDeps: AuthPluginDeps;
}

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_WRITE = { transform: captureFileTargets, detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["files:write"], permission: { files: ["write"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

export function createFilesWriteRoutes(auth: Auth, deps: FilesWriteRouteDeps) {
  const { files, audit } = deps;
  return new Elysia()
    .use(createAuthPlugin(auth, audit, deps.authDeps))
    // Pre-handler body-size guard. Runs in onRequest (BEFORE Elysia's
    // body parsing AND schema validation) so a 5 GB Content-Length on
    // an upload route returns 413 immediately without buffering the
    // body or burning a 422 schema error first. Bun.serve's
    // maxRequestBodySize is the primary defense at the transport
    // layer; this is defense-in-depth for code paths that bypass it
    // (e.g. Elysia's `app.handle()` in-memory tests).
    //
    // The cap here is `getMaxRequestBodyBytes()` (= MAX_UPLOAD_BYTES *
    // 1.05), NOT `getMaxUploadBytes()`. Multipart form-data adds
    // overhead (boundary lines, Content-Disposition headers,
    // field name/value framing) that pushes a file at the upload
    // limit's Content-Length over the strict cap. Using the request-
    // body cap here matches what Bun.serve enforces at the transport;
    // the parsed-file cap stays at `getMaxUploadBytes()` in the
    // handler below, which sees the actual file size after multipart
    // unwrapping. (PR review follow-up on #61.)
    .onRequest(({ request, set }) => {
      const pathname = new URL(request.url).pathname;
      const isHeavy = pathname === "/api/files/upload" || pathname === "/api/files/text";
      if (!isHeavy) return;
      const rejected = maybeRejectOversizedBody(request.headers, getMaxRequestBodyBytes());
      if (rejected) {
        set.status = 413;
        return rejected;
      }
    })
    .post(
      "/api/files/create",
      async ({ authenticate, body, set }) => {
        const ctx = await authenticate();
        const { parentPath, name, type, exclusive }: CreateEntryRequest = body;
        const created = await files.createEntry(ctx, parentPath, name, type, exclusive);
        set.status = 201;
        return created;
      },
      { ...TOKEN_WRITE,
        body: t.Object({
          parentPath: t.String(),
          name: t.String(),
          type: t.Union([t.Literal("file"), t.Literal("directory")]),
          exclusive: t.Optional(t.Boolean()),
        }),
      }
    )
    .put(
      "/api/files/rename",
      async ({ authenticate, body }) => {
        const ctx = await authenticate();
        const { path, newName, exclusive }: RenameEntryRequest = body;
        return files.rename(ctx, path, newName, exclusive);
      },
      { ...TOKEN_WRITE, body: t.Object({ path: t.String(), newName: t.String(), exclusive: t.Optional(t.Boolean()) }) }
    )
    .put(
      "/api/files/move",
      async ({ authenticate, body }) => {
        const ctx = await authenticate();
        const { sourcePath, targetDir, exclusive }: MoveEntryRequest = body;
        return files.move(ctx, sourcePath, targetDir, exclusive);
      },
      { ...TOKEN_WRITE, body: t.Object({ sourcePath: t.String(), targetDir: t.String(), exclusive: t.Optional(t.Boolean()) }) }
    )
    .put(
      "/api/files/copy",
      async ({ authenticate, body }) => {
        const ctx = await authenticate();
        return files.copy(ctx, body.sourcePath, body.targetDir);
      },
      { ...TOKEN_WRITE, body: t.Object({ sourcePath: t.String(), targetDir: t.String() }) }
    )
    .delete(
      "/api/files/delete",
      async ({ authenticate, body }) => {
        const ctx = await authenticate();
        await files.deleteEntry(ctx, body.path);
        return { ok: true };
      },
      { ...TOKEN_WRITE, body: t.Object({ path: t.String() }) }
    )
    .post(
      "/api/files/upload",
      async ({ authenticate, body, set }) => {
        // Content-Length pre-check happens in the route-group onRequest
        // hook above — runs BEFORE body parsing so an oversized request
        // 413s without materializing into memory. The service re-checks
        // body.file.size against the file cap AFTER authorizing (403 wins
        // over 413) and before buffering — defense-in-depth for chunked
        // uploads that omit Content-Length (the transport-layer cap on
        // Bun.serve catches those at the socket).
        const ctx = await authenticate();
        const exclusive =
          body.exclusive === true
          || body.exclusive === "true"
          || body.exclusive === "1";
        const uploaded = await files.saveUpload(ctx, body.targetDir, body.file, {
          maxBytes: getMaxUploadBytes(),
          exclusive,
        });
        set.status = 201;
        return uploaded;
      },
      { ...TOKEN_WRITE,
        body: t.Object({
          targetDir: t.String(),
          file: t.File(),
          // FormData may send booleans as strings; accept both.
          exclusive: t.Optional(t.Union([t.Boolean(), t.String()])),
        }),
      }
    )
    .put(
      "/api/files/text",
      async ({ authenticate, body, set }) => {
        // Body-size cap handled in onRequest above. The byteLength
        // check below catches edge cases where Content-Length wasn't
        // sent (chunked) but the parsed content is still oversized.
        const maxUploadBytes = getMaxUploadBytes();
        const ctx = await authenticate();
        const content = new TextEncoder().encode(body.content);
        if (content.byteLength > maxUploadBytes) {
          set.status = 413;
          return { error: `File exceeds the ${maxUploadBytes} byte upload limit` };
        }
        return files.updateTextFile(ctx, body.path, content, body.content);
      },
      { ...TOKEN_WRITE, body: t.Object({ path: t.String(), content: t.String() }) }
    )
    .post(
      "/api/files/bulk-delete",
      async ({ authenticate, body }) => {
        const ctx = await authenticate();
        return { results: await files.bulkDelete(ctx, body.paths) };
      },
      { ...TOKEN_WRITE, body: t.Object({ paths: t.Array(t.String()) }) }
    );
}
