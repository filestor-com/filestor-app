-- Stop every pre-coordination backend before applying this migration.
LOCK TABLE public.organization IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
CREATE TABLE organization_billing_handoff (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  customer_id text NOT NULL,
  checkout_session_id text UNIQUE,
  subscription_id text,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'open', 'failed', 'expired', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (state <> 'completed' OR (checkout_session_id IS NOT NULL AND subscription_id IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX organization_billing_handoff_org_idx ON organization_billing_handoff(organization_id);
--> statement-breakpoint
ALTER TABLE organization_billing_association DROP CONSTRAINT organization_billing_association_via_valid;
--> statement-breakpoint
ALTER TABLE organization_billing_association ADD CONSTRAINT organization_billing_association_via_valid CHECK (via IN ('row', 'observation', 'snapshot', 'handoff', 'provision'));
--> statement-breakpoint
ALTER TABLE organization_billing_association DROP CONSTRAINT organization_billing_association_writer_valid;
--> statement-breakpoint
ALTER TABLE organization_billing_association ADD CONSTRAINT organization_billing_association_writer_valid CHECK (writer IN ('legacy.snapshot', 'checkout.customer', 'checkout.refresh', 'signup.attach', 'webhook.subscription', 'webhook.invoice', 'billing.cancel', 'billing.change-plan', 'billing.reactivate', 'billing.mirror', 'unlabeled', 'signup.provision', 'webhook.checkout'));
--> statement-breakpoint
-- Never upgrade existing rows; the existing no-upgrade trigger remains binding.
ALTER TABLE organization ALTER COLUMN billing_history_complete SET DEFAULT true;
