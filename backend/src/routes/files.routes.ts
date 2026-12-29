import { apiTokenUnavailable } from "../middleware/api-token-boundary";
// File route composer. The implementation is split across three
// siblings, each taking only the narrowed FilesService surface its
// handlers consume:
//   files-read.routes.ts      — listings, info, content, preview, preview-pdf
//   files-write.routes.ts     — create/rename/move/copy/delete/upload/text/bulk-delete
//   files-versions.routes.ts  — versions/restore/undelete (R2-S3 only)
// This file keeps the shared transport concerns that span all three:
// the deprecated /api/file/* 308 alias.
import { Elysia } from "elysia";
import type { Auth } from "../auth";
import type { FilesService } from "../services/files.service";
import type { AuditService } from "../services/audit.service";
import type { AuthPluginDeps } from "../middleware/auth-macro";
import { createFilesReadRoutes } from "./files-read.routes";
import { createFilesWriteRoutes } from "./files-write.routes";
import { createFilesVersionsRoutes } from "./files-versions.routes";

export interface FilesRouteDeps {
  files: FilesService;
  audit: AuditService;
  authDeps: AuthPluginDeps;
}

export function createFilesRoutes(auth: Auth, deps: FilesRouteDeps) {
  return new Elysia()
    // ── Deprecated singular prefix ──────────────────────────────────────
    // Per-file endpoints historically lived under `/api/file/*` while the
    // collection ops lived under `/api/files/*` — an arbitrary split (both
    // `/api/files/create` and `/api/file/text` operate on ONE file).
    // Everything is unified under `/api/files/*`; this 308 keeps stale
    // frontend bundles working across a deploy. 308 (not 301/302)
    // preserves the request method AND body.
    .all("/api/file/*", ({ request }) => {
      const url = new URL(request.url);
      const target = url.pathname.replace(/^\/api\/file\//, "/api/files/") + url.search;
      return new Response(null, { status: 308, headers: { Location: target } });
    }, apiTokenUnavailable)
    .use(createFilesReadRoutes(auth, {
      files: deps.files,
      audit: deps.audit,
      authDeps: deps.authDeps,
    }))
    .use(createFilesWriteRoutes(auth, {
      files: deps.files,
      audit: deps.audit,
      authDeps: deps.authDeps,
    }))
    .use(createFilesVersionsRoutes(auth, {
      files: deps.files,
      audit: deps.audit,
      authDeps: deps.authDeps,
    }));
}
