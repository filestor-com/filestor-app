-- Idempotency log for Stripe webhook events. Stripe's delivery is at-least-
-- once: any successfully-200'd event may still be redelivered (network blip,
-- dashboard "Resend" button, or Stripe-side retry after a transient backend
-- issue). The handler primary-key-INSERTs into this table to atomically claim
-- the event before doing any side effects; concurrent deliveries lose the
-- INSERT and skip. On handler failure the claim row is deleted so the next
-- retry can re-process.
CREATE TABLE IF NOT EXISTS "stripe_webhook_event" (
  "id" text PRIMARY KEY NOT NULL,
  "type" text NOT NULL,
  "processed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stripe_webhook_event_processed_at_idx" ON "stripe_webhook_event" ("processed_at");
