// Board image routes (docs/design/board-assets.md § Upload and read endpoints,
// A1b). Reads take `boards:read` tokens (I1a) and upload and delete take
// `boards:write` (I1b), both billing-strict. Uploads are multipart with an Idempotency-Key; reads
// stream the private object through the backend with a fixed media type,
// nosniff and no caching; deletes are billing-exempt.
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { BOARD_TOKEN_READ, BOARD_TOKEN_WRITE } from "../middleware/board-token-policies";
import { boardUploadBody } from "../middleware/board-upload-body";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardAssetUploadService } from "../services/board-asset-upload.service";
import { BoardError } from "../services/board-errors";
import { requireRequestKey } from "../services/board-receipts";
import { toBoardAssetDto, toBoardAssetStatusDto } from "./presenters/board-asset.presenter";

const READ: AuthContextOptions = { skipBillingCheck: true };
const WRITE: AuthContextOptions = {};
const BILLING_EXEMPT: AuthContextOptions = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });
/** Seconds a client should wait before retrying these refusals. */
const RETRY_AFTER: Partial<Record<string, string>> = { BOARD_IMAGE_BUSY: "2", BOARD_ASSET_PENDING: "5" };

export function createBoardAssetRoutes(auth: Auth, assets: BoardAssetUploadService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-assets.routes"))
    // `parse: "none"`: the body is read only after the use case resolved a
    // replay and took the decode slot (board-upload-body.ts).
    .post("/:b/issues/:i/assets", async ({ authenticate, params, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      try {
        const result = await assets.upload(ctx, requireRequestKey(headers["idempotency-key"]), params.b, params.i, boardUploadBody(request));
        set.status = 201;
        if (result.replayed) set.headers["idempotency-replayed"] = "true";
        return toBoardAssetDto(result.asset);
      } catch (error) {
        if (error instanceof BoardError && RETRY_AFTER[error.code]) set.headers["retry-after"] = RETRY_AFTER[error.code]!;
        throw error;
      }
    }, {
      ...BOARD_TOKEN_WRITE,
      params: t.Object({ b: id, i: id }),
      parse: "none",
      headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }),
    })
    .get("/:b/issues/:i/assets/:a", async ({ authenticate, params }) => {
      const ctx = await authenticate(READ);
      return toBoardAssetStatusDto(await assets.status(ctx, params.b, params.i, params.a));
    }, { ...BOARD_TOKEN_READ, params: t.Object({ b: id, i: id, a: id }) })
    .get("/:b/issues/:i/assets/:a/content", async ({ authenticate, params }) => {
      const ctx = await authenticate(READ);
      const { asset, body } = await assets.content(ctx, params.b, params.i, params.a);
      return new Response(body, {
        headers: {
          "content-type": asset.mediaType!,
          "x-content-type-options": "nosniff",
          "cache-control": "private, no-store",
          "content-disposition": "inline",
        },
      });
    }, { ...BOARD_TOKEN_READ, params: t.Object({ b: id, i: id, a: id }) })
    .delete("/:b/issues/:i/assets/:a", async ({ authenticate, params, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      const removed = await assets.remove(ctx, params.b, params.i, params.a);
      set.status = 202;
      return removed;
    }, { ...BOARD_TOKEN_WRITE, params: t.Object({ b: id, i: id, a: id }) });
}
