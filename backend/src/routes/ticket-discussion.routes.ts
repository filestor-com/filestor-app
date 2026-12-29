import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { ISSUE_TOKEN_READ, ISSUE_TOKEN_WRITE } from "../middleware/issue-token-policies";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import { ticketCommand } from "../middleware/ticket-command";
import type { AuditService } from "../services/audit.service";
import type { TicketDiscussionService } from "../services/ticket-discussion.service";
import { toTicketHistory } from "./presenters/ticket-history.presenter";

const id = t.String({ minLength: 1, maxLength: 128 });
const params = t.Object({ db: id, ticket: id });
const write = { ...ISSUE_TOKEN_WRITE, headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }) };
const comment = { ...write, params: t.Object({ db: id, ticket: id, comment: id }) };
const text = t.String({ maxLength: 20_000 });
const expectedBodyRev = t.String({ minLength: 1, maxLength: 20 });

function respond(result: { replayed: boolean; ids: Record<string, string> }, headers: Record<string, string | number>) {
  if (result.replayed) headers["idempotency-replayed"] = "true";
  return { id: result.ids.commentId! };
}

export function createTicketDiscussionRoutes(auth: Auth, service: TicketDiscussionService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/issue-databases/:db/tickets/:ticket" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("ticket-discussion.routes"))
    .get("/activity", async ({ authenticate, params, query }) => {
      const ctx = await authenticate({ skipBillingCheck: true });
      return toTicketHistory(await service.history(ctx, params.db, params.ticket, query.cursor));
    }, { ...ISSUE_TOKEN_READ, params, query: t.Object({ cursor: t.Optional(t.String({ maxLength: 2048 })) }) })
    .post("/comments", async ({ authenticate, request, params, headers, body, set }) => {
      const command = ticketCommand(await authenticate({}), request, params.db, headers["idempotency-key"]);
      const value = await service.add(command, params.ticket, body.body);
      set.status = 201;
      return respond(value, set.headers);
    }, { ...write, params, body: t.Object({ body: text }) })
    .patch("/comments/:comment", async ({ authenticate, request, params, headers, body, set }) => {
      const command = ticketCommand(await authenticate({}), request, params.db, headers["idempotency-key"]);
      return respond(await service.change(command, params.ticket, params.comment, body.expectedBodyRev, body.body), set.headers);
    }, { ...comment, body: t.Object({ body: text, expectedBodyRev }) })
    .post("/comments/:comment/redact", async ({ authenticate, request, params, headers, body, set }) => {
      const command = ticketCommand(await authenticate({ skipBillingCheck: true }), request, params.db, headers["idempotency-key"]);
      return respond(await service.change(command, params.ticket, params.comment, body.expectedBodyRev, null), set.headers);
    }, { ...comment, ...apiTokenUnavailable, body: t.Object({ expectedBodyRev }) });
}
