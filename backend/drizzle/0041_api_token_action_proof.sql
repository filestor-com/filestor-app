-- J/4.1: additive action-bound fresh-proof persistence only. No route, gate,
-- issuance or production composition is wired; FILESTOR_API_TOKENS_ENABLED is
-- unchanged. No credential, session or org-audit row is read, copied or
-- rewritten. The new request table references no session, intent or attempt;
-- intents reference it one way with no deletion cascade from the request side.
-- Composite candidate key first: the request's composite token FK needs it.
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_action_binding_uniq" UNIQUE("id","user_id","organization_id","member_id");
--> statement-breakpoint
CREATE TABLE "api_token_action_request" (
	"id" text PRIMARY KEY NOT NULL,
	"token_id" text NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"member_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"route_identity" text NOT NULL,
	"action_digest" text NOT NULL,
	"impact_fingerprint" text,
	"display" text NOT NULL,
	"state" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"admission_expires_at" timestamp with time zone NOT NULL,
	"hard_expires_at" timestamp with time zone NOT NULL,
	"approving_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"security_epoch" bigint,
	"proof_expires_at" timestamp with time zone,
	"redeemed_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "api_token_action_request_binding_uniq" UNIQUE("id","user_id","organization_id","member_id"),
	CONSTRAINT "api_token_action_request_ids_valid" CHECK (char_length("api_token_action_request"."id") = 22 AND "api_token_action_request"."id" ~ '^[A-Za-z0-9_-]{21}[AQgw]$'
    AND char_length("api_token_action_request"."token_id") = 22 AND "api_token_action_request"."token_id" ~ '^[A-Za-z0-9_-]{21}[AQgw]$'),
	CONSTRAINT "api_token_action_request_digest_valid" CHECK (char_length("api_token_action_request"."action_digest") = 64 AND "api_token_action_request"."action_digest" ~ '^[0-9a-f]{64}$'
    AND ("api_token_action_request"."impact_fingerprint" IS NULL OR (char_length("api_token_action_request"."impact_fingerprint") = 64 AND "api_token_action_request"."impact_fingerprint" ~ '^[0-9a-f]{64}$'))),
	CONSTRAINT "api_token_action_request_operation_valid" CHECK (("api_token_action_request"."operation_id", "api_token_action_request"."route_identity", "api_token_action_request"."impact_fingerprint" IS NOT NULL) IN (('roots.create', 'POST /api/roots', false), ('roots.delete', 'DELETE /api/roots/:id', true), ('roots.updateReadMode', 'PATCH /api/roots/:id', false), ('roots.updateVersioning', 'PATCH /api/roots/:id/versioning', false), ('agents.create', 'POST /api/agents', false), ('agents.delete', 'DELETE /api/agents/:id', true), ('agents.updatePolicy', 'PATCH /api/agents/:id', false), ('agents.setTunnel', 'PUT /api/agents/:id/tunnel', false), ('groups.delete', 'DELETE /api/groups/:id', true), ('groups.addMember', 'POST /api/groups/:id/members', false), ('groups.removeMember', 'DELETE /api/groups/:id/members/:userId', false), ('groups.grantAcl', 'PUT /api/groups/:id/acl', false), ('groups.revokeAcl', 'DELETE /api/groups/:id/acl', false))),
	CONSTRAINT "api_token_action_request_display_valid" CHECK (octet_length("api_token_action_request"."display") BETWEEN 2 AND 2048 AND jsonb_typeof("api_token_action_request"."display"::jsonb) = 'object'),
	CONSTRAINT "api_token_action_request_state_valid" CHECK ("api_token_action_request"."state" IN ('pending','approving','approved','redeemed','denied','canceled','expired','invalid')
    AND "api_token_action_request"."version" >= 0 AND ("api_token_action_request"."security_epoch" IS NULL OR "api_token_action_request"."security_epoch" >= 0)),
	CONSTRAINT "api_token_action_request_times_valid" CHECK (isfinite("api_token_action_request"."created_at")
    AND "api_token_action_request"."admission_expires_at" = "api_token_action_request"."created_at" + interval '10 minutes'
    AND "api_token_action_request"."hard_expires_at" = "api_token_action_request"."created_at" + interval '25 minutes'),
	CONSTRAINT "api_token_action_request_approval_valid" CHECK (("api_token_action_request"."approving_at" IS NULL OR (isfinite("api_token_action_request"."approving_at")
      AND "api_token_action_request"."approving_at" >= "api_token_action_request"."created_at" AND "api_token_action_request"."approving_at" < "api_token_action_request"."admission_expires_at"))
    AND (("api_token_action_request"."approved_at" IS NULL AND "api_token_action_request"."security_epoch" IS NULL AND "api_token_action_request"."proof_expires_at" IS NULL)
      OR ("api_token_action_request"."approving_at" IS NOT NULL AND "api_token_action_request"."approved_at" IS NOT NULL AND "api_token_action_request"."security_epoch" IS NOT NULL AND "api_token_action_request"."proof_expires_at" IS NOT NULL
        AND isfinite("api_token_action_request"."approved_at") AND "api_token_action_request"."approved_at" >= "api_token_action_request"."approving_at" AND "api_token_action_request"."approved_at" < "api_token_action_request"."hard_expires_at"
        AND isfinite("api_token_action_request"."proof_expires_at") AND "api_token_action_request"."proof_expires_at" > "api_token_action_request"."approved_at" AND "api_token_action_request"."proof_expires_at" <= "api_token_action_request"."hard_expires_at"))
    AND ("api_token_action_request"."redeemed_at" IS NULL OR ("api_token_action_request"."approved_at" IS NOT NULL AND isfinite("api_token_action_request"."redeemed_at")
      AND "api_token_action_request"."redeemed_at" >= "api_token_action_request"."approved_at" AND "api_token_action_request"."redeemed_at" < "api_token_action_request"."proof_expires_at"))),
	CONSTRAINT "api_token_action_request_state_fields_valid" CHECK (("api_token_action_request"."state" <> 'pending' OR ("api_token_action_request"."approving_at" IS NULL AND "api_token_action_request"."approved_at" IS NULL))
    AND ("api_token_action_request"."state" <> 'approving' OR ("api_token_action_request"."approving_at" IS NOT NULL AND "api_token_action_request"."approved_at" IS NULL))
    AND ("api_token_action_request"."state" NOT IN ('approved','redeemed') OR "api_token_action_request"."approved_at" IS NOT NULL)
    AND (("api_token_action_request"."state" = 'redeemed') = ("api_token_action_request"."redeemed_at" IS NOT NULL))
    AND (("api_token_action_request"."state" IN ('pending','approving','approved') AND "api_token_action_request"."finished_at" IS NULL)
      OR ("api_token_action_request"."state" IN ('redeemed','denied','canceled','expired','invalid') AND "api_token_action_request"."finished_at" IS NOT NULL AND isfinite("api_token_action_request"."finished_at")
        AND "api_token_action_request"."finished_at" >= greatest("api_token_action_request"."created_at", "api_token_action_request"."approving_at", "api_token_action_request"."approved_at", "api_token_action_request"."redeemed_at"))))
);
--> statement-breakpoint
ALTER TABLE "api_token_action_request" ADD CONSTRAINT "api_token_action_request_token_fk" FOREIGN KEY ("token_id","user_id","organization_id","member_id") REFERENCES "public"."user_api_token"("id","user_id","organization_id","member_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "api_token_action_request" ADD CONSTRAINT "api_token_action_request_member_fk" FOREIGN KEY ("member_id","user_id","organization_id") REFERENCES "public"."member"("id","user_id","organization_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_action_request_open_uniq" ON "api_token_action_request" USING btree ("token_id","action_digest") WHERE "api_token_action_request"."state" IN ('pending','approving','approved');
--> statement-breakpoint
CREATE INDEX "api_token_action_request_user_state_idx" ON "api_token_action_request" USING btree ("user_id","state","created_at");
--> statement-breakpoint
CREATE INDEX "api_token_action_request_token_idx" ON "api_token_action_request" USING btree ("token_id");
--> statement-breakpoint
CREATE INDEX "api_token_action_request_member_idx" ON "api_token_action_request" USING btree ("member_id");
--> statement-breakpoint
CREATE INDEX "api_token_action_request_expiry_idx" ON "api_token_action_request" USING btree ("hard_expires_at");
--> statement-breakpoint
-- D/1 intent purpose (A.1). Existing rows and every D/1 insert stay 'mint';
-- the replacement CHECKs keep each mint rule and add the action branch.
ALTER TABLE "api_token_mint_intent" DROP CONSTRAINT "api_token_intent_name_valid";
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" DROP CONSTRAINT "api_token_intent_scopes_valid";
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" DROP CONSTRAINT "api_token_intent_times_valid";
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ALTER COLUMN "name" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ALTER COLUMN "scopes" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ALTER COLUMN "token_expires_at" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD COLUMN "purpose" text DEFAULT 'mint' NOT NULL;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD COLUMN "action_request_id" text;
--> statement-breakpoint
-- NO ACTION is checked at statement end, so membership/user/org deletion that
-- removes intents and requests in one statement succeeds, while a bare token
-- delete with linked action intents fails closed (decision 24).
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_action_request_fk" FOREIGN KEY ("action_request_id","user_id","organization_id","member_id") REFERENCES "public"."api_token_action_request"("id","user_id","organization_id","member_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "api_token_intent_action_request_idx" ON "api_token_mint_intent" USING btree ("action_request_id");
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_purpose_valid" CHECK (("api_token_mint_intent"."purpose" = 'mint' AND "api_token_mint_intent"."action_request_id" IS NULL)
    OR ("api_token_mint_intent"."purpose" = 'action' AND "api_token_mint_intent"."action_request_id" IS NOT NULL AND char_length("api_token_mint_intent"."action_request_id") = 22 AND "api_token_mint_intent"."action_request_id" ~ '^[A-Za-z0-9_-]{21}[AQgw]$'));
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_name_valid" CHECK (("api_token_mint_intent"."purpose" = 'action' AND "api_token_mint_intent"."name" IS NULL) OR ("api_token_mint_intent"."purpose" = 'mint' AND "api_token_mint_intent"."name" IS NOT NULL AND (char_length("api_token_mint_intent"."name") BETWEEN 1 AND 80
    AND "api_token_mint_intent"."name" = btrim("api_token_mint_intent"."name", U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    AND "api_token_mint_intent"."name" !~ U&'[\0001-\001F\007F-\009F]')));
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_scopes_valid" CHECK (("api_token_mint_intent"."purpose" = 'action' AND "api_token_mint_intent"."scopes" IS NULL) OR ("api_token_mint_intent"."purpose" = 'mint' AND "api_token_mint_intent"."scopes" IS NOT NULL AND (public.user_api_token_scope_set_valid("api_token_mint_intent"."scopes")
    AND "api_token_mint_intent"."scopes" <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[])));
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_times_valid" CHECK (isfinite("api_token_mint_intent"."created_at") AND isfinite("api_token_mint_intent"."pending_expires_at") AND (
    ("api_token_mint_intent"."purpose" = 'mint' AND "api_token_mint_intent"."token_expires_at" IS NOT NULL AND isfinite("api_token_mint_intent"."token_expires_at")
      AND "api_token_mint_intent"."pending_expires_at" = "api_token_mint_intent"."created_at" + interval '10 minutes'
      AND "api_token_mint_intent"."token_expires_at" - "api_token_mint_intent"."created_at" BETWEEN interval '1 hour' AND interval '2160 hours')
    OR ("api_token_mint_intent"."purpose" = 'action' AND "api_token_mint_intent"."token_expires_at" IS NULL
      AND "api_token_mint_intent"."pending_expires_at" > "api_token_mint_intent"."created_at" AND "api_token_mint_intent"."pending_expires_at" <= "api_token_mint_intent"."created_at" + interval '10 minutes')));
--> statement-breakpoint
-- Account audit vocabulary (§4.10, A.0 round 6): the replacement payload CHECK
-- keeps every pre-J/4 account and platform branch byte-identical and appends
-- only the five api_token.action_proof.* actions.
ALTER TABLE "security_audit_event" DROP CONSTRAINT "security_audit_payload_valid";
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD COLUMN "operation_id" text;
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD COLUMN "action_request_id" text;
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD CONSTRAINT "security_audit_action_proof_valid" CHECK ((action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem', 'api_token.action_proof.approve', 'api_token.action_proof.deny') AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$' AND operation_id IN ('roots.create', 'roots.delete', 'roots.updateReadMode', 'roots.updateVersioning', 'agents.create', 'agents.delete', 'agents.updatePolicy', 'agents.setTunnel', 'groups.delete', 'groups.addMember', 'groups.removeMember', 'groups.grantAcl', 'groups.revokeAcl')) OR (action NOT IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem', 'api_token.action_proof.approve', 'api_token.action_proof.deny') AND operation_id IS NULL AND action_request_id IS NULL));
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD CONSTRAINT "security_audit_payload_valid" CHECK ((audience = 'account' AND permission IS NULL AND action IN ('api_token.create', 'api_token.rename', 'api_token.revoke', 'api_token.revoke_all') AND (
    (outcome <> 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action = 'api_token.create' AND target_token_id IS NOT NULL AND scope_names IS NOT NULL AND expires_at IS NOT NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action IN ('api_token.rename', 'api_token.revoke') AND target_token_id IS NOT NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action = 'api_token.revoke_all' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NOT NULL AND affected_count >= 0)
  )) OR (audience = 'platform' AND action = 'platform.operation' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL AND permission IS NOT NULL AND (
    (platform_authority = 'app_admin' AND permission IN ('platform:releases:manage', 'platform:audit:manage'))
    OR (platform_authority = 'better_auth_admin' AND permission IN ('auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:revoke'))
  )) OR (audience = 'account' AND permission IS NULL AND action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem', 'api_token.action_proof.approve', 'api_token.action_proof.deny') AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL AND target_token_id IS NOT NULL AND (
    (action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem') AND auth_method = 'api_token' AND api_token_id = target_token_id)
    OR (action IN ('api_token.action_proof.approve', 'api_token.action_proof.deny') AND auth_method = 'session')
  )));
--> statement-breakpoint
-- Ban trigger (§4.11, decision 18, A.7). Writing an active ban (the
-- isActiveBan rule) invalidates every open request of that user in the
-- writer's own transaction, for every writer: Better Auth ban-user/update-user
-- and direct DML. Lock order user -> request only; no session row is touched.
-- The version guard never aborts the ban itself.
CREATE FUNCTION public.filestor_user_ban_action_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.banned IS TRUE AND (NEW.ban_expires IS NULL OR NEW.ban_expires > now()) THEN
    UPDATE public.api_token_action_request
      SET state = 'invalid',
          version = CASE WHEN version < 2147483647 THEN version + 1 ELSE version END,
          finished_at = greatest(created_at, approving_at, approved_at, clock_timestamp())
      WHERE user_id = NEW.id AND state IN ('pending', 'approving', 'approved');
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER filestor_user_ban_action_proof AFTER INSERT OR UPDATE OF banned, ban_expires ON public."user"
FOR EACH ROW EXECUTE FUNCTION public.filestor_user_ban_action_proof();
