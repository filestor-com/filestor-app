import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
// Read-side file controllers. Thin: resolve auth context, delegate the
// use-case to FilesService, keep only transport work (streaming bodies,
// presigned redirects, response headers). No storage port here — every
// storage read goes through a FilesService method that authorizes first.
// Mounted by files.routes.ts.
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import type { FilesService } from "../services/files.service";
import type { AuditService } from "../services/audit.service";
import { sanitizeInlineMime } from "./presenters/file.presenter";
import { contentDisposition } from "../utils/content-disposition";

/** The slice of FilesService the read controllers consume. */
export type FilesReadSurface = Pick<
  FilesService,
  | "listDirectory"
  | "listDirectoryPage"
  | "getPdfPreview"
  | "openContent"
  | "getInfo"
  | "getPreview"
>;

export interface FilesReadRouteDeps {
  files: FilesReadSurface;
  audit: AuditService;
  authDeps: AuthPluginDeps;
}

const sortQuery = {
  path: t.String(),
  sort: t.Optional(t.Union([t.Literal("name"), t.Literal("size"), t.Literal("modified"), t.Literal("type")])),
  order: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
};

/**
 * Response headers for a proxied GET /api/files/content body — transport
 * policy, so it lives with the controller rather than in a presenter.
 * Exported for tests.
 */
export function contentResponseHeaders(
  info: { name: string; mimeType?: string | null },
  inline: boolean,
): Record<string, string> {
  // inline=1 callers render the bytes in-page; everything else is a
  // download. Either way the filename* parameter survives non-ASCII
  // names per RFC 5987.
  const disposition = inline ? "inline" : "attachment";
  return {
    "Content-Disposition": contentDisposition(info.name, disposition),
    // For inline responses, neutralize Content-Types the browser would
    // execute in the app's origin (text/html, image/svg+xml, JS, XML).
    // Uploads control extension and therefore the MIME table's output,
    // so without this an editor-role user could plant a same-origin
    // script-execution primitive. See presenters/file.presenter.ts.
    "Content-Type": inline
      ? sanitizeInlineMime(info.mimeType)
      : (info.mimeType ?? "application/octet-stream"),
    // Defense-in-depth: block MIME sniffing regardless of how the
    // downstream stack labels the bytes.
    "X-Content-Type-Options": "nosniff",
  };
}

// Explicit C/2 policy; existing domain authorization still runs in the service.
const TOKEN_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["files:read"], permission: { files: ["read"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

export function createFilesReadRoutes(auth: Auth, deps: FilesReadRouteDeps) {
  const { files, audit } = deps;
  return new Elysia()
    .use(createAuthPlugin(auth, audit, deps.authDeps))
    .get(
      "/api/files",
      async ({ authenticate, query }) => {
        const ctx = await authenticate();
        return files.listDirectory(ctx, query.path, {
          sort: query.sort ?? "name",
          order: query.order ?? "asc",
        });
      },
      { ...TOKEN_READ, query: t.Object(sortQuery) }
    )
    .get(
      "/api/files/page",
      async ({ authenticate, query }) => {
        const ctx = await authenticate();
        return files.listDirectoryPage(
          ctx,
          query.path,
          { sort: query.sort ?? "name", order: query.order ?? "asc" },
          query.cursor ?? null,
          query.limit ?? 200,
        );
      },
      { ...TOKEN_READ,
        query: t.Object({
          ...sortQuery,
          cursor: t.Optional(t.String()),
          limit: t.Optional(t.Numeric({ minimum: 1, maximum: 500 })),
        }),
      },
    )
    .get(
      "/api/files/info",
      async ({ authenticate, query }) => {
        const ctx = await authenticate();
        return files.getInfo(ctx, query.path);
      },
      { ...TOKEN_READ, query: t.Object({ path: t.String() }) }
    )
    .get(
      "/api/files/content",
      async ({ authenticate, query, set }) => {
        const ctx = await authenticate();
        // R2/S3 fast path: 302 to a presigned URL so the browser pulls the
        // bytes straight from the bucket (saves the backend the egress).
        // The client-side Office renderers (mammoth, SheetJS) fetch with
        // credentials:include, and browsers refuse to follow a credentialed
        // cross-origin redirect to an R2 presigned URL (no credentialed-CORS
        // headers) — `inline=1` opts those callers out so the bytes stream.
        const inline = query.inline === "1";
        const content = await files.openContent(ctx, query.path, { inline });
        if (content.kind === "redirect") {
          return new Response(null, {
            status: 302,
            headers: { Location: content.url, "Cache-Control": "no-store" },
          });
        }
        Object.assign(set.headers, contentResponseHeaders(content.info, inline));
        return new Response(content.stream);
      },
      { ...TOKEN_READ, query: t.Object({ path: t.String(), inline: t.Optional(t.Literal("1")) }) }
    )
    .get(
      "/api/files/preview",
      async ({ authenticate, query }) => {
        const ctx = await authenticate();
        return files.getPreview(ctx, query.path);
      },
      { ...TOKEN_READ, query: t.Object({ path: t.String() }) }
    )
    .get(
      "/api/files/preview-pdf",
      async ({ authenticate, query, set }) => {
        // LibreOffice missing / queue saturated (503, + Retry-After) and
        // unconvertible input (415) map in services/errors.ts.
        const ctx = await authenticate();
        const cachePath = await files.getPdfPreview(ctx, query.path);
        set.headers["Content-Type"] = "application/pdf";
        // The disk cache is scoped to (organization, root) and versioned by
        // path+size+mtime, so browser caching adds no win and risks showing
        // stale bytes after a re-save.
        set.headers["Cache-Control"] = "no-store";
        // Stream from disk — the file may be tens of MB and there's no
        // reason to buffer it in the backend process.
        return new Response(Bun.file(cachePath));
      },
      { ...TOKEN_READ, query: t.Object({ path: t.String() }) }
    );
}
