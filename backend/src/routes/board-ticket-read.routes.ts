import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { TICKET_LINK_READ } from "../middleware/issue-token-policies";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { BoardTicketReadService } from "../services/board-ticket-read.service";
import { toBoardTicketRead } from "./presenters/ticket-links.presenter";

const id = t.String({ minLength: 1, maxLength: 128 });

export function createBoardTicketReadRoutes(auth: Auth, service: BoardTicketReadService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("board-ticket-read.routes"))
    .get("/:b/issues/:i/linked-tickets", async ({ authenticate, params }) => {
      const ctx = await authenticate({ skipBillingCheck: true });
      return toBoardTicketRead(await service.read(ctx, params.b, [params.i], true))[0]!;
    }, { ...TICKET_LINK_READ, params: t.Object({ b: id, i: id }) })
    .get("/:b/linked-tickets", async ({ authenticate, params, query }) => {
      const ctx = await authenticate({ skipBillingCheck: true });
      return toBoardTicketRead(await service.read(ctx, params.b, query.ids.split(","), false));
    }, {
      ...TICKET_LINK_READ, params: t.Object({ b: id }), query: t.Object({ ids: t.String({ minLength: 1, maxLength: 8192 }) }),
    });
}
