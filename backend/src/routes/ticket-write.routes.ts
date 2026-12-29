import { TICKET_TYPES } from "@filestor/shared/issues";
import { Elysia, t } from "elysia";
import type { Auth } from "../auth";
import { ISSUE_TOKEN_WRITE } from "../middleware/issue-token-policies";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import { createUnexpectedErrorMask } from "../middleware/domain-errors";
import type { AuditService } from "../services/audit.service";
import type { ReadableTicket } from "../services/ticket-read.service";
import type { TicketWriteService } from "../services/ticket-write.service";
import { toTicket } from "./presenters/ticket.presenter";
import { ticketCommand } from "../middleware/ticket-command";

const id = t.String({ minLength: 1, maxLength: 128 });
const params = t.Object({ db: id, ticket: id });
const write = { ...ISSUE_TOKEN_WRITE, headers: t.Object({ "idempotency-key": t.Optional(t.String({ maxLength: 64 })) }) };
const revision = t.String({ minLength: 1, maxLength: 20 });
const transition = { ...write, params, body: t.Object({ expectedArchiveRev: revision }, { additionalProperties: false }) };
const title = t.String({ maxLength: 1024 });
const fields = {
  type: t.Optional(t.Union(TICKET_TYPES.map((type) => t.Literal(type)))),
  description: t.Optional(t.String({ maxLength: 70_000 })), priority: t.Optional(t.Union([t.Literal(0), t.Literal(1), t.Literal(2), t.Literal(3), t.Literal(4)])),
  stateId: t.Optional(id), labels: t.Optional(t.Array(t.String({ maxLength: 128 }), { maxItems: 32 })),
  dueDate: t.Optional(t.Nullable(t.String({ maxLength: 16 }))), assigneeMemberId: t.Optional(t.Nullable(id)),
};
const edit = t.Object({
  fields: t.Object({ title: t.Optional(title), ...fields }, { additionalProperties: false }),
  expected: t.Partial(t.Object({ title: revision, description: revision, priority: revision, stateId: revision,
    type: revision, labels: revision, dueDate: revision, assigneeMemberId: revision })),
}, { additionalProperties: false });

function respond(result: { ticket: ReadableTicket; replayed: boolean }, headers: Record<string, string | number>) {
  if (result.replayed) headers["idempotency-replayed"] = "true";
  return toTicket(result.ticket);
}

export function createTicketWriteRoutes(auth: Auth, service: TicketWriteService, audit: AuditService, deps: AuthPluginDeps) {
  return new Elysia({ prefix: "/api/issue-databases/:db/tickets" })
    .use(createAuthPlugin(auth, audit, deps))
    .use(createUnexpectedErrorMask("ticket-write.routes"))
    .post("/", async ({ authenticate, params, request, headers, body, set }) => {
      const command = ticketCommand(await authenticate({}), request, params.db, headers["idempotency-key"]);
      const result = await service.create(command, body);
      set.status = 201;
      return respond(result, set.headers);
    }, { ...write, params: t.Object({ db: id }), body: t.Object({ title, parentId: t.Optional(t.Nullable(id)), ...fields }, { additionalProperties: false }) })
    .patch("/:ticket", async ({ authenticate, params, request, headers, body, set }) => {
      const command = ticketCommand(await authenticate({}), request, params.db, headers["idempotency-key"]);
      return respond(await service.edit(command, params.ticket, body), set.headers);
    }, { ...write, params, body: edit })
    .post("/:ticket/archive", async ({ authenticate, params, request, headers, body, set }) => {
      const command = ticketCommand(await authenticate({ skipBillingCheck: true }), request, params.db, headers["idempotency-key"]);
      return respond(await service.archive(command, params.ticket, true, body.expectedArchiveRev), set.headers);
    }, transition)
    .post("/:ticket/restore", async ({ authenticate, params, request, headers, body, set }) => {
      const command = ticketCommand(await authenticate({}), request, params.db, headers["idempotency-key"]);
      return respond(await service.archive(command, params.ticket, false, body.expectedArchiveRev), set.headers);
    }, transition);
}
