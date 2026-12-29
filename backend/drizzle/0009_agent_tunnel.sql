-- Tunnel handoff for agent downloads. `tunnel_hostname` points at the
-- customer's Cloudflare Tunnel (or any reverse-proxied HTTPS endpoint)
-- routing to the agent's local HTTP server. `tunnel_key` is a plaintext
-- HMAC signing key shared with that agent for verifying download URLs.
-- Both NULL when the tunnel feature is disabled for an agent.
ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "tunnel_hostname" text;
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN IF NOT EXISTS "tunnel_key" text;
