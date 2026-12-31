CREATE TABLE "agent_context" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" text NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"type" text NOT NULL,
	"priority" integer NOT NULL,
	"instruction" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	CONSTRAINT "agent_context_type" CHECK ("agent_context"."type" IN ('notes', 'files', 'issues', 'boards')),
	CONSTRAINT "agent_context_priority" CHECK ("agent_context"."priority" >= 1),
	CONSTRAINT "agent_context_instruction" CHECK (char_length("agent_context"."instruction") BETWEEN 1 AND 500)
);

--> statement-breakpoint
ALTER TABLE "user_api_token" DROP CONSTRAINT "user_api_token_scopes_valid";
--> statement-breakpoint
ALTER TABLE "security_audit_event" DROP CONSTRAINT "security_audit_scopes_valid";
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" DROP CONSTRAINT "api_token_intent_scopes_valid";
--> statement-breakpoint
ALTER TABLE "agent_context" ADD CONSTRAINT "agent_context_membership" FOREIGN KEY ("member_id","user_id","organization_id") REFERENCES "public"."member"("id","user_id","organization_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "agent_context_member_idx" ON "agent_context" USING btree ("member_id");
--> statement-breakpoint
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_scopes_valid" CHECK (public.user_api_token_scope_set_valid("user_api_token"."scopes")
    AND "user_api_token"."scopes" <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'boards:read', 'boards:write', 'boards:manage', 'issues:read', 'issues:write', 'issues:manage', 'context:read', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[]);
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD CONSTRAINT "security_audit_scopes_valid" CHECK (scope_names IS NULL OR (public.user_api_token_scope_set_valid(scope_names) AND scope_names <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'boards:read', 'boards:write', 'boards:manage', 'issues:read', 'issues:write', 'issues:manage', 'context:read', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[]));
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_scopes_valid" CHECK (("api_token_mint_intent"."purpose" = 'action' AND "api_token_mint_intent"."scopes" IS NULL) OR ("api_token_mint_intent"."purpose" = 'mint' AND "api_token_mint_intent"."scopes" IS NOT NULL AND (public.user_api_token_scope_set_valid("api_token_mint_intent"."scopes")
    AND "api_token_mint_intent"."scopes" <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'boards:read', 'boards:write', 'boards:manage', 'issues:read', 'issues:write', 'issues:manage', 'context:read', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[])));
