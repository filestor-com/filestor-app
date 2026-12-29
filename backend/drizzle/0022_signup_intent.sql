CREATE TABLE IF NOT EXISTS "signup_intent" (
  "id" text PRIMARY KEY NOT NULL,
  "token_hash" text NOT NULL,
  "provider" text NOT NULL,
  "email" text NOT NULL,
  "name" text NOT NULL,
  "google_sub" text,
  "image" text,
  "pending_password" text,
  "plan" text,
  "status" text DEFAULT 'pending' NOT NULL,
  "stripe_checkout_session_id" text,
  "stripe_customer_id" text,
  "stripe_subscription_id" text,
  "account_created_user_id" text,
  "account_created_organization_id" text,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  CONSTRAINT "signup_intent_token_hash_unique" UNIQUE("token_hash"),
  CONSTRAINT "signup_intent_stripe_checkout_session_id_unique" UNIQUE("stripe_checkout_session_id")
);

CREATE INDEX IF NOT EXISTS "signup_intent_token_hash_idx" ON "signup_intent" USING btree ("token_hash");
CREATE INDEX IF NOT EXISTS "signup_intent_email_idx" ON "signup_intent" USING btree ("email");
CREATE INDEX IF NOT EXISTS "signup_intent_google_sub_idx" ON "signup_intent" USING btree ("google_sub");
CREATE INDEX IF NOT EXISTS "signup_intent_checkout_session_idx" ON "signup_intent" USING btree ("stripe_checkout_session_id");
CREATE INDEX IF NOT EXISTS "signup_intent_expires_at_idx" ON "signup_intent" USING btree ("expires_at");
