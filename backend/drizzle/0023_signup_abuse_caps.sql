-- P2a: per-destination email send budget on pending_user.
--
-- The previous flow let an attacker call POST /api/signup/send-verification
-- with any email any number of times. Cap that at 2 sends per email
-- per 15-minute window so an attacker can't inbox-bomb arbitrary
-- addresses with verification codes (and can't keep recreating a
-- pending_user row with attacker-typed names to seed downstream Stripe
-- customer pollution).
--
-- Window mechanics: when `window_started_at` is older than the
-- enforcement window OR null, the service resets `send_count = 1` and
-- bumps the window. Otherwise it increments `send_count` and throws
-- 429 if the new count exceeds the cap.

ALTER TABLE "pending_user" ADD COLUMN IF NOT EXISTS "send_count" integer NOT NULL DEFAULT 0;
ALTER TABLE "pending_user" ADD COLUMN IF NOT EXISTS "window_started_at" timestamp with time zone;

-- Daily signup-intent quota cap. Dedicated counter table keyed by
-- UTC date so the increment-and-check is one atomic
-- INSERT ... ON CONFLICT DO UPDATE RETURNING. Refilled lazily on the
-- first write of a new day (the service inserts a new (date, count)
-- row instead of mutating yesterday's).
CREATE TABLE IF NOT EXISTS "signup_intent_daily_count" (
  "day" date PRIMARY KEY,
  "count" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "signup_intent_daily_count_day_idx"
  ON "signup_intent_daily_count" USING btree ("day");
