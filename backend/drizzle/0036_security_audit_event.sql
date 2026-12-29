-- B/4: separate empty account/platform sink; no credential or org-audit backfill.
-- Historical identity IDs intentionally have no foreign keys.
CREATE TABLE "security_audit_event" (
	"id" text PRIMARY KEY NOT NULL,
	"audience" text NOT NULL,
	"account_user_id" text,
	"platform_authority" text,
	"actor_user_id" text NOT NULL,
	"auth_method" text NOT NULL,
	"api_token_id" text,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"target_token_id" text,
	"scope_names" text[],
	"expires_at" timestamp with time zone,
	"affected_count" integer,
	"permission" text,
	"reason" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "security_audit_audience_valid" CHECK ((audience = 'account' AND account_user_id = actor_user_id AND account_user_id IS NOT NULL AND platform_authority IS NULL) OR (audience = 'platform' AND account_user_id IS NULL AND platform_authority IS NOT NULL AND platform_authority IN ('app_admin', 'better_auth_admin'))),
	CONSTRAINT "security_audit_actor_valid" CHECK (char_length(actor_user_id) BETWEEN 1 AND 128 AND actor_user_id !~ U&'[\0001-\001F\007F-\009F]'),
	CONSTRAINT "security_audit_auth_valid" CHECK ((auth_method = 'session' AND api_token_id IS NULL) OR (auth_method = 'api_token' AND api_token_id IS NOT NULL AND char_length(api_token_id) = 22 AND api_token_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$')),
	CONSTRAINT "security_audit_time_valid" CHECK (isfinite(created_at) AND (expires_at IS NULL OR isfinite(expires_at))),
	CONSTRAINT "security_audit_outcome_valid" CHECK (outcome IN ('success', 'denied', 'failed') AND ((outcome = 'success' AND reason IS NULL) OR (outcome <> 'success' AND reason IS NOT NULL AND reason IN ('invalid_input', 'not_found', 'forbidden', 'reauth_required', 'unavailable')))),
	CONSTRAINT "security_audit_target_valid" CHECK (target_token_id IS NULL OR (char_length(target_token_id) = 22 AND target_token_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$')),
	CONSTRAINT "security_audit_scopes_valid" CHECK (scope_names IS NULL OR (public.user_api_token_scope_set_valid(scope_names) AND scope_names <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[])),
	CONSTRAINT "security_audit_payload_valid" CHECK ((audience = 'account' AND permission IS NULL AND action IN ('api_token.create', 'api_token.rename', 'api_token.revoke', 'api_token.revoke_all') AND (
    (outcome <> 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action = 'api_token.create' AND target_token_id IS NOT NULL AND scope_names IS NOT NULL AND expires_at IS NOT NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action IN ('api_token.rename', 'api_token.revoke') AND target_token_id IS NOT NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action = 'api_token.revoke_all' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NOT NULL AND affected_count >= 0)
  )) OR (audience = 'platform' AND action = 'platform.operation' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL AND permission IS NOT NULL AND (
    (platform_authority = 'app_admin' AND permission IN ('platform:releases:manage', 'platform:audit:manage'))
    OR (platform_authority = 'better_auth_admin' AND permission IN ('auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:revoke'))
  )))
);

--> statement-breakpoint
CREATE INDEX "security_audit_account_created_idx" ON "security_audit_event" USING btree ("account_user_id","created_at" DESC NULLS LAST,"id");
--> statement-breakpoint
CREATE INDEX "security_audit_platform_created_idx" ON "security_audit_event" USING btree ("platform_authority","created_at" DESC NULLS LAST,"id");
--> statement-breakpoint
CREATE INDEX "security_audit_created_at_idx" ON "security_audit_event" USING btree ("created_at");
