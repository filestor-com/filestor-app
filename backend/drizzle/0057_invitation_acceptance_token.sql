-- SEC-02 (docs/design/security-invitation-acceptance-secret.md): the
-- recipient acceptance secret of an invitation, separate from the invitation
-- ID that organization managers can read. Journal index 57, after SEC-04's 0056.
-- A new table only: reads and rewrites no existing row. Only the SHA-256 hex
-- of the secret is stored; the secret itself exists only in the emailed link.
-- One row per invitation (a resend replaces it); the row goes with its
-- invitation.
CREATE TABLE "invitation_acceptance_token" (
	"invitation_id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "invitation_acceptance_token_hash_valid" CHECK ("invitation_acceptance_token"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "invitation_acceptance_token" ADD CONSTRAINT "invitation_acceptance_token_invitation_id_invitation_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitation"("id") ON DELETE cascade ON UPDATE no action;
