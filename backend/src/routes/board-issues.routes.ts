// Board issue reads and the assignee picker (docs/design/board-m1-domain.md
// § Routes, M1b). Session reads stay available while billing is blocked;
// `boards:read` tokens (I1a) are billing-strict.
import type { BoardAssigneePage, BoardIssue, BoardIssuePage } from "@filestor/shared/boards";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthContextOptions, type AuthPluginDeps } from "../middleware/auth-macro";
import { BOARD_TOKEN_READ } from "../middleware/board-token-policies";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardIssueService } from "../services/board-issue.service";
import { list, optionalBool, optionalInt } from "./board-directory.routes";
import { toBoardAssigneeDto, toBoardIssueDto } from "./presenters/board.presenter";

const READ: AuthContextOptions = { skipBillingCheck: true };
const id = t.String({ minLength: 1, maxLength: 128 });

export function createBoardIssueRoutes(auth: Auth, issueService: BoardIssueService, auditService: AuditService, authDeps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, auditService, authDeps))
    .use(createUnexpectedErrorMask("board-issues.routes"))
    .get("/:b/issues", async ({ authenticate, params, query }) => {
      const ctx = await authenticate(READ);
      const page = await issueService.listIssues(ctx, params.b, {
        states: list(query.state),
        stateIds: list(query.stateId),
        priorities: list(query.priority)?.map((p) => (/^\d$/.test(p) ? Number(p) : Number.NaN)),
        assignee: query.assignee,
        archived: optionalBool(query.archived),
        q: query.q,
        closedSince: query.closedSince,
        lastWorkedVia: query.lastWorkedVia,
        awaitingInput: optionalBool(query.awaitingInput),
        prRollup: query.prRollup,
        sort: query.sort,
        limit: optionalInt(query.limit),
        cursor: query.cursor,
      });
      const key = page.readable.board.key;
      return { items: page.items.map((issue) => toBoardIssueDto(key, issue)), nextCursor: page.nextCursor, total: page.total } satisfies BoardIssuePage;
    }, {
      ...BOARD_TOKEN_READ,
      params: t.Object({ b: id }),
      query: t.Object({
        state: t.Optional(t.String({ maxLength: 64 })),
        // Comma-separated state IDs: up to 20 states (board-custom-states.md).
        stateId: t.Optional(t.String({ maxLength: 1400 })),
        priority: t.Optional(t.String({ maxLength: 16 })),
        assignee: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
        archived: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])),
        q: t.Optional(t.String({ maxLength: 1024 })),
        closedSince: t.Optional(t.String({ maxLength: 10 })),
        lastWorkedVia: t.Optional(t.String({ maxLength: 16 })),
        awaitingInput: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])),
        prRollup: t.Optional(t.String({ maxLength: 32 })),
        sort: t.Optional(t.Union([t.Literal("rank"), t.Literal("updated")])),
        limit: t.Optional(t.String({ maxLength: 4 })),
        cursor: t.Optional(t.String({ maxLength: 2048 })),
      }),
    })
    .get("/:b/issues/:i", async ({ authenticate, params }) => {
      const ctx = await authenticate(READ);
      const detail = await issueService.getIssue(ctx, params.b, params.i);
      return toBoardIssueDto(detail.readable.board.key, detail.issue) satisfies BoardIssue;
    }, { ...BOARD_TOKEN_READ, params: t.Object({ b: id, i: id }) })
    .get("/:b/assignees", async ({ authenticate, params, query }) => {
      const ctx = await authenticate(READ);
      const page = await issueService.listAssignees(ctx, params.b, { q: query.q, limit: optionalInt(query.limit), cursor: query.cursor });
      return { items: page.items.map(toBoardAssigneeDto), nextCursor: page.nextCursor } satisfies BoardAssigneePage;
    }, {
      ...BOARD_TOKEN_READ,
      params: t.Object({ b: id }),
      query: t.Object({
        q: t.Optional(t.String({ maxLength: 1024 })),
        limit: t.Optional(t.String({ maxLength: 4 })),
        cursor: t.Optional(t.String({ maxLength: 2048 })),
      }),
    });
}
