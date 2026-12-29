// Board directory reads (M1b) and board mutations (M1c-1);
// docs/design/board-m1-domain.md § Routes and § Access and billing matrix.
// The two reads take `boards:read` tokens (I1a) and create, archive and
// restore `boards:manage` (I1c), all billing-strict. PATCH (read mode and
// groups) denies tokens. Mixed credentials are refused.
// Session reads stay available while billing is blocked.
import { BOARD_NAME_MAX, type BoardPage, type Board } from "@filestor/shared/boards";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { BOARD_TOKEN_MANAGE, BOARD_TOKEN_READ } from "../middleware/board-token-policies";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardMutationResult, BoardService } from "../services/board.service";
import { requireRequestKey } from "../services/board-receipts";
import { auditRequestContext } from "../middleware/audit-request-context";
import { toBoardDto } from "./presenters/board.presenter";

const READ: AuthContextOptions = { skipBillingCheck: true };
/** Create and restore need write-enabled billing. */
const WRITE: AuthContextOptions = {};
/** Archive and access narrowing stay available while billing is blocked; the
 *  service still refuses a settings change that is not purely narrowing. */
const BILLING_EXEMPT: AuthContextOptions = { skipBillingCheck: true };
const keyHeader = t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) });
const groupIds = t.Array(t.String({ minLength: 1, maxLength: 128 }), { maxItems: 100 });
const readMode = t.Union([t.Literal("open"), t.Literal("restricted")]);
const revision = t.String({ minLength: 1, maxLength: 20 });
// A transport cap only, with room for surrounding spaces: the service trims
// the name and applies the 1–BOARD_NAME_MAX rule, so an over-long name gets
// the documented 400 BOARD_INVALID_INPUT rather than a schema 422 (FIX-13).
const NAME_INPUT_MAX = BOARD_NAME_MAX * 2;

function respond(result: BoardMutationResult, set: { status?: number | string; headers: Record<string, string | number> }): Board {
  set.status = result.status;
  if (result.replayed) set.headers["idempotency-replayed"] = "true";
  return toBoardDto(result.detail, result.detail.groupIds);
}

export const optionalInt = (value: string | undefined) => (value === undefined ? undefined : /^\d{1,4}$/.test(value) ? Number(value) : Number.NaN);
export const optionalBool = (value: string | undefined) => (value === undefined ? undefined : value === "true");
/** A comma-separated query value, or undefined when absent or empty. */
export const list = (value: string | undefined) => (value === undefined || value === "" ? undefined : value.split(","));

export function createBoardDirectoryRoutes(auth: Auth, boardService: BoardService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-directory.routes"))
    .get("/", async ({ authenticate, query }) => {
      const ctx = await authenticate(READ);
      const page = await boardService.listBoards(ctx, {
        limit: optionalInt(query.limit), cursor: query.cursor, archived: optionalBool(query.archived),
      });
      return { items: page.items.map((readable) => toBoardDto(readable)), nextCursor: page.nextCursor } satisfies BoardPage;
    }, {
      ...BOARD_TOKEN_READ,
      query: t.Object({
        limit: t.Optional(t.String({ maxLength: 4 })),
        cursor: t.Optional(t.String({ maxLength: 2048 })),
        archived: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])),
      }),
    })
    .post("/", async ({ authenticate, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      return respond(await boardService.createBoard(ctx, auditRequestContext(request), requireRequestKey(headers["idempotency-key"]), body), set);
    }, {
      ...BOARD_TOKEN_MANAGE,
      headers: keyHeader,
      body: t.Object({
        key: t.String({ minLength: 1, maxLength: 16 }),
        name: t.String({ minLength: 1, maxLength: NAME_INPUT_MAX }),
        readMode,
        groupIds,
        rootId: t.String({ minLength: 1, maxLength: 128 }),
      }),
    })
    .patch("/:b", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      return respond(await boardService.updateBoard(ctx, auditRequestContext(request), requireRequestKey(headers["idempotency-key"]), params.b, body), set);
    }, {
      ...apiTokenUnavailable,
      params: t.Object({ b: t.String({ minLength: 1, maxLength: 128 }) }),
      headers: keyHeader,
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1, maxLength: NAME_INPUT_MAX })),
        readMode: t.Optional(readMode),
        groupIds: t.Optional(groupIds),
        expectedSettingsRev: revision,
      }),
    })
    .post("/:b/archive", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      return respond(await boardService.setBoardArchived(ctx, auditRequestContext(request), requireRequestKey(headers["idempotency-key"]), params.b, true, body.expectedSettingsRev), set);
    }, {
      ...BOARD_TOKEN_MANAGE,
      params: t.Object({ b: t.String({ minLength: 1, maxLength: 128 }) }),
      headers: keyHeader,
      body: t.Object({ expectedSettingsRev: revision }),
    })
    // Board deletion (docs/design/board-deletion.md): session only, since it
    // deletes content; billing-exempt, like archive.
    .delete("/:b", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      const result = await boardService.deleteBoard(ctx, auditRequestContext(request), requireRequestKey(headers["idempotency-key"]), params.b, body.expectedSettingsRev);
      set.status = result.status;
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return { id: result.id };
    }, {
      ...apiTokenUnavailable,
      params: t.Object({ b: t.String({ minLength: 1, maxLength: 128 }) }),
      headers: keyHeader,
      body: t.Object({ expectedSettingsRev: revision }),
    })
    .post("/:b/restore", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      return respond(await boardService.setBoardArchived(ctx, auditRequestContext(request), requireRequestKey(headers["idempotency-key"]), params.b, false, body.expectedSettingsRev), set);
    }, {
      ...BOARD_TOKEN_MANAGE,
      params: t.Object({ b: t.String({ minLength: 1, maxLength: 128 }) }),
      headers: keyHeader,
      body: t.Object({ expectedSettingsRev: revision }),
    })
    .get("/:b", async ({ authenticate, params }) => {
      const ctx = await authenticate(READ);
      const detail = await boardService.getBoard(ctx, params.b);
      return toBoardDto(detail, detail.groupIds) satisfies Board;
    }, { ...BOARD_TOKEN_READ, params: t.Object({ b: t.String({ minLength: 1, maxLength: 128 }) }) });
}
