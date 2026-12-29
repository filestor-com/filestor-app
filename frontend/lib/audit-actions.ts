/** Per-action display labels for audit events, shared by Settings → Audit
 *  log and Home's Recent activity. Falls back to the raw action code if
 *  unmapped so a newly-added action shows up immediately (just without
 *  prettier formatting). Pure — no React, no data access. */
export const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  "file.create": "Created file/folder",
  "file.upload": "Uploaded file",
  "file.delete": "Deleted file",
  "file.rename": "Renamed",
  "file.move": "Moved",
  "file.copy": "Copied",
  "root.create": "Added storage root",
  "root.delete": "Removed storage root",
  "root.read_mode_change": "Changed root read mode",
  "member.invite.create": "Invited member",
  "member.invite.cancel": "Canceled invitation",
  "member.remove": "Removed member",
  "member.role_change": "Changed member role",
  "member.ownership_transfer": "Transferred ownership",
  "organization.update": "Updated organization settings",
  "group.create": "Created group",
  "group.delete": "Deleted group",
  "group.member_add": "Added group member",
  "group.member_remove": "Removed group member",
  "acl.grant": "Granted ACL",
  "acl.revoke": "Revoked ACL",
  "billing.cancel": "Canceled subscription",
  "billing.reactivate": "Reactivated subscription",
  "billing.plan_change": "Changed plan",
  "agent.create": "Created agent",
  "agent.delete": "Deleted agent",
  "agent.tunnel_enable": "Enabled agent tunnel",
  "agent.tunnel_disable": "Disabled agent tunnel",
};

export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}
