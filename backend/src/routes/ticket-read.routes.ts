import { TICKET_KEY_MAX } from "@filestor/shared/issues";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { ISSUE_TOKEN_READ } from "../middleware/issue-token-policies";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { TicketReadService } from "../services/ticket-read.service";
import { toTicket } from "./presenters/ticket.presenter";

const id = t.String({ minLength: 1, maxLength: 128 });

export function createTicketReadRoutes(auth: Auth, service: TicketReadService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/issue-databases/:db/tickets" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("ticket-read.routes"))
    .get("/by-key/:key", async ({ authenticate, params }) => {
      const ctx = await authenticate({ skipBillingCheck: true });
      return toTicket(await service.get(ctx, params.db, { key: params.key }));
    }, { ...ISSUE_TOKEN_READ, params: t.Object({ db: id, key: t.String({ minLength: 1, maxLength: TICKET_KEY_MAX }) }) })
    .get("/:ticket", async ({ authenticate, params }) => {
      const ctx = await authenticate({ skipBillingCheck: true });
      return toTicket(await service.get(ctx, params.db, { id: params.ticket }));
    }, { ...ISSUE_TOKEN_READ, params: t.Object({ db: id, ticket: id }) });
}
