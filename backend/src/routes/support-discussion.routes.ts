import { Elysia, t } from "elysia";
import { supportActor, supportError, supportGate } from "../middleware/support-session";
import { reply, ticketRoute, type SupportDeps } from "../middleware/support-input";

export function createSupportDiscussionRoutes({ auth, service, origins }: SupportDeps) {
  return new Elysia()
    .onError(supportError)
    .onBeforeHandle(supportGate(origins))
    .post("/api/support/tickets/:number/comments", async ({ request, params, query, body }) => {
      await service.reply(await supportActor(auth, request, query), params.number, body.message ?? "", body.files ?? []);
      return { ok: true };
    }, { ...ticketRoute, body: t.Object(reply) });
}
