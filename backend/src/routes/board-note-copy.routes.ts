// Copy into Board from a Markdown board note (docs/design/board-legacy-notes.md):
// the preview (L1a, reads only) and the copy command (L1b). Session only.
import { Elysia, t } from "elysia";
import { BOARD_STATE_CODES } from "@filestor/shared/boards";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { auditRequestContext } from "../middleware/audit-request-context";
import type { AuditService } from "../services/audit.service";
import type { BoardNoteCopyService } from "../services/board-note-copy.service";
import { toNoteCopyPreviewDto } from "./presenters/board-note-copy.presenter";
import { requireRequestKey } from "../services/board-receipts";
import { workAttribution } from "../middleware/board-work-attribution";

const READ: AuthContextOptions = { skipBillingCheck: true };
/** The copy writes issues: billing applies as for Create issue. */
const WRITE: AuthContextOptions = {};
const id = t.String({ minLength: 1, maxLength: 128 });
const digest = t.String({ pattern: "^[0-9a-f]{64}$" });
const state = t.Union(BOARD_STATE_CODES.map((code) => t.Literal(code)));

export function createBoardNoteCopyRoutes(auth: Auth, noteCopy: BoardNoteCopyService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-note-copy.routes"))
    .post("/note-copy/preview", async ({ authenticate, body }) => {
      const ctx = await authenticate(READ);
      return toNoteCopyPreviewDto(await noteCopy.preview(ctx, body));
    }, {
      ...apiTokenUnavailable,
      body: t.Object({
        sourceRootId: id,
        sourcePath: t.String({ minLength: 1, maxLength: 4096 }),
        targetBoardId: t.Optional(id),
      }, { additionalProperties: false }),
    })
    .post("/:b/note-copy", async ({ authenticate, params, body, headers, request, set }) => {
      const ctx = await authenticate(WRITE);
      const outcome = await noteCopy.copy(ctx, auditRequestContext(request), workAttribution(ctx, request), requireRequestKey(headers["idempotency-key"]), params.b, body);
      set.status = 201;
      if (outcome.replayed) set.headers["idempotency-replayed"] = "true";
      return { issueIds: outcome.issueIds, sourceDigest: outcome.sourceDigest, copiedCount: outcome.copiedCount, lossReport: outcome.lossReport };
    }, {
      ...apiTokenUnavailable,
      params: t.Object({ b: id }),
      headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }),
      body: t.Object({
        sourceRootId: id,
        sourcePath: t.String({ minLength: 1, maxLength: 4096 }),
        sourceDigest: digest,
        lossReportDigest: digest,
        mappings: t.Array(t.Object({ column: t.Integer({ minimum: 0, maximum: 10_000 }), unchecked: state, checked: state }), { maxItems: 1_000 }),
        cards: t.Array(t.Object({ index: t.Integer({ minimum: 0, maximum: 199 }), title: t.String({ maxLength: 2048 }) }), { minItems: 1, maxItems: 200 }),
      }),
    });
}
