CREATE TABLE "agent_context_storage" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"root_id" text NOT NULL,
	"database_id" uuid DEFAULT gen_random_uuid() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "agent_context_record" (
	"member_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"record_id" uuid NOT NULL,
	"record_key" text NOT NULL
);

--> statement-breakpoint
ALTER TABLE "agent_context_storage" ADD CONSTRAINT "agent_context_storage_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "agent_context_storage" ADD CONSTRAINT "agent_context_root_fkey" FOREIGN KEY ("organization_id","root_id") REFERENCES "public"."root"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "agent_context_record" ADD CONSTRAINT "agent_context_record_organization_id_agent_context_storage_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."agent_context_storage"("organization_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "agent_context_record" ADD CONSTRAINT "agent_context_record_membership" FOREIGN KEY ("member_id","user_id","organization_id") REFERENCES "public"."member"("id","user_id","organization_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "agent_context_record_org_idx" ON "agent_context_record" USING btree ("organization_id");
