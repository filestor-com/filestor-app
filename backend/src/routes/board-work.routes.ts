// Board work reads (docs/design/board-work-tracking.md § 5, W2): the
// board-wide activity feed and the work summary. Billing-exempt for sessions,
// like every Board read; `boards:read` tokens (I1a) are billing-strict.
import type { BoardFeedPage } from "@filestor/shared/boards";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { BOARD_TOKEN_READ } from "../middleware/board-token-policies";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardWorkService } from "../services/board-work.service";
import { list, optionalBool, optionalInt } from "./board-directory.routes";
import { toBoardFeedItemDto, toBoardWorkSummaryDto } from "./presenters/board-work.presenter";

const READ: AuthContextOptions = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });

export function createBoardWorkRoutes(auth: Auth, work: BoardWorkService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-work.routes"))
    .get("/:b/activity", async ({ authenticate, params, query }) => {
      const ctx = await authenticate(READ);
      const result = await work.listFeed(ctx, params.b, { origin: query.origin, limit: optionalInt(query.limit), cursor: query.cursor });
      const key = result.readable.board.key;
      return { items: result.items.map((row) => toBoardFeedItemDto(key, row)), nextCursor: result.nextCursor } satisfies BoardFeedPage;
    }, {
      ...BOARD_TOKEN_READ,
      params: t.Object({ b: id }),
      query: t.Object({
        origin: t.Optional(t.String({ maxLength: 16 })),
        limit: t.Optional(t.String({ maxLength: 4 })),
        cursor: t.Optional(t.String({ maxLength: 2048 })),
      }),
    })
    .get("/:b/work-summary", async ({ authenticate, params, query }) => {
      const ctx = await authenticate(READ);
      return toBoardWorkSummaryDto(await work.workSummary(ctx, params.b, {
        states: list(query.state),
        stateIds: list(query.stateId),
        priorities: list(query.priority)?.map((p) => (/^\d$/.test(p) ? Number(p) : Number.NaN)),
        assignee: query.assignee,
        archived: optionalBool(query.archived),
        q: query.q,
        closedSince: query.closedSince,
      }));
    }, {
      ...BOARD_TOKEN_READ,
      params: t.Object({ b: id }),
      query: t.Object({
        state: t.Optional(t.String({ maxLength: 64 })),
        stateId: t.Optional(t.String({ maxLength: 1400 })),
        priority: t.Optional(t.String({ maxLength: 16 })),
        assignee: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
        archived: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])),
        q: t.Optional(t.String({ maxLength: 1024 })),
        closedSince: t.Optional(t.String({ maxLength: 10 })),
      }),
    });
}
