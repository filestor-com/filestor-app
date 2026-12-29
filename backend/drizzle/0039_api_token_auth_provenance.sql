CREATE TABLE "api_token_auth_provenance" (
	"attempt_id" text PRIMARY KEY NOT NULL,
	"phase" text NOT NULL,
	"version" integer NOT NULL,
	"google_identity_hash" text,
	"oauth_state_hash" text,
	"oauth_nonce_hash" text,
	"oauth_pkce_hash" text,
	"mfa_invocation_id" text,
	"candidate_session_id" text,
	"challenge_consumed_at" timestamp with time zone,
	"factor_method" text,
	CONSTRAINT "api_token_provenance_phase_valid" CHECK ("api_token_auth_provenance"."phase" IN ('first_claimed','oauth_ready','oauth_claimed','mfa_ready','mfa_claimed','complete') AND "api_token_auth_provenance"."version" >= 0),
	CONSTRAINT "api_token_provenance_hashes_valid" CHECK (("api_token_auth_provenance"."google_identity_hash" IS NULL OR "api_token_auth_provenance"."google_identity_hash" ~ '^[0-9a-f]{64}$')
    AND (("api_token_auth_provenance"."oauth_state_hash" IS NULL AND "api_token_auth_provenance"."oauth_nonce_hash" IS NULL AND "api_token_auth_provenance"."oauth_pkce_hash" IS NULL)
      OR ("api_token_auth_provenance"."oauth_state_hash" IS NOT NULL AND "api_token_auth_provenance"."oauth_nonce_hash" IS NOT NULL AND "api_token_auth_provenance"."oauth_pkce_hash" IS NOT NULL
        AND "api_token_auth_provenance"."google_identity_hash" IS NOT NULL AND "api_token_auth_provenance"."oauth_state_hash" ~ '^[0-9a-f]{64}$'
        AND "api_token_auth_provenance"."oauth_nonce_hash" ~ '^[0-9a-f]{64}$' AND "api_token_auth_provenance"."oauth_pkce_hash" ~ '^[0-9a-f]{64}$'))),
	CONSTRAINT "api_token_provenance_evidence_valid" CHECK (("api_token_auth_provenance"."phase" NOT IN ('oauth_ready','oauth_claimed') OR "api_token_auth_provenance"."oauth_state_hash" IS NOT NULL)
    AND ("api_token_auth_provenance"."mfa_invocation_id" IS NULL OR "api_token_auth_provenance"."mfa_invocation_id" ~ '^[A-Za-z0-9_-]{21}[AQgw]$')
    AND ("api_token_auth_provenance"."phase" <> 'mfa_claimed' OR "api_token_auth_provenance"."mfa_invocation_id" IS NOT NULL)
    AND (("api_token_auth_provenance"."phase" = 'complete' AND "api_token_auth_provenance"."candidate_session_id" IS NOT NULL) OR ("api_token_auth_provenance"."phase" <> 'complete' AND "api_token_auth_provenance"."candidate_session_id" IS NULL))
    AND (("api_token_auth_provenance"."challenge_consumed_at" IS NULL AND "api_token_auth_provenance"."factor_method" IS NULL)
      OR ("api_token_auth_provenance"."challenge_consumed_at" IS NOT NULL AND isfinite("api_token_auth_provenance"."challenge_consumed_at") AND "api_token_auth_provenance"."factor_method" IS NOT NULL
        AND "api_token_auth_provenance"."factor_method" IN ('totp','backup') AND "api_token_auth_provenance"."mfa_invocation_id" IS NOT NULL AND "api_token_auth_provenance"."phase" = 'complete')))
);

--> statement-breakpoint
ALTER TABLE "api_token_auth_provenance" ADD CONSTRAINT "api_token_auth_provenance_attempt_id_api_token_mint_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."api_token_mint_attempt"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_token_auth_provenance" ADD CONSTRAINT "api_token_auth_provenance_candidate_session_id_session_id_fk" FOREIGN KEY ("candidate_session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_provenance_state_uniq" ON "api_token_auth_provenance" USING btree ("oauth_state_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_provenance_mfa_invocation_uniq" ON "api_token_auth_provenance" USING btree ("mfa_invocation_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_provenance_session_uniq" ON "api_token_auth_provenance" USING btree ("candidate_session_id");
