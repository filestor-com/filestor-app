-- J/5: the password-reset recovery actor (docs/design/api-token-password-reset-recovery.md §6).
-- The replacement auth CHECK keeps both 0036 branches byte-identical and appends
-- only the `password_reset` branch: no token ID, and only the successful
-- account-audience api_token.revoke_all. The payload CHECK is unchanged. No row
-- is read, copied or rewritten, and no other table or constraint changes.
ALTER TABLE "security_audit_event" DROP CONSTRAINT "security_audit_auth_valid";
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD CONSTRAINT "security_audit_auth_valid" CHECK ((auth_method = 'session' AND api_token_id IS NULL) OR (auth_method = 'api_token' AND api_token_id IS NOT NULL AND char_length(api_token_id) = 22 AND api_token_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$') OR (auth_method = 'password_reset' AND api_token_id IS NULL AND audience = 'account' AND action = 'api_token.revoke_all' AND outcome = 'success'));
