import { TICKET_PAGE_MAX } from "@filestor/shared/issues";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { ISSUE_TOKEN_WRITE } from "../middleware/issue-token-policies";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import { ticketCommand } from "../middleware/ticket-command";
import type { AuditService } from "../services/audit.service";
import type { TicketSuggestionService } from "../services/ticket-suggestion.service";

const id = t.String({ minLength: 1, maxLength: 128 });
const write = { ...ISSUE_TOKEN_WRITE, headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }) };

export function createTicketSuggestionRoutes(auth: Auth, service: TicketSuggestionService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/issue-databases/:db/tickets/:ticket/suggestions" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("ticket-suggestion.routes"))
    .post("/", async ({ authenticate, params, request, headers, set, body }) => {
      const command = ticketCommand(await authenticate({}), request, params.db, headers["idempotency-key"]);
      const result = await service.propose(command, params.ticket, body.titles);
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return { proposalId: result.ids.proposalId! };
    }, {
      ...write, params: t.Object({ db: id, ticket: id }),
      body: t.Object({ titles: t.Array(t.String({ maxLength: 1024 }), { minItems: 1, maxItems: TICKET_PAGE_MAX }) }),
    })
    .post("/:proposal/accept", async ({ authenticate, params, request, headers, set, body }) => {
      const command = ticketCommand(await authenticate({}), request, params.db, headers["idempotency-key"]);
      const result = await service.accept(command, params.ticket, params.proposal, body);
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return { children: result.ids };
    }, {
      ...write, params: t.Object({ db: id, ticket: id, proposal: id }),
      body: t.Object({ expectedRev: t.String({ maxLength: 20 }), suggestionIds: t.Array(id, { minItems: 1, maxItems: TICKET_PAGE_MAX }) }),
    });
}
