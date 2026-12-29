import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { ISSUE_TOKEN_READ } from "../middleware/issue-token-policies";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { TicketListService } from "../services/ticket-list.service";
import { toTicketPage } from "./presenters/ticket-list.presenter";

const id = t.String({ minLength: 1, maxLength: 128 });
const bool = t.Optional(t.Union([t.Literal("true"), t.Literal("false")]));

export function createTicketListRoutes(auth: Auth, service: TicketListService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/issue-databases/:db" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("ticket-list.routes"))
    .get("/tickets", async ({ authenticate, params, query, request }) => {
      const ctx = await authenticate({ skipBillingCheck: true });
      return toTicketPage(await service.list(ctx, params.db, {
        boardCounts: query.boardCounts === "true", mode: query.mode, sort: query.sort, cursor: query.cursor, parentId: query.parentId, search: query.search, assignee: query.assignee,
        archived: query.archived === "true", closed: query.closed === "true", stateIds: query.stateIds?.split(","),
        limit: query.limit === undefined ? undefined : Number(query.limit),
      }, request.signal));
    }, {
      ...ISSUE_TOKEN_READ, params: t.Object({ db: id }),
      query: t.Object({
        sort: t.Optional(t.Union([t.Literal("key"), t.Literal("updated")])),
        mode: t.Optional(t.Union([t.Literal("tree"), t.Literal("flat"), t.Literal("roots"), t.Literal("children")])),
        cursor: t.Optional(t.String({ maxLength: 2048 })), assignee: t.Optional(id), parentId: t.Optional(id),
        stateIds: t.Optional(t.String({ maxLength: 1400 })), limit: t.Optional(t.String({ pattern: "^[0-9]{1,3}$" })),
        boardCounts: bool, search: t.Optional(t.String({ maxLength: 256 })), archived: bool, closed: bool,
      }),
    });
}
