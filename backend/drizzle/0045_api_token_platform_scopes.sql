-- K/1a: additive platform-scope CHECKs (docs/design/api-token-platform-authority.md
-- §5.3, decisions 4, 16 and 24). A selection or token carrying any of the four
-- platform scopes carries only platform scopes and expires at most 168 hours
-- after creation. No existing constraint is replaced, no row is rewritten and
-- no issuance or route is wired here. The preflight refuses, by table, rule and
-- count, predecessor-valid rows (revoked or not) that the new CHECKs would
-- reject; the migration is one transaction, so a refusal changes nothing.
DO $$
DECLARE
  platform_scopes constant text[] := ARRAY['platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage']::text[];
  violating bigint;
  violations text := '';
BEGIN
  SELECT count(*) INTO violating FROM "user_api_token" WHERE "scopes" && platform_scopes AND NOT "scopes" <@ platform_scopes;
  IF violating > 0 THEN violations := violations || format(' user_api_token: %s row(s) violate exclusivity (platform scopes mixed with other scopes);', violating); END IF;
  SELECT count(*) INTO violating FROM "user_api_token" WHERE "scopes" && platform_scopes AND "expires_at" - "created_at" > interval '168 hours';
  IF violating > 0 THEN violations := violations || format(' user_api_token: %s row(s) violate lifetime (platform scope with more than 168 hours);', violating); END IF;
  SELECT count(*) INTO violating FROM "api_token_mint_intent" WHERE "scopes" && platform_scopes AND NOT "scopes" <@ platform_scopes;
  IF violating > 0 THEN violations := violations || format(' api_token_mint_intent: %s row(s) violate exclusivity (platform scopes mixed with other scopes);', violating); END IF;
  SELECT count(*) INTO violating FROM "api_token_mint_intent" WHERE "scopes" && platform_scopes AND "token_expires_at" - "created_at" > interval '168 hours';
  IF violating > 0 THEN violations := violations || format(' api_token_mint_intent: %s row(s) violate lifetime (platform scope with more than 168 hours);', violating); END IF;
  IF violations <> '' THEN
    RAISE EXCEPTION 'Migration 0045_api_token_platform_scopes refused, nothing was changed:% Remediation: delete those user_api_token or api_token_mint_intent rows (their security_audit_event rows have no foreign key and survive), then restart.', violations;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_platform_exclusive" CHECK (NOT ("api_token_mint_intent"."scopes" && ARRAY['platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage']::text[]) OR "api_token_mint_intent"."scopes" <@ ARRAY['platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage']::text[]);
--> statement-breakpoint
ALTER TABLE "api_token_mint_intent" ADD CONSTRAINT "api_token_intent_platform_lifetime" CHECK (NOT ("api_token_mint_intent"."scopes" && ARRAY['platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage']::text[]) OR "api_token_mint_intent"."token_expires_at" - "api_token_mint_intent"."created_at" <= interval '168 hours');
--> statement-breakpoint
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_platform_exclusive" CHECK (NOT ("user_api_token"."scopes" && ARRAY['platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage']::text[]) OR "user_api_token"."scopes" <@ ARRAY['platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage']::text[]);
--> statement-breakpoint
ALTER TABLE "user_api_token" ADD CONSTRAINT "user_api_token_platform_lifetime" CHECK (NOT ("user_api_token"."scopes" && ARRAY['platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage']::text[]) OR "user_api_token"."expires_at" - "user_api_token"."created_at" <= interval '168 hours');
