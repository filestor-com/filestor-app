import { BOARD_STATES_MAX } from "@filestor/shared/boards";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { ISSUE_TOKEN_MANAGE, ISSUE_TOKEN_READ } from "../middleware/issue-token-policies";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import { ticketCommand } from "../middleware/ticket-command";
import type { AuditService } from "../services/audit.service";
import type { TicketLayoutService } from "../services/ticket-layout.service";
import { toTicketLayout } from "./presenters/ticket-layout.presenter";

const id = t.String({ minLength: 1, maxLength: 128 });
const params = t.Object({ db: id });
const body = t.Object({
  expectedRev: t.String({ maxLength: 20 }),
  states: t.Array(t.Object({ id: t.Optional(id), name: t.String({ maxLength: 128 }), category: id }), { maxItems: BOARD_STATES_MAX }),
  removals: t.Array(t.Object({ id, moveTo: id }), { maxItems: BOARD_STATES_MAX }),
  defaultStateIds: t.Optional(t.Array(id, { maxItems: BOARD_STATES_MAX })),
});

export function createTicketLayoutRoutes(auth: Auth, service: TicketLayoutService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/issue-databases/:db" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("ticket-layout.routes"))
    .get("/layout", async ({ authenticate, params }) => {
      return toTicketLayout(await service.get(await authenticate({ skipBillingCheck: true }), params.db));
    }, { ...ISSUE_TOKEN_READ, params })
    .put("/states", async ({ authenticate, params, request, headers, body, set }) => {
      const command = ticketCommand(await authenticate({}), request, params.db, headers["idempotency-key"]);
      const result = await service.replace(command, body);
      if (result.replayed) set.headers["idempotency-replayed"] = "true";
      return toTicketLayout(result.layout);
    }, { ...ISSUE_TOKEN_MANAGE, params, body, headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }) });
}
