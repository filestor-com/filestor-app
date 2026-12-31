import { Elysia, t } from "elysia";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { supportActor, supportError, supportGate } from "../middleware/support-session";
import { credentials, scope, ticketNumber, type SupportDeps } from "../middleware/support-input";

export function createSupportDownloadRoutes({ auth, service, origins }: SupportDeps) {
  return new Elysia()
    .onError(supportError)
    .onBeforeHandle(supportGate(origins))
    .post("/api/support/tickets/:number/files/:id", async ({ request, query, params, body }) => {
      const actor = body.guest ? { email: body.guest.email, token: body.guest.token, number: params.number } : await supportActor(auth, request, query);
      const file = await service.download(actor, params.number, params.id);
      const name = encodeURIComponent(file.name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16));
      return new Response(new Uint8Array(file.data), { headers: {
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "attachment; filename*=UTF-8''" + name, "Content-Type": "application/octet-stream",
      } });
    }, {
      ...apiTokenUnavailable, params: t.Object({ number: ticketNumber, id: t.String({ format: "uuid" }) }),
      query: t.Object(scope), body: t.Object({ guest: t.Optional(t.Object(credentials, { additionalProperties: false })) }),
    });
}
