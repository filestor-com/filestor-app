import { ValidationError } from "../services/errors";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import {
  SharesService,
  ProviderUnsupportedError,
  ShareTargetUnavailableError,
  type PublicShareService,
} from "../services/shares.service";
import type { FileSystemService } from "../services/filesystem.service";
import { type AuditService } from "../services/audit.service";
import { type BillingWriteGate } from "../services/access-policy.service";
import { NotFoundError } from "../services/errors";
import { toCreatedShare, toListedShare, toPublicShareInfo } from "./presenters/share.presenter";
import {
  createPublicLinkRateLimiter,
  resolvePublicLinkSource,
  resolvePublicLinkOr404,
  validatePublicLinkExpiry,
} from "../middleware/public-link-adapter";
import { publicAppBaseUrl } from "../utils/public-url";

/**
 * Public share-link routes.
 *
 * Auth'd routes:
 *   POST   /api/shares                — create
 *   GET    /api/shares                — list mine (`?scope=organization`:
 *                                        every link, session managers only)
 *   GET    /api/shares/for-path?path= — list active on a file
 *   DELETE /api/shares/:id            — revoke (creator OR admin)
 *
 * Listing and revocation skip the session subscription check so a lapsed
 * workspace can still end its public links; creation and for-path don't.
 *
 * Public routes (mounted before /api/auth/* catch-all, in index.ts):
 *   GET    /api/share/:token/info     — metadata for the download page
 *   GET    /api/share/:token/download — 302 to a fresh R2 presigned URL
 *
 * Why split into two factory functions? The public routes have no
 * session context and don't need any of the auth-dependent services
 * the authenticated routes wire up. Splitting also keeps mounting in
 * index.ts honest: the public set goes before the /api/auth/* wall;
 * the authed set goes after.
 */
// Explicit C/3 policies; all domain and provider checks remain in place.

const TOKEN_SHARE_CREATE = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["shares:create"], permission: { files: ["write"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_SHARE_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["shares:read"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_SHARE_PATH_READ = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["shares:read"], permission: { files: ["write"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_LINK_REVOKE = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["links:revoke"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

export function createSharesRoutes(
  auth: Auth,
  sharesService: SharesService,
  fsService: FileSystemService,
  auditService: AuditService,
  authDeps: AuthPluginDeps,
  billingWriteGate: BillingWriteGate,
) {
  return new Elysia()
    .use(createAuthPlugin(auth, auditService, authDeps))
    .post(
      "/api/shares",
      async ({ authenticate, body, set }) => {
        const ctx = await authenticate();
        const { organizationId, member, billingAuthorized } = ctx;
        // Require an explicit expiry — `undefined` is NOT silently
        // coerced to `null`. A client that forgets the field should
        // get a 400, not an accidental never-expires share. `null`
        // is still allowed but must be passed deliberately.
        if (!validatePublicLinkExpiry(body.expiresInSeconds, set)) {
          return { error: "Invalid expiry option" };
        }
        const source = await resolvePublicLinkSource({
          organizationId, member, billingAuthorized, path: body.path,
          fsService, billingWriteGate, set,
          missingMessage: "File not found",
          nonFileMessage: "Only files can be shared",
        });
        if (!source.ok) return source.response;
        try {
          const row = await sharesService.createShare(ctx, {
            filePath: body.path,
            downloadFilename: source.filename,
            expiresInSeconds: body.expiresInSeconds,
          });
          return toCreatedShare(row, publicAppBaseUrl());
        } catch (err) {
          // Emit a stable error code for the "agent-backed, not
          // supported" case so the UI can branch on the response
          // shape rather than substring-matching the message. Catching
          // by class (not regex) keeps the typed-code wiring stable
          // across edits to the service's error copy.
          if (err instanceof ProviderUnsupportedError) {
            set.status = 400;
            return { error: err.message, code: err.code };
          }
          if (err instanceof ValidationError) {
            set.status = 400;
            return { error: err.message };
          }
          console.error("Share creation failed:", err);
          set.status = 500;
          return { error: "Couldn't create share" };
        }
      },
      { ...TOKEN_SHARE_CREATE,
        // Note: `expiresInSeconds` is NOT optional — callers must pass
        // a value from the shared public-link expiry policy (`null` for never).
        // Omitting it is rejected at validation rather than silently
        // creating a never-expires share.
        body: t.Object({
          path: t.String(),
          expiresInSeconds: t.Union([t.Number(), t.Null()]),
        }),
      },
    )
    .get(
      "/api/shares",
      async ({ authenticate, query }) => {
        // Billing-exempt for sessions so a lapsed workspace can still find
        // and end its public links; tokens keep the policy's strict billing
        // (docs/design/share-revocation-billing-exempt.md). The service
        // scopes every row to the active org and owns the scope decision.
        const ctx = await authenticate({ skipBillingCheck: true });
        const rows = await sharesService.listShares(ctx, query.scope);
        return { shares: rows.map((r) => toListedShare(r)) };
      },
      { ...TOKEN_SHARE_READ,
        query: t.Object({
          scope: t.Optional(t.Union([t.Literal("mine"), t.Literal("organization")])),
        }),
      },
    )
    .get(
      "/api/shares/for-path",
      async ({ authenticate, query }) => {
        const ctx = await authenticate();
        const rows = await sharesService.listActiveForPath(ctx, query.path);
        return { shares: rows.map((r) => toListedShare(r)) };
      },
      { ...TOKEN_SHARE_PATH_READ, query: t.Object({ path: t.String() }) },
    )
    .delete(
      "/api/shares/:id",
      async ({ authenticate, params, set }) => {
        // Billing-exempt for sessions, like listing above; the
        // creator-or-admin rule stays in SharesService.revoke.
        const ctx = await authenticate({ skipBillingCheck: true });
        try {
          await sharesService.revokeShare(ctx, params.id);
        } catch (err) {
          if (err instanceof NotFoundError) {
            set.status = 404;
            return { error: "Share not found" };
          }
          throw err;
        }
        return { ok: true };
      },
      { ...TOKEN_LINK_REVOKE, params: t.Object({ id: t.String() }) },
    );
}

/** Public (unauthenticated) endpoints. Token in the URL is the only
 *  authorization material. Mounted BEFORE the /api/auth/* wall in
 *  index.ts so the auth handler doesn't intercept. */
export function createPublicShareRoutes(
  publicShares: PublicShareService,
) {
  // Per-IP cap on anonymous share traffic. Without this, a leaked
  // 32-char token plus a few thousand requests can rack up egress on
  // the workspace's R2/S3 bill (the 302 hands off to a presigned URL,
  // so we don't see the bytes — only the redirect bursts). Both
  // endpoints share the bucket so /info + /download together count
  // toward the same budget. Overridable via env for operators with
  // unusual traffic patterns.
  const rateLimit = createPublicLinkRateLimiter();
  return new Elysia()
    .get(
      "/api/share/:token/info",
      async ({ params, set, request }) => {
        const limited = rateLimit(request);
        if (limited) return limited;
        const info = await resolvePublicLinkOr404(() => publicShares.getInfo(params.token), set);
        return info ? toPublicShareInfo(info) : { error: "Share unavailable" };
      },
      { ...apiTokenUnavailable, params: t.Object({ token: t.String() }) },
    )
    .get(
      "/api/share/:token/download",
      async ({ params, set, request }) => {
        const limited = rateLimit(request);
        if (limited) return limited;
        try {
          const signed = await resolvePublicLinkOr404(() => publicShares.signDownload(params.token), set);
          return signed ? new Response(null, { status: 302, headers: { Location: signed } }) : { error: "Share unavailable" };
        } catch (error) {
          if (error instanceof ShareTargetUnavailableError) {
            set.status = 404;
            return { error: error.message };
          }
          throw error;
        }
      },
      { ...apiTokenUnavailable, params: t.Object({ token: t.String() }) },
    );
}
