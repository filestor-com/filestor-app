-- B/1: additive, empty, hash-only user API-token storage. No credential
-- backfill and no auth/issuance enablement. Existing sessions are untouched.
-- The composite FK makes all three issuing-identity fields agree, and a
-- deleted member can never be replaced by a new membership for this token.
CREATE UNIQUE INDEX "member_api_token_binding_uniq" ON "member" USING btree ("id", "user_id", "organization_id");
--> statement-breakpoint
-- Scope sets use a canonical one-dimensional, sorted, duplicate-free text
-- array. The empty set grants no ordinary route. Closed names are checked by
-- the table constraint below; a later scope change requires its own migration.
-- This pure constraint helper reads no tables and contains no authorization.
CREATE FUNCTION public.user_api_token_scope_set_valid(value text[])
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE
    WHEN cardinality(value) = 0 THEN true
    WHEN array_ndims(value) <> 1 OR array_lower(value, 1) <> 1 THEN false
    ELSE array_position(value, NULL) IS NULL AND value = ARRAY(
      SELECT DISTINCT scope COLLATE "C" FROM unnest(value) AS scope ORDER BY 1
    )
  END
$$;
--> statement-breakpoint
CREATE TABLE "user_api_token" (
	"id" text PRIMARY KEY NOT NULL,
	"secret_hash" text NOT NULL,
	"format_version" integer NOT NULL,
	"name" text NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"member_id" text NOT NULL,
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" text,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "user_api_token_id_canonical" CHECK (char_length("user_api_token"."id") = 22 AND "user_api_token"."id" ~ '^[A-Za-z0-9_-]{21}[AQgw]$'),
	CONSTRAINT "user_api_token_hash_sha256" CHECK (char_length("user_api_token"."secret_hash") = 64 AND "user_api_token"."secret_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "user_api_token_format_v1" CHECK ("user_api_token"."format_version" = 1),
	CONSTRAINT "user_api_token_name_valid" CHECK (char_length("user_api_token"."name") BETWEEN 1 AND 80
    AND "user_api_token"."name" = btrim("user_api_token"."name", U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    AND "user_api_token"."name" !~ U&'[\0001-\001F\007F-\009F]'),
	CONSTRAINT "user_api_token_scopes_valid" CHECK (public.user_api_token_scope_set_valid("user_api_token"."scopes")
    AND "user_api_token"."scopes" <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[]),
	CONSTRAINT "user_api_token_lifetime_valid" CHECK (isfinite("user_api_token"."created_at") AND isfinite("user_api_token"."expires_at")
    AND "user_api_token"."expires_at" - "user_api_token"."created_at" BETWEEN interval '1 hour' AND interval '2160 hours'),
	CONSTRAINT "user_api_token_revocation_valid" CHECK (("user_api_token"."revoked_at" IS NULL AND "user_api_token"."revoked_by_user_id" IS NULL)
    OR ("user_api_token"."revoked_at" IS NOT NULL AND isfinite("user_api_token"."revoked_at") AND "user_api_token"."revoked_at" >= "user_api_token"."created_at")),
	CONSTRAINT "user_api_token_last_used_valid" CHECK ("user_api_token"."last_used_at" IS NULL
    OR (isfinite("user_api_token"."last_used_at") AND "user_api_token"."last_used_at" >= "user_api_token"."created_at"))
);

--> statement-breakpoint
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_revoked_by_user_id_user_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_member_binding_fk" FOREIGN KEY ("member_id","user_id","organization_id") REFERENCES "public"."member"("id","user_id","organization_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "user_api_token_management_idx" ON "user_api_token" USING btree ("user_id","organization_id","created_at","id");
--> statement-breakpoint
CREATE INDEX "user_api_token_member_idx" ON "user_api_token" USING btree ("member_id");
