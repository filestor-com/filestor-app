-- MED-489 PR 1: immutable organization billing-association history
-- (docs/design/workspace-deletion-billing-evidence.md §3). Serialize against
-- every billing writer so none lands between the legacy snapshot and the
-- capture trigger. ACCESS EXCLUSIVE up front: the ADD COLUMN below needs it
-- anyway, and taking it first avoids a lock upgrade.
LOCK TABLE public.organization IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
CREATE TABLE "organization_billing_association" (
  "id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "organization_id" text NOT NULL,
  "kind" text NOT NULL,
  "provider_id" text NOT NULL,
  "customer_id" text,
  "status" text,
  "current_period_end" timestamp with time zone,
  "writer" text NOT NULL,
  "via" text NOT NULL,
  "observed_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "organization_billing_association_kind_valid" CHECK ("kind" IN ('customer', 'subscription')),
  CONSTRAINT "organization_billing_association_customer_shape" CHECK ("kind" <> 'customer' OR ("customer_id" IS NULL AND "status" IS NULL AND "current_period_end" IS NULL)),
  CONSTRAINT "organization_billing_association_via_valid" CHECK ("via" IN ('row', 'observation', 'snapshot')),
  CONSTRAINT "organization_billing_association_writer_valid" CHECK ("writer" IN ('legacy.snapshot', 'checkout.customer', 'checkout.refresh', 'signup.attach', 'webhook.subscription', 'webhook.invoice', 'billing.cancel', 'billing.change-plan', 'billing.reactivate', 'billing.mirror', 'unlabeled')),
  CONSTRAINT "organization_billing_association_once" UNIQUE NULLS NOT DISTINCT ("organization_id", "kind", "provider_id", "status")
);
--> statement-breakpoint
CREATE INDEX "organization_billing_association_provider_idx" ON "organization_billing_association" ("kind", "provider_id");
--> statement-breakpoint
CREATE FUNCTION public.filestor_billing_association_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'organization_billing_association is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER filestor_billing_association_immutable BEFORE UPDATE OR DELETE ON public.organization_billing_association
FOR EACH ROW EXECUTE FUNCTION public.filestor_billing_association_immutable();
--> statement-breakpoint
CREATE TRIGGER filestor_billing_association_no_truncate BEFORE TRUNCATE ON public.organization_billing_association
FOR EACH STATEMENT EXECUTE FUNCTION public.filestor_billing_association_immutable();
--> statement-breakpoint
-- Every existing organization is legacy: its pre-capture history is unknown.
-- PR 1 keeps the default false; PR 2 flips only the default.
ALTER TABLE "organization" ADD COLUMN "billing_history_complete" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE FUNCTION public.filestor_billing_history_no_upgrade() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.billing_history_complete = false AND NEW.billing_history_complete = true THEN
    RAISE EXCEPTION 'billing history completeness cannot be inferred' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER filestor_billing_history_no_upgrade BEFORE UPDATE ON public.organization
FOR EACH ROW EXECUTE FUNCTION public.filestor_billing_history_no_upgrade();
--> statement-breakpoint
-- Captures every write of the current association, whichever code path made
-- it. The previous association was captured when it was written.
CREATE FUNCTION public.filestor_capture_billing_association() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE label text;
BEGIN
  label := COALESCE(NULLIF(current_setting('filestor.billing_writer', true), ''), 'unlabeled');
  IF NEW.stripe_customer_id IS NOT NULL THEN
    INSERT INTO public.organization_billing_association (organization_id, kind, provider_id, writer, via)
    VALUES (NEW.id, 'customer', NEW.stripe_customer_id, label, 'row')
    ON CONFLICT ON CONSTRAINT organization_billing_association_once DO NOTHING;
  END IF;
  IF NEW.stripe_subscription_id IS NOT NULL THEN
    INSERT INTO public.organization_billing_association (organization_id, kind, provider_id, customer_id, status, current_period_end, writer, via)
    VALUES (NEW.id, 'subscription', NEW.stripe_subscription_id, NEW.stripe_customer_id, NEW.subscription_status, NEW.current_period_end, label, 'row')
    ON CONFLICT ON CONSTRAINT organization_billing_association_once DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER filestor_capture_billing_association AFTER INSERT OR UPDATE OF stripe_customer_id, stripe_subscription_id, subscription_status ON public.organization
FOR EACH ROW EXECUTE FUNCTION public.filestor_capture_billing_association();
--> statement-breakpoint
-- Preserve the evidence that exists today. A snapshot never makes an
-- organization complete.
INSERT INTO public.organization_billing_association (organization_id, kind, provider_id, writer, via)
SELECT id, 'customer', stripe_customer_id, 'legacy.snapshot', 'snapshot' FROM public.organization WHERE stripe_customer_id IS NOT NULL;
--> statement-breakpoint
INSERT INTO public.organization_billing_association (organization_id, kind, provider_id, customer_id, status, current_period_end, writer, via)
SELECT id, 'subscription', stripe_subscription_id, stripe_customer_id, subscription_status, current_period_end, 'legacy.snapshot', 'snapshot' FROM public.organization WHERE stripe_subscription_id IS NOT NULL;
