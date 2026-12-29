-- K/1b: platform-scope action descriptors (docs/design/api-token-platform-authority.md §8, decisions 11 and 18).
-- One transactional, append-only migration. The three platform operations join
-- both persisted operation_id vocabularies (each CHECK is its 0044 expression
-- byte-identical plus appended branches), the security audit gains the six
-- nullable platform-operation columns and their own CHECK, and a demotion
-- trigger invalidates open platform requests. No row is read, copied or
-- rewritten; security_audit_payload_valid is untouched. Journal index 47,
-- after the custom-hostname reconciliation's 0046 (which touches neither table).
ALTER TABLE "api_token_action_request" DROP CONSTRAINT "api_token_action_request_operation_valid";
--> statement-breakpoint
ALTER TABLE "security_audit_event" DROP CONSTRAINT "security_audit_action_proof_valid";
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD COLUMN "action_proof" boolean;
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD COLUMN "subject_id" text;
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD COLUMN "subject_version" text;
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD COLUMN "artifact_sha256" text;
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD COLUMN "retention_from" text;
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD COLUMN "retention_to" integer;
--> statement-breakpoint
ALTER TABLE "api_token_action_request" ADD CONSTRAINT "api_token_action_request_operation_valid" CHECK (("api_token_action_request"."operation_id", "api_token_action_request"."route_identity", "api_token_action_request"."impact_fingerprint" IS NOT NULL) IN (('roots.create', 'POST /api/roots', false), ('roots.delete', 'DELETE /api/roots/:id', true), ('roots.updateReadMode', 'PATCH /api/roots/:id', false), ('roots.updateVersioning', 'PATCH /api/roots/:id/versioning', false), ('agents.create', 'POST /api/agents', false), ('agents.delete', 'DELETE /api/agents/:id', true), ('agents.updatePolicy', 'PATCH /api/agents/:id', false), ('agents.setTunnel', 'PUT /api/agents/:id/tunnel', false), ('groups.delete', 'DELETE /api/groups/:id', true), ('groups.addMember', 'POST /api/groups/:id/members', false), ('groups.removeMember', 'DELETE /api/groups/:id/members/:userId', false), ('groups.grantAcl', 'PUT /api/groups/:id/acl', false), ('groups.revokeAcl', 'DELETE /api/groups/:id/acl', false)) OR (("api_token_action_request"."operation_id", "api_token_action_request"."route_identity", "api_token_action_request"."impact_fingerprint" IS NOT NULL) IN (('publish.handle.update', 'PUT /api/publish/profile', true), ('publish.domain.update', 'PUT /api/publish/domain', true))) OR (("api_token_action_request"."operation_id", "api_token_action_request"."route_identity", "api_token_action_request"."impact_fingerprint" IS NOT NULL) IN (('agentReleases.publish', 'POST /api/agent-releases', true), ('agentReleases.delete', 'DELETE /api/agent-releases/:id', true), ('audit.updateRetention', 'PATCH /api/admin/audit-settings', true))));
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD CONSTRAINT "security_audit_platform_operation_valid" CHECK ((action_proof IS NULL AND subject_id IS NULL AND subject_version IS NULL AND artifact_sha256 IS NULL AND retention_from IS NULL AND retention_to IS NULL AND (action <> 'platform.operation' OR operation_id IS NULL)) OR (audience = 'platform' AND action = 'platform.operation' AND platform_authority IS NOT NULL AND platform_authority = 'app_admin' AND auth_method = 'api_token' AND action_proof IS TRUE AND outcome = 'success' AND operation_id IS NOT NULL AND permission IS NOT NULL AND ((operation_id IN ('agentReleases.publish', 'agentReleases.delete') AND permission = 'platform:releases:manage' AND subject_id IS NOT NULL AND char_length(subject_id) BETWEEN 1 AND 66 AND subject_id !~ U&'[\0001-\001F\007F-\009F]' AND subject_version IS NOT NULL AND char_length(subject_version) BETWEEN 1 AND 66 AND subject_version !~ U&'[\0001-\001F\007F-\009F]' AND artifact_sha256 IS NOT NULL AND artifact_sha256 ~ '^([0-9a-f]{64}|h:[0-9a-f]{64})$' AND retention_from IS NULL AND retention_to IS NULL) OR (operation_id = 'audit.updateRetention' AND permission = 'platform:audit:manage' AND retention_to IS NOT NULL AND retention_to BETWEEN 7 AND 3650 AND retention_from IS NOT NULL AND (CASE WHEN retention_from ~ '^[1-9][0-9]{0,14}$' THEN retention_from::bigint >= 7 ELSE retention_from ~ '^h:[0-9a-f]{64}$' END) AND subject_id IS NULL AND subject_version IS NULL AND artifact_sha256 IS NULL))));
--> statement-breakpoint
ALTER TABLE "security_audit_event" ADD CONSTRAINT "security_audit_action_proof_valid" CHECK ((action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem', 'api_token.action_proof.approve', 'api_token.action_proof.deny') AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$' AND operation_id IN ('roots.create', 'roots.delete', 'roots.updateReadMode', 'roots.updateVersioning', 'agents.create', 'agents.delete', 'agents.updatePolicy', 'agents.setTunnel', 'groups.delete', 'groups.addMember', 'groups.removeMember', 'groups.grantAcl', 'groups.revokeAcl')) OR (action NOT IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem', 'api_token.action_proof.approve', 'api_token.action_proof.deny') AND operation_id IS NULL AND action_request_id IS NULL) OR (action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem', 'api_token.action_proof.approve', 'api_token.action_proof.deny') AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$' AND operation_id IN ('publish.handle.update', 'publish.domain.update')) OR (action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem', 'api_token.action_proof.approve', 'api_token.action_proof.deny') AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$' AND operation_id IN ('agentReleases.publish', 'agentReleases.delete', 'audit.updateRetention')) OR (audience = 'platform' AND action = 'platform.operation' AND action_request_id IS NULL AND operation_id IN ('agentReleases.publish', 'agentReleases.delete', 'audit.updateRetention')));
--> statement-breakpoint
-- Demotion trigger (§6.4, decision 11). Writing app_role away from app_admin
-- invalidates every open platform request of that user in the writer's own
-- transaction, for every writer (operator DML; Better Auth cannot write
-- app_role). It mirrors the A.7 ban trigger: lock order user -> request only,
-- no session row is touched, and the version guard never aborts the write.
CREATE FUNCTION public.filestor_user_app_role_action_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.app_role = 'app_admin' AND NEW.app_role IS DISTINCT FROM 'app_admin' THEN
    UPDATE public.api_token_action_request
      SET state = 'invalid',
          version = CASE WHEN version < 2147483647 THEN version + 1 ELSE version END,
          finished_at = greatest(created_at, approving_at, approved_at, clock_timestamp())
      WHERE user_id = NEW.id AND state IN ('pending', 'approving', 'approved')
        AND operation_id IN ('agentReleases.publish', 'agentReleases.delete', 'audit.updateRetention');
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER filestor_user_app_role_action_proof AFTER UPDATE OF app_role ON public."user"
FOR EACH ROW EXECUTE FUNCTION public.filestor_user_app_role_action_proof();
