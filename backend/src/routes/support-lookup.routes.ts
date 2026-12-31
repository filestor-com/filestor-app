import { Elysia, t } from "elysia";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { supportError, supportGate } from "../middleware/support-session";
import { supportThread } from "./presenters/support.presenter";
import { credentials, ticketNumber, type SupportDeps } from "../middleware/support-input";

export function createSupportLookupRoutes({ service, origins }: SupportDeps) {
  return new Elysia()
    .onError(supportError)
    .onBeforeHandle(supportGate(origins))
    .post("/api/support/lookup", async ({ body }) => supportThread(await service.read({ email: body.email, token: body.token, number: body.number }, body.number)), {
      ...apiTokenUnavailable, body: t.Object({ ...credentials, number: ticketNumber }, { additionalProperties: false }),
    });
}
