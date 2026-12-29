// GitHub webhooks (docs/design/board-github.md § G3 contract, Ingress):
// POST /api/webhooks/github — public, signed by GitHub, raw body. It mounts
// no session or API-token authentication; the service verifies the
// signature before anything is parsed and keeps identity only.
import { Elysia } from "elysia";
import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import type { BoardGitHubWebhookService } from "../services/board-github-webhook.service";

/** GitHub's issue and comment deliveries stay well under this. */
const MAX_BODY_BYTES = 1024 * 1024;

export function createGitHubWebhookRoutes(webhooks: BoardGitHubWebhookService) {
  return new Elysia()
    .post("/api/webhooks/github", async ({ request, set }) => {
      if (!webhooks.enabled) {
        set.status = 503;
        return { error: "GitHub synchronization is not configured" };
      }
      // A declared length within the cap, checked before the body is read
      // (chunked bodies have none and are refused).
      const declared = request.headers.get("content-length");
      const length = declared === null ? Number.NaN : Number(declared);
      if (!Number.isFinite(length) || length < 0 || length > MAX_BODY_BYTES) {
        set.status = 413;
        return { error: "Webhook payload too large" };
      }
      const body = await request.text();
      let receipt;
      try {
        receipt = await webhooks.receive({
          body,
          signature: request.headers.get("x-hub-signature-256"),
          deliveryId: request.headers.get("x-github-delivery"),
          event: request.headers.get("x-github-event"),
        });
      } catch (error) {
        // Not stored: GitHub's redelivery can try again.
        console.error("GitHub webhook could not be stored", error instanceof Error ? error.name : "unknown error");
        set.status = 503;
        return { error: "Try again later" };
      }
      switch (receipt.outcome) {
        case "accepted":
          set.status = 202;
          return {};
        case "unauthorized":
          set.status = 401;
          return { error: "Invalid signature" };
        case "invalid":
          set.status = 400;
          return { error: "Invalid delivery" };
        case "disabled":
          set.status = 503;
          return { error: "GitHub synchronization is not configured" };
      }
    }, { ...apiTokenUnavailable });
}
