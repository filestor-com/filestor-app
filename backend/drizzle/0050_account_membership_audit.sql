-- F/2a: account-audience membership-leave events (docs/design/api-token-organization-mutations.md §8).
-- The replacement payload CHECK keeps the whole 0049 expression byte-identical
-- and appends only the success-only, payload-free account.membership.leave
-- branch. No row is read, copied or rewritten, no other table or constraint
-- changes, and no issuance or route is wired here.
ALTER TABLE "security_audit_event" DROP CONSTRAINT "security_audit_payload_valid";
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD CONSTRAINT "security_audit_payload_valid" CHECK ((audience = 'account' AND permission IS NULL AND action IN ('api_token.create', 'api_token.rename', 'api_token.revoke', 'api_token.revoke_all') AND (
    (outcome <> 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action = 'api_token.create' AND target_token_id IS NOT NULL AND scope_names IS NOT NULL AND expires_at IS NOT NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action IN ('api_token.rename', 'api_token.revoke') AND target_token_id IS NOT NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)
    OR (outcome = 'success' AND action = 'api_token.revoke_all' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NOT NULL AND affected_count >= 0)
  )) OR (audience = 'platform' AND action = 'platform.operation' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL AND permission IS NOT NULL AND (
    (platform_authority = 'app_admin' AND permission IN ('platform:releases:manage', 'platform:audit:manage'))
    OR (platform_authority = 'better_auth_admin' AND permission IN ('auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:revoke'))
  )) OR (audience = 'account' AND permission IS NULL AND action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem', 'api_token.action_proof.approve', 'api_token.action_proof.deny') AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL AND target_token_id IS NOT NULL AND (
    (action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem') AND auth_method = 'api_token' AND api_token_id = target_token_id)
    OR (action IN ('api_token.action_proof.approve', 'api_token.action_proof.deny') AND auth_method = 'session')
  )) OR (audience = 'account' AND permission IS NULL AND action IN ('publish.handle.bootstrap', 'publish.template.update') AND outcome = 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL) OR (audience = 'account' AND permission IS NULL AND action IN ('publish.domain.refresh', 'publish.domain.verify') AND outcome = 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL) OR (audience = 'account' AND permission IS NULL AND action IN ('publish.domain.update', 'publish.handle.update') AND outcome = 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL) OR (audience = 'account' AND permission IS NULL AND action IN ('account.organization.create') AND outcome = 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL) OR (audience = 'account' AND permission IS NULL AND action IN ('account.membership.leave') AND outcome = 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL));
