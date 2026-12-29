-- Keep webhook claims short-lived: handler orchestration now runs outside a
-- database transaction. Existing rows represent successfully processed events.
ALTER TABLE "stripe_webhook_event"
  ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'processed';

ALTER TABLE "stripe_webhook_event"
  ADD CONSTRAINT "stripe_webhook_event_status_check"
  CHECK ("status" IN ('processing', 'processed'));
