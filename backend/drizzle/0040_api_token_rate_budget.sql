-- Empty, non-credential attempt counters. No identity/session parent locks.
CREATE TABLE "api_token_rate_budget" (
	"key" text PRIMARY KEY NOT NULL,
	"used" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "api_token_rate_budget_key_check" CHECK (char_length("api_token_rate_budget"."key") = 64 AND "api_token_rate_budget"."key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "api_token_rate_budget_used_check" CHECK ("api_token_rate_budget"."used" BETWEEN 1 AND 100),
	CONSTRAINT "api_token_rate_budget_expires_at_check" CHECK (isfinite("api_token_rate_budget"."expires_at"))
);

--> statement-breakpoint
CREATE INDEX "api_token_rate_budget_expiry_idx" ON "api_token_rate_budget" USING btree ("expires_at","key");
