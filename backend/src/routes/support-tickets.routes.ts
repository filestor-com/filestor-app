import { Elysia, t } from "elysia";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { supportActor, supportError, supportGate } from "../middleware/support-session";
import { supportPage, supportThread } from "./presenters/support.presenter";
import { draft, email, scope, statuses, ticketRoute, type SupportDeps } from "../middleware/support-input";

export function createSupportTickets({ auth, service, origins }: SupportDeps) {
  return new Elysia({ prefix: "/api/support/tickets" })
    .onError(supportError)
    .onBeforeHandle(supportGate(origins))
    .get("", async ({ request, query }) => supportPage(await service.list(
      await supportActor(auth, request, query), query.filter ?? "active", query.search ?? "", query.page ?? 1,
    )), {
      ...apiTokenUnavailable,
      query: t.Object({
        ...scope, filter: t.Optional(t.Union([...statuses, t.Literal("active"), t.Literal("done"), t.Literal("all")])),
        search: t.Optional(t.String({ maxLength: 150, pattern: "^[^\\u0000]*$" })),
        page: t.Optional(t.Numeric({ minimum: 1, maximum: 1_000_000, multipleOf: 1 })),
      }),
    })
    .get("/:number", async ({ request, query, params }) =>
      supportThread(await service.read(await supportActor(auth, request, query), params.number)), ticketRoute)
    .post("", async ({ request, query, body }) => {
      const actor = query.userId || query.staff ? await supportActor(auth, request, query) : null;
      const guest = body.name && body.email ? { name: body.name, email: body.email } : undefined;
      return service.create(actor, guest, body, body.files ?? []);
    }, {
      ...apiTokenUnavailable, query: t.Object(scope),
      body: t.Object({ ...draft, name: t.Optional(t.String({ minLength: 1, maxLength: 120 })), email: t.Optional(email) }),
    })
    .patch("/:number", async ({ request, query, params, body }) => {
      await service.edit(await supportActor(auth, request, query), params.number, body, body.files ?? []);
      return { ok: true };
    }, { ...ticketRoute, body: t.Object(draft) })
    .patch("/:number/status", async ({ request, query, params, body }) => {
      await service.status(await supportActor(auth, request, query), params.number, body.status);
      return { ok: true };
    }, { ...ticketRoute, body: t.Object({ status: t.Union(statuses) }) });
}
