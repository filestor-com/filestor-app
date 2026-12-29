// Board comments and activity (docs/design/board-m1-domain.md § Routes, M1d).
// The reads take `boards:read` tokens (I1a) and create, edit and answer take
// `boards:write` (I1b), both billing-strict; redaction denies tokens. For sessions, reads and redaction stay available while billing is
// blocked; creating and editing comments need write billing.
import type { BoardActivityPage, BoardComment, BoardCommentPage } from "@filestor/shared/boards";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { BOARD_TOKEN_READ, BOARD_TOKEN_WRITE } from "../middleware/board-token-policies";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardCommentService, CommentMutationResult } from "../services/board-comment.service";
import { requireRequestKey } from "../services/board-receipts";
import { auditRequestContext } from "../middleware/audit-request-context";
import { workAttribution } from "../middleware/board-work-attribution";
import { optionalInt } from "./board-directory.routes";
import { toBoardActivityDto, toBoardCommentDto, toBoardIssueDto } from "./presenters/board.presenter";

const READ: AuthContextOptions = { skipBillingCheck: true };
const WRITE: AuthContextOptions = {};
const BILLING_EXEMPT: AuthContextOptions = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });
const keyHeader = t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) });
const page = t.Object({ limit: t.Optional(t.String({ maxLength: 4 })), cursor: t.Optional(t.String({ maxLength: 2048 })) });
const revision = t.String({ minLength: 1, maxLength: 20 });

function respond(result: CommentMutationResult, set: { status?: number | string; headers: Record<string, string | number> }): BoardComment {
  set.status = result.status;
  if (result.replayed) set.headers["idempotency-replayed"] = "true";
  return toBoardCommentDto(result.comment);
}

export function createBoardCommentRoutes(auth: Auth, comments: BoardCommentService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-comments.routes"))
    .get("/:b/issues/:i/comments", async ({ authenticate, params, query }) => {
      const ctx = await authenticate(READ);
      const result = await comments.listComments(ctx, params.b, params.i, { limit: optionalInt(query.limit), cursor: query.cursor, order: query.order });
      return { items: result.items.map(toBoardCommentDto), nextCursor: result.nextCursor } satisfies BoardCommentPage;
    }, {
      ...BOARD_TOKEN_READ, params: t.Object({ b: id, i: id }),
      query: t.Object({ ...page.properties, order: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])) }),
    })
    .get("/:b/issues/:i/comments/:c", async ({ authenticate, params }) => {
      const ctx = await authenticate(READ);
      return toBoardCommentDto(await comments.getComment(ctx, params.b, params.i, params.c));
    }, { ...BOARD_TOKEN_READ, params: t.Object({ b: id, i: id, c: id }) })
    .post("/:b/issues/:i/comments", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      return respond(await comments.createComment(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.i, body.body, body.intent), set);
    }, {
      ...BOARD_TOKEN_WRITE, params: t.Object({ b: id, i: id }), headers: keyHeader,
      body: t.Object({ body: t.String({ maxLength: 20_000 }), intent: t.Optional(t.Union([t.Literal("comment"), t.Literal("question")])) }),
    })
    .post("/:b/issues/:i/questions/:c/answer", async ({ authenticate, params, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      const result = await comments.answerQuestion(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.i, params.c);
      set.status = result.status;
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return toBoardIssueDto(result.board.key, result.issue);
    }, { ...BOARD_TOKEN_WRITE, params: t.Object({ b: id, i: id, c: id }), headers: keyHeader })
    .patch("/:b/issues/:i/comments/:c", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      return respond(await comments.editComment(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.i, params.c, body.body, body.expectedBodyRev), set);
    }, {
      ...BOARD_TOKEN_WRITE, params: t.Object({ b: id, i: id, c: id }), headers: keyHeader,
      body: t.Object({ body: t.String({ maxLength: 20_000 }), expectedBodyRev: revision }),
    })
    .post("/:b/issues/:i/comments/:c/redact", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(BILLING_EXEMPT);
      return respond(await comments.redactComment(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, params.i, params.c, body.expectedBodyRev), set);
    }, { ...apiTokenUnavailable, params: t.Object({ b: id, i: id, c: id }), headers: keyHeader, body: t.Object({ expectedBodyRev: revision }) })
    .get("/:b/issues/:i/activity", async ({ authenticate, params, query }) => {
      const ctx = await authenticate(READ);
      const result = await comments.listActivity(ctx, params.b, params.i, { limit: optionalInt(query.limit), cursor: query.cursor });
      return { items: result.items.map(toBoardActivityDto), nextCursor: result.nextCursor } satisfies BoardActivityPage;
    }, { ...BOARD_TOKEN_READ, params: t.Object({ b: id, i: id }), query: page });
}
