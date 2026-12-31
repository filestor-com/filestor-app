CREATE TABLE "team_context" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"root_id" text NOT NULL,
	"database_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"mode" text DEFAULT 'optional' NOT NULL,
	"policy_revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	"record_id" uuid,
	"record_key" text,
	CONSTRAINT "team_context_mode" CHECK ("team_context"."mode" in ('optional', 'required')),
	CONSTRAINT "team_context_binding" CHECK (("team_context"."record_id" is null) = ("team_context"."record_key" is null))
);

--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" DROP CONSTRAINT "api_token_intent_scopes_valid";
--> statement-breakpoint
ALTER TABLE "security_audit_event" DROP CONSTRAINT "security_audit_scopes_valid";
--> statement-breakpoint
ALTER TABLE "user_api_token" DROP CONSTRAINT "user_api_token_scopes_valid";
--> statement-breakpoint
ALTER TABLE "team_context" ADD CONSTRAINT "team_context_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "team_context" ADD CONSTRAINT "team_context_root_fkey" FOREIGN KEY ("organization_id","root_id") REFERENCES "public"."root"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_scopes_valid" CHECK (("api_token_mint_intent"."purpose" = 'action' AND "api_token_mint_intent"."scopes" IS NULL) OR ("api_token_mint_intent"."purpose" = 'mint' AND "api_token_mint_intent"."scopes" IS NOT NULL AND (public.user_api_token_scope_set_valid("api_token_mint_intent"."scopes")
    AND "api_token_mint_intent"."scopes" <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'boards:read', 'boards:write', 'boards:manage', 'issues:read', 'issues:write', 'issues:manage', 'context:read', 'context:team:read', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[])));
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD CONSTRAINT "security_audit_scopes_valid" CHECK (scope_names IS NULL OR (public.user_api_token_scope_set_valid(scope_names) AND scope_names <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'boards:read', 'boards:write', 'boards:manage', 'issues:read', 'issues:write', 'issues:manage', 'context:read', 'context:team:read', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[]));
--> statement-breakpoint
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_scopes_valid" CHECK (public.user_api_token_scope_set_valid("user_api_token"."scopes")
    AND "user_api_token"."scopes" <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'boards:read', 'boards:write', 'boards:manage', 'issues:read', 'issues:write', 'issues:manage', 'context:read', 'context:team:read', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[]);
--> statement-breakpoint
CREATE FUNCTION rotate_team_policy_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE team_context SET policy_revision = gen_random_uuid() WHERE organization_id = NEW.id;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER team_context_entitlement AFTER UPDATE OF metadata ON organization
FOR EACH ROW WHEN (OLD.metadata IS DISTINCT FROM NEW.metadata) EXECUTE FUNCTION rotate_team_policy_revision();
