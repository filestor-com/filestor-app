import { TICKET_DELTA_LIMIT } from "@filestor/shared/issues";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { TICKET_LINK_WRITE } from "../middleware/issue-token-policies";
import { auditRequestContext } from "../middleware/audit-request-context";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { workAttribution } from "../middleware/board-work-attribution";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import { requireRequestKey } from "../services/board-receipts";
import type { BoardTicketWriteService } from "../services/board-ticket-write.service";

const id = t.String({ minLength: 1, maxLength: 128 });
const refs = t.Array(t.Object({ databaseId: id, ticketId: id }, { additionalProperties: false }), { maxItems: TICKET_DELTA_LIMIT });

export function createBoardTicketWriteRoutes(auth: Auth, writes: BoardTicketWriteService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/boards" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("board-ticket-write.routes"))
    .post("/:b/issues/:i/linked-tickets", async ({ authenticate, params, headers, body, request, set }) => {
      const ctx = await authenticate({});
      const result = await writes.change(ctx, auditRequestContext(request), workAttribution(ctx, request),
        requireRequestKey(headers["idempotency-key"]), params.b, params.i, body);
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return { issueId: result.issueId };
    }, {
      ...TICKET_LINK_WRITE, params: t.Object({ b: id, i: id }),
      headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }),
      body: t.Object({ expectedRev: t.String({ maxLength: 20 }), add: refs, remove: refs }, { additionalProperties: false }),
    });
}
