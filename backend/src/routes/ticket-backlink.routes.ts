import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { TICKET_LINK_READ } from "../middleware/issue-token-policies";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { TicketBacklinkService } from "../services/ticket-backlink.service";
import { toTicketBacklink } from "./presenters/ticket-links.presenter";

const id = t.String({ minLength: 1, maxLength: 128 });

export function createTicketBacklinkRoutes(auth: Auth, service: TicketBacklinkService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/issue-databases" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("ticket-backlink.routes"))
    .get("/:db/tickets/:ticket/board-issues", async ({ authenticate, params, query, request }) => {
      const ctx = await authenticate({ skipBillingCheck: true });
      return toTicketBacklink(await service.page(ctx, params.db, params.ticket, query.cursor, request.signal));
    }, {
      ...TICKET_LINK_READ, params: t.Object({ db: id, ticket: id }),
      query: t.Object({ cursor: t.Optional(t.String({ maxLength: 2048 })) }),
    });
}
