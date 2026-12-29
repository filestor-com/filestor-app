-- Serialize only this additive migration against concurrent auth writers so
-- no user can appear between reference initialization and trigger creation.
LOCK TABLE public."user", public.account, public.two_factor IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
CREATE TABLE "api_token_security_state" (
  "user_id" text PRIMARY KEY NOT NULL,
  "epoch" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "api_token_security_epoch_nonnegative" CHECK ("api_token_security_state"."epoch" >= 0)
);
--> statement-breakpoint
ALTER TABLE "api_token_security_state" ADD CONSTRAINT "api_token_security_state_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Only identity references are initialized. No credential/auth row is copied.
INSERT INTO public.api_token_security_state (user_id) SELECT id FROM public."user";
--> statement-breakpoint
CREATE FUNCTION public.filestor_advance_auth_security(owner_id text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  -- Same owner -> security ordering as admission/consume. During user DELETE
  -- cascades the owner is already gone and all intents/PATs cascade too.
  PERFORM 1 FROM public."user" WHERE id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.api_token_security_state SET epoch = epoch + 1 WHERE user_id = owner_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issuance security state unavailable'; END IF;
  -- bigint overflow aborts the entire security mutation, never wraps.
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.filestor_user_security_epoch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.api_token_security_state(user_id) VALUES (NEW.id);
  ELSIF ROW(OLD.email, OLD.email_verified, OLD.username, OLD.two_factor_enabled)
        IS DISTINCT FROM ROW(NEW.email, NEW.email_verified, NEW.username, NEW.two_factor_enabled) THEN
    PERFORM public.filestor_advance_auth_security(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER filestor_user_security_epoch AFTER INSERT OR UPDATE ON public."user"
FOR EACH ROW EXECUTE FUNCTION public.filestor_user_security_epoch();
--> statement-breakpoint
-- OAuth grants are sets. Token refresh with an equivalent scope ordering is
-- routine; an actual grant change is a linked-provider security change.
CREATE FUNCTION public.filestor_oauth_scope_set(value text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT COALESCE(array_agg(DISTINCT scope ORDER BY scope), ARRAY[]::text[])
  FROM regexp_split_to_table(COALESCE(value, ''), '[[:space:]]+') AS scope WHERE scope <> '';
$$;
--> statement-breakpoint
CREATE FUNCTION public.filestor_account_security_epoch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE owner_id text;
BEGIN
  IF TG_OP = 'UPDATE' AND
    ROW(OLD.id, OLD.account_id, OLD.provider_id, OLD.user_id, OLD.password, public.filestor_oauth_scope_set(OLD.scope))
      IS NOT DISTINCT FROM
    ROW(NEW.id, NEW.account_id, NEW.provider_id, NEW.user_id, NEW.password, public.filestor_oauth_scope_set(NEW.scope))
  THEN RETURN NULL; END IF;
  -- Deterministic order also covers trusted ownership reassignment.
  FOR owner_id IN SELECT DISTINCT id FROM unnest(ARRAY[
    CASE WHEN TG_OP <> 'INSERT' THEN OLD.user_id END,
    CASE WHEN TG_OP <> 'DELETE' THEN NEW.user_id END
  ]) AS id WHERE id IS NOT NULL ORDER BY id LOOP
    PERFORM public.filestor_advance_auth_security(owner_id);
  END LOOP;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER filestor_account_security_epoch AFTER INSERT OR UPDATE OR DELETE ON public.account
FOR EACH ROW EXECUTE FUNCTION public.filestor_account_security_epoch();
--> statement-breakpoint
CREATE FUNCTION public.filestor_factor_security_epoch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE owner_id text; consume_marker text;
BEGIN
  consume_marker := current_setting('filestor.backup_consumption', true);
  -- One-use and transaction-local. Clear even when a wider mutation cannot
  -- qualify; it must never exempt a later regeneration in the transaction.
  PERFORM set_config('filestor.backup_consumption', '', true);
  IF TG_OP = 'UPDATE' THEN
    IF ROW(OLD.id, OLD.user_id, OLD.secret, OLD.backup_codes, OLD.verified)
      IS NOT DISTINCT FROM ROW(NEW.id, NEW.user_id, NEW.secret, NEW.backup_codes, NEW.verified)
    THEN RETURN NULL; END IF;
    IF consume_marker = jsonb_build_array(OLD.id, OLD.user_id)::text
      AND ROW(OLD.id, OLD.user_id, OLD.secret, OLD.verified)
        IS NOT DISTINCT FROM ROW(NEW.id, NEW.user_id, NEW.secret, NEW.verified)
      AND OLD.backup_codes IS DISTINCT FROM NEW.backup_codes
    THEN RETURN NULL; END IF;
  END IF;
  FOR owner_id IN SELECT DISTINCT id FROM unnest(ARRAY[
    CASE WHEN TG_OP <> 'INSERT' THEN OLD.user_id END,
    CASE WHEN TG_OP <> 'DELETE' THEN NEW.user_id END
  ]) AS id WHERE id IS NOT NULL ORDER BY id LOOP
    PERFORM public.filestor_advance_auth_security(owner_id);
  END LOOP;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER filestor_factor_security_epoch AFTER INSERT OR UPDATE OR DELETE ON public.two_factor
FOR EACH ROW EXECUTE FUNCTION public.filestor_factor_security_epoch();
--> statement-breakpoint
-- Only the pinned adapter's exact successful consumption primitive uses this
-- bridge. It does NOT verify a backup code, establish MFA, or authorize PATs.
CREATE FUNCTION public.filestor_consume_backup_codes(factor_id text, previous_codes text, next_codes text) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE owner_id text; changed_id text;
BEGIN
  IF previous_codes IS NULL OR next_codes IS NULL OR previous_codes = next_codes THEN RETURN false; END IF;
  SELECT user_id INTO owner_id FROM public.two_factor WHERE id = factor_id;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public."user" WHERE id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.api_token_security_state WHERE user_id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issuance security state unavailable'; END IF;
  PERFORM set_config('filestor.backup_consumption', jsonb_build_array(factor_id, owner_id)::text, true);
  UPDATE public.two_factor SET backup_codes = next_codes
    WHERE id = factor_id AND user_id = owner_id AND backup_codes = previous_codes
    RETURNING id INTO changed_id;
  PERFORM set_config('filestor.backup_consumption', '', true);
  RETURN changed_id IS NOT NULL;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('filestor.backup_consumption', '', true);
  RAISE;
END;
$$;
