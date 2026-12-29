import { apiTokenUnavailable } from "../middleware/api-token-boundary";
import { Elysia } from "elysia";
import type { Auth } from "../auth";
import type { AuditService } from "../services/audit.service";
import { isStripeEnabled } from "../services/stripe-shared.service";
import {
  processVerifiedWebhook,
  verifyWebhookEvent,
  type StripeWebhookProcessDeps,
} from "../services/stripe-webhook.service";
import type { Stripe } from "../services/stripe.service";

/** Dep surface for the public webhook route — the event handler's needs
 *  (signup completion, org mirror, plan sync) plus `billing` for the
 *  claim/lease lifecycle `processVerifiedWebhook` runs. Deliberately
 *  carries no `authDeps`: the webhook is unauthenticated Stripe traffic,
 *  so this sub-app never mounts the session-auth plugin. */
export type StripeWebhookRouteDeps = StripeWebhookProcessDeps;

/** Stripe webhook route:
 *  - POST /api/webhooks/stripe — raw body, signed by Stripe. Updates the
 *    org row in response to checkout + subscription lifecycle events. */
export function createStripeWebhookRoutes(
  auth: Auth,
  auditService: AuditService,
  deps: StripeWebhookRouteDeps,
) {
  return new Elysia()
    .post("/api/webhooks/stripe", async ({ request, set }) => {
      if (!isStripeEnabled()) {
        set.status = 503;
        return { error: "Stripe is not configured" };
      }
      // Body cap BEFORE signature verification (audit 3.4). Stripe
      // webhook payloads max out at ~5 KB even for big events; 1 MB
      // is comfortable slack. Without this guard, an attacker who
      // discovers /api/webhooks/stripe can OOM the backend by POSTing
      // a multi-GB body — the request.text() call below would buffer
      // every byte before signature verification refuses it.
      //
      // We REQUIRE a Content-Length header in the 0..1MB range. Stripe
      // always sends one; chunked transfer (no Content-Length) is
      // rejected because it would bypass the cap (an attacker could
      // claim no length and stream gigabytes). The error message stays
      // generic so an attacker can't fingerprint legitimate traffic
      // shape from response wording.
      const contentLengthRaw = request.headers.get("content-length");
      const contentLength = contentLengthRaw === null ? NaN : Number(contentLengthRaw);
      if (!Number.isFinite(contentLength) || contentLength < 0 || contentLength > 1_000_000) {
        set.status = 413;
        return { error: "Webhook payload too large" };
      }
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      let event: Stripe.Event;
      try {
        event = await verifyWebhookEvent(rawBody, signature);
      } catch (err) {
        console.warn("Stripe webhook signature verification failed", { err: (err as Error).message });
        set.status = 400;
        return { error: "Webhook verification failed" };
      }
      // The claim/lease lifecycle (claim → handle → finalize/release) runs
      // in the service; this controller only maps its outcome to the wire.
      const outcome = await processVerifiedWebhook(event, auth, auditService, deps);
      switch (outcome) {
        case "processed":
          return { received: true };
        case "duplicate":
          return { received: true, deduped: true };
        case "in-progress":
          set.status = 503;
          return {
            received: false,
            retryable: true,
            code: "WEBHOOK_IN_PROGRESS",
            error: "Webhook event is already being processed",
          };
        case "lease-lost":
          set.status = 503;
          return {
            received: false,
            retryable: true,
            code: "WEBHOOK_LEASE_LOST",
            error: "Webhook processing claim was superseded",
          };
        case "failed":
          set.status = 500;
          return { error: "Internal error processing webhook" };
      }
    }, apiTokenUnavailable);
}
