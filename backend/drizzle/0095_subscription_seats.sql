-- Dirty organizations, not a count of billable invitations. Events coalesce
-- under a new generation without stealing an in-flight worker's lease.
CREATE TABLE subscription_seat_work (
  organization_id text PRIMARY KEY REFERENCES organization(id) ON DELETE CASCADE,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  available_at timestamptz NOT NULL DEFAULT now(),
  claim uuid
);
--> statement-breakpoint
CREATE INDEX subscription_seat_due ON subscription_seat_work (available_at, organization_id);
--> statement-breakpoint
CREATE FUNCTION enqueue_subscription_seats(org_id text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO subscription_seat_work (organization_id)
    SELECT id FROM organization WHERE id = org_id AND stripe_subscription_id IS NOT NULL
  ON CONFLICT (organization_id) DO UPDATE SET generation = gen_random_uuid();
$$;
--> statement-breakpoint
CREATE FUNCTION mark_membership_seats() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM enqueue_subscription_seats(OLD.organization_id); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM enqueue_subscription_seats(NEW.organization_id); END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER membership_seats AFTER INSERT OR DELETE OR UPDATE OF organization_id ON member
  FOR EACH ROW EXECUTE FUNCTION mark_membership_seats();
--> statement-breakpoint
CREATE FUNCTION mark_subscription_seats() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM enqueue_subscription_seats(NEW.id);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER subscription_seats AFTER UPDATE OF stripe_subscription_id ON organization
  FOR EACH ROW WHEN (OLD.stripe_subscription_id IS DISTINCT FROM NEW.stripe_subscription_id)
  EXECUTE FUNCTION mark_subscription_seats();
