-- D/1: empty intent/attempt persistence only; no credential backfill or issuance.
-- This additive index binds both initial and final session IDs to the same user.
CREATE UNIQUE INDEX "session_api_token_intent_binding_uniq" ON "session" USING btree ("id", "user_id");
--> statement-breakpoint
CREATE TABLE "api_token_mint_intent" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"member_id" text NOT NULL,
	"initial_session_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"correlation_hash" text NOT NULL,
	"name" text NOT NULL,
	"scopes" text[] NOT NULL,
	"token_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"pending_expires_at" timestamp with time zone NOT NULL,
	"state" text NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "api_token_intent_binding_uniq" UNIQUE("id","user_id","initial_session_id"),
	CONSTRAINT "api_token_intent_id_valid" CHECK (char_length("api_token_mint_intent"."id") = 22 AND "api_token_mint_intent"."id" ~ '^[A-Za-z0-9_-]{21}[AQgw]$'),
	CONSTRAINT "api_token_intent_hashes_valid" CHECK (char_length("api_token_mint_intent"."request_hash") = 64 AND char_length("api_token_mint_intent"."correlation_hash") = 64 AND "api_token_mint_intent"."request_hash" ~ '^[0-9a-f]{64}$' AND "api_token_mint_intent"."correlation_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "api_token_intent_state_valid" CHECK ("api_token_mint_intent"."state" IN ('active','consumed','invalid','canceled','superseded','expired') AND "api_token_mint_intent"."version" >= 0),
	CONSTRAINT "api_token_intent_name_valid" CHECK (char_length("api_token_mint_intent"."name") BETWEEN 1 AND 80
    AND "api_token_mint_intent"."name" = btrim("api_token_mint_intent"."name", U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    AND "api_token_mint_intent"."name" !~ U&'[\0001-\001F\007F-\009F]'),
	CONSTRAINT "api_token_intent_scopes_valid" CHECK (public.user_api_token_scope_set_valid("api_token_mint_intent"."scopes")
    AND "api_token_mint_intent"."scopes" <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[]),
	CONSTRAINT "api_token_intent_times_valid" CHECK (isfinite("api_token_mint_intent"."created_at") AND isfinite("api_token_mint_intent"."pending_expires_at") AND isfinite("api_token_mint_intent"."token_expires_at")
    AND "api_token_mint_intent"."pending_expires_at" = "api_token_mint_intent"."created_at" + interval '10 minutes'
    AND "api_token_mint_intent"."token_expires_at" - "api_token_mint_intent"."created_at" BETWEEN interval '1 hour' AND interval '2160 hours')
);

--> statement-breakpoint
CREATE TABLE "api_token_mint_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"intent_id" text NOT NULL,
	"user_id" text NOT NULL,
	"initial_session_id" text NOT NULL,
	"state" text NOT NULL,
	"version" integer NOT NULL,
	"security_epoch" bigint NOT NULL,
	"mfa_required" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"pending_expires_at" timestamp with time zone NOT NULL,
	"first_factor" text NOT NULL,
	"invocation_id" text NOT NULL,
	"first_factor_completed_at" timestamp with time zone,
	"challenge_hash" text,
	"challenge_bound_at" timestamp with time zone,
	"challenge_consumed_at" timestamp with time zone,
	"final_session_id" text,
	"authenticated_at" timestamp with time zone,
	"proof_expires_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "api_token_attempt_id_valid" CHECK (char_length("api_token_mint_attempt"."id") = 22 AND "api_token_mint_attempt"."id" ~ '^[A-Za-z0-9_-]{21}[AQgw]$'),
	CONSTRAINT "api_token_attempt_state_valid" CHECK ("api_token_mint_attempt"."state" IN ('pending','first_factor_complete','challenge_bound','verified','consumed','invalid','canceled','superseded','expired')
    AND "api_token_mint_attempt"."version" >= 0 AND "api_token_mint_attempt"."security_epoch" >= 0),
	CONSTRAINT "api_token_attempt_pending_time_valid" CHECK (isfinite("api_token_mint_attempt"."created_at") AND isfinite("api_token_mint_attempt"."pending_expires_at")
    AND "api_token_mint_attempt"."pending_expires_at" = "api_token_mint_attempt"."created_at" + interval '10 minutes'),
	CONSTRAINT "api_token_attempt_factor_valid" CHECK ("api_token_mint_attempt"."first_factor" IN ('email','username','google')
    AND char_length("api_token_mint_attempt"."invocation_id") = 22 AND "api_token_mint_attempt"."invocation_id" ~ '^[A-Za-z0-9_-]{21}[AQgw]$'
    AND ("api_token_mint_attempt"."first_factor_completed_at" IS NULL OR (isfinite("api_token_mint_attempt"."first_factor_completed_at")
      AND "api_token_mint_attempt"."first_factor_completed_at" >= "api_token_mint_attempt"."created_at" AND "api_token_mint_attempt"."first_factor_completed_at" < "api_token_mint_attempt"."pending_expires_at"))),
	CONSTRAINT "api_token_attempt_challenge_valid" CHECK (("api_token_mint_attempt"."challenge_hash" IS NULL AND "api_token_mint_attempt"."challenge_bound_at" IS NULL AND "api_token_mint_attempt"."challenge_consumed_at" IS NULL)
    OR ("api_token_mint_attempt"."mfa_required" AND "api_token_mint_attempt"."first_factor_completed_at" IS NOT NULL AND "api_token_mint_attempt"."challenge_hash" IS NOT NULL AND char_length("api_token_mint_attempt"."challenge_hash") = 64 AND "api_token_mint_attempt"."challenge_hash" ~ '^[0-9a-f]{64}$'
      AND "api_token_mint_attempt"."challenge_bound_at" IS NOT NULL AND isfinite("api_token_mint_attempt"."challenge_bound_at") AND "api_token_mint_attempt"."challenge_bound_at" >= "api_token_mint_attempt"."first_factor_completed_at"
      AND "api_token_mint_attempt"."challenge_bound_at" < "api_token_mint_attempt"."pending_expires_at" AND ("api_token_mint_attempt"."challenge_consumed_at" IS NULL OR (isfinite("api_token_mint_attempt"."challenge_consumed_at")
        AND "api_token_mint_attempt"."challenge_consumed_at" >= "api_token_mint_attempt"."challenge_bound_at" AND "api_token_mint_attempt"."challenge_consumed_at" < "api_token_mint_attempt"."pending_expires_at")))),
	CONSTRAINT "api_token_attempt_verification_valid" CHECK (("api_token_mint_attempt"."final_session_id" IS NULL AND "api_token_mint_attempt"."authenticated_at" IS NULL AND "api_token_mint_attempt"."proof_expires_at" IS NULL AND "api_token_mint_attempt"."challenge_consumed_at" IS NULL)
    OR ("api_token_mint_attempt"."final_session_id" IS NOT NULL AND "api_token_mint_attempt"."final_session_id" <> "api_token_mint_attempt"."initial_session_id" AND "api_token_mint_attempt"."first_factor_completed_at" IS NOT NULL
      AND "api_token_mint_attempt"."authenticated_at" IS NOT NULL AND isfinite("api_token_mint_attempt"."authenticated_at") AND "api_token_mint_attempt"."authenticated_at" >= "api_token_mint_attempt"."first_factor_completed_at"
      AND "api_token_mint_attempt"."authenticated_at" < "api_token_mint_attempt"."pending_expires_at" AND "api_token_mint_attempt"."proof_expires_at" IS NOT NULL AND isfinite("api_token_mint_attempt"."proof_expires_at")
      AND "api_token_mint_attempt"."proof_expires_at" = "api_token_mint_attempt"."authenticated_at" + interval '5 minutes'
      AND (NOT "api_token_mint_attempt"."mfa_required" OR ("api_token_mint_attempt"."challenge_consumed_at" IS NOT NULL AND "api_token_mint_attempt"."challenge_consumed_at" <= "api_token_mint_attempt"."authenticated_at")))),
	CONSTRAINT "api_token_attempt_state_fields_valid" CHECK (("api_token_mint_attempt"."state" <> 'pending' OR "api_token_mint_attempt"."first_factor_completed_at" IS NULL)
    AND ("api_token_mint_attempt"."state" NOT IN ('first_factor_complete','challenge_bound','verified','consumed') OR "api_token_mint_attempt"."first_factor_completed_at" IS NOT NULL)
    AND ("api_token_mint_attempt"."state" <> 'first_factor_complete' OR "api_token_mint_attempt"."challenge_bound_at" IS NULL)
    AND ("api_token_mint_attempt"."state" <> 'challenge_bound' OR "api_token_mint_attempt"."challenge_bound_at" IS NOT NULL)
    AND ("api_token_mint_attempt"."state" NOT IN ('pending','first_factor_complete','challenge_bound') OR "api_token_mint_attempt"."authenticated_at" IS NULL)
    AND ("api_token_mint_attempt"."state" NOT IN ('verified','consumed') OR "api_token_mint_attempt"."authenticated_at" IS NOT NULL)
    AND (("api_token_mint_attempt"."state" IN ('pending','first_factor_complete','challenge_bound','verified') AND "api_token_mint_attempt"."finished_at" IS NULL)
      OR ("api_token_mint_attempt"."state" IN ('consumed','invalid','canceled','superseded','expired') AND "api_token_mint_attempt"."finished_at" IS NOT NULL
        AND isfinite("api_token_mint_attempt"."finished_at") AND "api_token_mint_attempt"."finished_at" >= greatest("api_token_mint_attempt"."created_at", "api_token_mint_attempt"."first_factor_completed_at",
          "api_token_mint_attempt"."challenge_bound_at", "api_token_mint_attempt"."challenge_consumed_at", "api_token_mint_attempt"."authenticated_at"))))
);

--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_mint_intent_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_mint_intent_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_member_binding_fk" FOREIGN KEY ("member_id","user_id","organization_id") REFERENCES "public"."member"("id","user_id","organization_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_session_binding_fk" FOREIGN KEY ("initial_session_id","user_id") REFERENCES "public"."session"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_token_mint_attempt" ADD CONSTRAINT "api_token_attempt_intent_binding_fk" FOREIGN KEY ("intent_id","user_id","initial_session_id") REFERENCES "public"."api_token_mint_intent"("id","user_id","initial_session_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_token_mint_attempt" ADD CONSTRAINT "api_token_attempt_final_session_fk" FOREIGN KEY ("final_session_id","user_id") REFERENCES "public"."session"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_intent_active_session_uniq" ON "api_token_mint_intent" USING btree ("initial_session_id") WHERE "api_token_mint_intent"."state" = 'active';
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_intent_correlation_uniq" ON "api_token_mint_intent" USING btree ("correlation_hash");
--> statement-breakpoint
CREATE INDEX "api_token_intent_member_idx" ON "api_token_mint_intent" USING btree ("member_id");
--> statement-breakpoint
CREATE INDEX "api_token_intent_expiry_idx" ON "api_token_mint_intent" USING btree ("pending_expires_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_attempt_active_session_uniq" ON "api_token_mint_attempt" USING btree ("initial_session_id") WHERE "api_token_mint_attempt"."state" IN ('pending','first_factor_complete','challenge_bound','verified');
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_attempt_invocation_uniq" ON "api_token_mint_attempt" USING btree ("invocation_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_attempt_challenge_uniq" ON "api_token_mint_attempt" USING btree ("challenge_hash") WHERE "api_token_mint_attempt"."challenge_hash" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_attempt_final_session_uniq" ON "api_token_mint_attempt" USING btree ("final_session_id") WHERE "api_token_mint_attempt"."final_session_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "api_token_attempt_intent_idx" ON "api_token_mint_attempt" USING btree ("intent_id");
