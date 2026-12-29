-- Email-verification codes issued during the signup wizard. A row is created
-- when /api/signup/send-verification fires; deleted (or marked used) when
-- /api/signup/verify-code consumes it.
--
-- The code is stored as a SHA-256 hash so a DB leak doesn't expose live codes.
-- `email` is stored lower-cased for case-insensitive lookup; we still want
-- the index for the lookup-by-email pattern in /verify-code.
CREATE TABLE IF NOT EXISTS "signup_verification" (
  "id" text PRIMARY KEY NOT NULL,
  "email" text NOT NULL,
  "code_hash" text NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "signup_verification_email_idx" ON "signup_verification" ("email");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "signup_verification_expires_at_idx" ON "signup_verification" ("expires_at");

--> statement-breakpoint

-- Opaque one-time tokens issued after a successful code verification. The
-- frontend hands the token to /api/auth/sign-up/email (via header) on step 3
-- Continue; the signup gate consumes (and deletes) the row before forwarding
-- to Better Auth. Hashed at rest so a leak doesn't grant bypass tokens.
CREATE TABLE IF NOT EXISTS "signup_token" (
  "id" text PRIMARY KEY NOT NULL,
  "email" text NOT NULL,
  "token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "signup_token_token_hash_idx" ON "signup_token" ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "signup_token_expires_at_idx" ON "signup_token" ("expires_at");
