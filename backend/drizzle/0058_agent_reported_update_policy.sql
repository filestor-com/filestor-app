-- SEC-18b: the agent owns its update channel and auto-update setting
-- (docs/design/security-agent-release-envelope.md §7). The server-editable
-- policy columns go; the values the agent reports in its hello are kept for
-- display only. Nothing is deployed, so no value is carried over.
ALTER TABLE "agent" DROP COLUMN "update_channel";
--> statement-breakpoint
ALTER TABLE "agent" DROP COLUMN "auto_update";
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "reported_update_channel" text;
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "reported_auto_update" boolean;
