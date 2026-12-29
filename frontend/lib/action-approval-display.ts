import { API_TOKEN_ACTION_PROOF_LIMITS, type ApiTokenActionApprovalDto } from "@filestor/shared/api-tokens";

import { consistentActionDisplay } from "./action-approval-consistency";
import { actionApprovalConsequences } from "./action-approval-consequences";

export interface ActionApprovalSummary {
  title: string;
  effect: string;
  consequences: readonly string[];
  fields: readonly { label: string; value: string; copyable?: boolean }[];
}

// These are presentation rules for the server's closed display, not response DTOs.
// A field added by a server upgrade must be interpreted before consent is offered.
type Rule = { label: string; optional?: boolean; nullable?: boolean; omitNull?: boolean; copyable?: boolean } & (
  | { kind: "text" | "number" | "count" | "boolean" }
  | { kind: "literal"; value: string | boolean | number | null }
  | { kind: "object"; fields: Record<string, Rule> }
  | { kind: "array"; item: Rule; max: number }
  | { kind: "choice"; choices: readonly Rule[] }
);
const text = (label: string): Rule => ({ label, kind: "text" });
const count = (label: string): Rule => ({ label, kind: "count" });
const number = (label: string): Rule => ({ label, kind: "number" });
const bool = (label: string): Rule => ({ label, kind: "boolean" });
const literal = (label: string, value: string | boolean | number | null): Rule => ({ label, kind: "literal", value });
const object = (label: string, fields: Record<string, Rule>): Rule => ({ label, kind: "object", fields });
const optional = (rule: Rule): Rule => ({ ...rule, optional: true });
const nullable = (rule: Rule): Rule => ({ ...rule, nullable: true });
const choice = (label: string, ...choices: Rule[]): Rule => ({ label, kind: "choice", choices });
const array = (label: string, item: Rule, max: number): Rule => ({ label, kind: "array", item, max });
const truncation = { truncated: optional(literal("Contains truncated values", true)) };
const target = (label: string) => object(label, { id: text("Stable ID"), name: nullable(text("Name")), found: bool("Target found") });
const reference = (label = "") => object(label, { id: text("Release ID"), version: text("Version"), ...truncation });
const account = { affects: literal("Scope", "account") };
const platform = { affects: literal("Scope", "platform") };
const workspace = { affects: literal("Scope", "workspace") };
const change = (label: string, domain = false) => choice(label,
  object("", { from: nullable(text("Previous")), to: domain ? nullable(text("Requested result")) : text("Requested result"), acceptable: literal("Input accepted by current rules", true), unchanged: bool("Unchanged"), ...(domain ? { clear: bool("Clear domain") } : {}) }),
  object("", { from: nullable(text("Previous")), to: literal("Requested result", null), requested: text("Invalid requested value"), acceptable: literal("Input accepted by current rules", false), unchanged: literal("Unchanged", false), ...(domain ? { clear: literal("Clear domain", false) } : {}) }));
const releaseFields = { version: text("Version"), channel: text("Channel"), os: text("Operating system"), arch: text("Architecture"), mandatory: bool("Mandatory update") };
const catalogOrdering = { ordering: literal("Version ordering", "indeterminate") };
const definitions: Record<string, { title: string; effect: string; rule: Rule }> = {};
function define(id: string, title: string, effect: string, fields: Record<string, Rule> | Rule) {
  definitions[id] = { title, effect, rule: "kind" in fields ? fields as Rule : object("", fields as Record<string, Rule>) };
}

define("roots.create", "Create storage root", "Adds storage access using the submitted configuration. Credentials are intentionally absent from this summary.", {
  name: text("Name"), provider: text("Provider"), bucket: optional(text("Bucket")), endpointHost: optional(nullable(text("Endpoint host"))),
  region: optional(text("Region")), prefix: optional(text("Prefix")), agent: optional(target("Agent")), agentRootPath: optional(text("Agent root path")),
});
define("roots.delete", "Delete storage root", "Removes the root and its listed access grants and share links. Review the stable root ID.", {
  root: target("Root"), provider: nullable(text("Provider")), aclGrants: count("Access grants removed"), shareLinks: count("Share links removed"),
});
define("roots.updateReadMode", "Change storage read access", "Changes whether this root is open to workspace members or requires access grants.", {
  root: target("Root"), readMode: object("Read mode", { from: nullable(text("Previous")), to: text("Requested result") }),
});
define("roots.updateVersioning", "Change storage versioning", "Changes version creation for this root; enabling versioning can increase storage costs.", {
  root: target("Root"), versioning: choice("Versioning", literal("", "enable"), literal("", "suspend")),
});
define("agents.create", "Create agent", "The requesting token receives the one-time enrollment secret after successful execution.", {
  name: text("Name"), tunnelHostname: optional(text("Tunnel hostname")), enrollmentSecretReturned: literal("Enrollment secret returned to caller", true),
});
define("agents.delete", "Delete agent", "Removes the agent and its listed roots, access grants and share links. The root list may be incomplete; review the omitted count.", {
  agent: target("Agent"), roots: object("Affected roots", { count: count("Total"), ids: array("Stable IDs", text(""), 8), omitted: count("Omitted from this list") }),
  aclGrants: count("Access grants removed"), shareLinks: count("Share links removed"),
});
define("agents.setTunnel", "Change agent tunnel", "Enabling or rotating a tunnel returns a one-time key to the requesting token.", {
  agent: target("Agent"), action: text("Tunnel action"), hostname: optional(text("Hostname")), oneTimeKeyReturned: bool("One-time key returned to caller"),
});
define("groups.delete", "Delete access group", "Removes the group, its memberships and access grants.", {
  group: target("Group"), members: count("Group memberships removed"), aclGrants: count("Access grants removed"),
});
for (const [id, title, effect] of [
  ["groups.addMember", "Add group member", "Gives this member the group's read access."],
  ["groups.removeMember", "Remove group member", "Removes the member's read access through this group; other grants may remain."],
]) define(id, title, effect, { group: target("Group"), member: object("Member", { userId: text("Stable user ID"), name: nullable(text("Name")), found: bool("Member found") }) });
for (const [id, title, effect] of [
  ["groups.grantAcl", "Grant group read access", "Allows the group to read the selected root path."],
  ["groups.revokeAcl", "Revoke group read access", "Removes this path grant; other read access may remain."],
]) define(id, title, effect, { group: target("Group"), root: target("Root"), path: text("Path"), ...(id === "groups.grantAcl" ? { permission: text("Permission") } : {}) });
define("publish.handle.update", "Change publishing handle", "Changes your account's publishing handle. Releasing the old handle can affect its live public URLs. Request-time counts may have changed.", {
  ...account, handle: change("Handle"), oldHandleReleased: bool("Old handle released"), atRequestTime: object("Observed when requested", { livePrettyUrls: count("Live pretty URLs affected") }),
});
define("publish.domain.update", "Change publishing domain", "Changes your account's publishing domain and the listed verification/provider associations. Request-time observations are not a guarantee of current routing.", {
  ...account, domain: change("Domain", true), previous: object("Previous association", { verified: bool("Verified"), providerHostname: bool("Provider hostname existed") }),
  consequences: object("Consequences", { verificationReset: bool("Verification reset"), newChallengeIssued: bool("New challenge issued"), verifiedAssociationRemoved: bool("Verified association removed"), providerHostnameDeletionAttempted: bool("Provider hostname deletion attempted") }),
  atRequestTime: choice("Observed when requested",
    object("", { oldHostnameRoutable: literal("Old hostname routable", true), livePages: count("Live pages"), handleCreatedIfMissing: bool("Handle created if missing") }),
    object("", { oldHostnameRoutable: literal("Old hostname routable", false), handleCreatedIfMissing: bool("Handle created if missing") }),
    object("", { oldHostnameRoutable: { ...literal("Old hostname routable", null), omitNull: true }, handleCreatedIfMissing: bool("Handle created if missing") })),
});
define("organization.transferOwnership", "Transfer workspace ownership", "Makes the selected member an owner and changes your role to admin.", {
  ...workspace, newOwner: object("New owner", { memberId: text("Stable membership ID"), userId: nullable(text("Stable user ID")), name: nullable(text("Name")), currentRole: nullable(text("Current role")), found: bool("Member found") }), yourRoleAfter: literal("Your role after transfer", "admin"),
});
define("organization.bound.delete", "Delete workspace", "Irreversibly deletes this workspace and ends the requesting token. Verified ended billing is required. A later authentication failure alone does not prove deletion succeeded.", {
  ...workspace, members: count("Memberships removed"), invitationRecords: count("Invitation records removed"), irreversible: literal("Irreversible", true), endsThisToken: literal("Ends this token", true), requiresVerifiedEndedBilling: literal("Verified ended billing required", true),
});
define("organization.invitations.create", "Invite workspace member", "Creates an invitation for this address and role. Email delivery can fail after creation; the returned invitation ID is not an acceptance secret.", {
  ...workspace, invitee: object("Invitee", { email: text("Email address"), role: text("Role") }), expiresInDays: literal("Expires after days", 7), returnsInvitationId: literal("Invitation ID returned to caller", true),
});
const artifactFields = { sha256: { ...text("SHA-256"), copyable: true }, ed25519Signature: { ...text("Ed25519 signature"), copyable: true }, redirects: literal("Redirect policy varies across agent versions", "fleet-mixed"), ...truncation };
define("agentReleases.publish", "Publish agent release", "Changes the platform release catalog. Review the complete artifact destination, hash and signature. Agents verify signatures and their own update policy; publication does not prove installation.", {
  ...platform, release: object("Release", { ...releaseFields, acceptable: bool("Input accepted by current rules"), ...truncation }),
  artifact: choice("Artifact", object("", { ...artifactFields, urlHost: text("URL host"), urlPort: nullable(text("URL port")), urlPathAndQuery: text("URL path and query"), urlHostIsIpLiteral: bool("Host is an IP address") }), object("", { ...artifactFields, urlRaw: text("Invalid raw URL") })),
  notes: nullable(object("Release notes", { bytes: count("Original byte count"), preview: text("Preview"), ...truncation })),
  catalog: choice("Catalog", ...[
    catalogOrdering,
    { newestInTuple: bool("New release is newest in channel/platform tuple"), previousNewest: nullable(reference("Previous newest release")), notNewerThanExisting: bool("Not newer than an existing release") },
  ].map(order => object("", { ...order, sameVersionExists: bool("Same version already exists"), hashReuse: object("Artifact hash reuse", { count: count("Total other releases"), examples: array("Examples", reference(), 2) }) }))),
});
const deleteBase = { id: text("Stable release ID"), acceptable: bool("ID accepted by current rules"), ...truncation };
const deleteUrls: Record<string, Rule>[] = [
  { urlHost: text("URL host"), urlPort: nullable(text("URL port")) },
  { urlHost: literal("URL host", null), urlUnparseable: literal("Stored URL cannot be parsed", true) },
];
const missingRelease = object("Release", { ...deleteBase, found: literal("Target found", false) });
const foundRelease = choice("Release", ...deleteUrls.map(url => object("", { ...deleteBase, found: literal("Target found", true), ...releaseFields, sha256: { ...text("SHA-256"), copyable: true }, ...url })));
const deleteCatalog = choice("Catalog", object("", catalogOrdering), object("", { wasNewestInTuple: bool("Removed release was newest"), newestAfterRemoval: nullable(reference("Newest release after removal")) }));
define("agentReleases.delete", "Remove agent release", "Removes this catalog entry. Installed agents are not downgraded. Review which release remains newest for this channel/platform tuple.",
  choice("", object("", { ...platform, target: missingRelease, catalog: literal("Catalog", null), notDowngraded: literal("Installed agents are not downgraded", true) }),
    object("", { ...platform, target: foundRelease, catalog: deleteCatalog, notDowngraded: literal("Installed agents are not downgraded", true) })));
define("audit.updateRetention", "Change platform audit retention", "Changes retention for platform and workspace audit history. Shortening it can make older history eligible for pruning; request-time counts may have changed. A hashed predecessor identifies a legacy value whose numeric size cannot be displayed exactly.", {
  ...platform, retentionDays: object("Retention days", { from: choice("Previous effective value", count(""), text("")), to: nullable(count("Requested effective value")), requested: nullable(number("Requested value")), acceptable: bool("Input accepted by current rules"), unchanged: bool("Unchanged") }),
  consequences: object("Consequences", { historyBecomesPrunable: bool("Older history becomes eligible for pruning") }),
  atRequestTime: optional(object("Observed when requested", { olderThanNewWindow: object("Older than new retention window", { auditLog: count("Workspace audit rows"), auditLogCapped: bool("Workspace count is capped"), securityAudit: count("Security audit rows"), securityAuditCapped: bool("Security count is capped") }) })),
});

/** Preserve literal content and keyed truncation marks; expose invisible direction
 * overrides and control characters rather than letting them impersonate labels. */
export function approvalLiteral(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,
    char => `\\u{${char.codePointAt(0)!.toString(16)}}`);
}
function interpret(rule: Rule, value: unknown, parent: string, fields: { label: string; value: string; copyable?: boolean }[]): boolean {
  const label = [parent, rule.label].filter(Boolean).join(" · ");
  if (value === null && (rule.nullable || rule.kind === "literal" && rule.value === null)) { if (!rule.omitNull) fields.push({ label, value: "None / unknown" }); return true; }
  if (rule.kind === "choice") {
    for (const candidate of rule.choices) {
      const next: typeof fields = [];
      if (interpret(candidate, value, label, next)) { fields.push(...next); return true; }
    }
    return false;
  }
  if (rule.kind === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    if (Object.keys(record).some(key => !Object.hasOwn(rule.fields, key))) return false;
    for (const [key, child] of Object.entries(rule.fields)) {
      if (!Object.hasOwn(record, key)) { if (child.optional) continue; return false; }
      if (!interpret(child, record[key], label, fields)) return false;
    }
    return true;
  }
  if (rule.kind === "array") {
    if (!Array.isArray(value) || value.length > rule.max) return false;
    if (!value.length) fields.push({ label, value: "None" });
    return value.every((item, index) => interpret(rule.item, item, `${label} ${index + 1}`, fields));
  }
  if (rule.kind === "text" ? typeof value !== "string"
    : rule.kind === "boolean" ? typeof value !== "boolean"
    : rule.kind === "literal" ? value !== rule.value
    : typeof value !== "number" || !Number.isFinite(value) || (rule.kind === "count" && (!Number.isSafeInteger(value) || value < 0))) return false;
  fields.push({ label, ...(rule.copyable ? { copyable: true } : {}), value: typeof value === "boolean" ? value ? "Yes" : "No" : approvalLiteral(String(value)) });
  return true;
}
export function actionApprovalSummary(request: Pick<ApiTokenActionApprovalDto, "operationId" | "display">): ActionApprovalSummary | null {
  if (!Object.hasOwn(definitions, request.operationId)) return null;
  try {
    if (new TextEncoder().encode(JSON.stringify(request.display)).length > API_TOKEN_ACTION_PROOF_LIMITS.displayBytes) return null;
    const definition = definitions[request.operationId], fields: { label: string; value: string; copyable?: boolean }[] = [];
    if (!interpret(definition.rule, request.display, "", fields) || !consistentActionDisplay(request.operationId, request.display)) return null;
    if (request.operationId === "agentReleases.publish") {
      const { hashReuse } = request.display.catalog as { hashReuse: { count: number; examples: unknown[] } };
      if (hashReuse.examples.length !== Math.min(hashReuse.count, 2)) return null;
    }
    if (request.operationId === "agents.delete") {
      const roots = request.display.roots as { count: number; ids: string[]; omitted: number };
      if (roots.ids.length !== Math.min(roots.count, 8) || roots.omitted !== Math.max(0, roots.count - 8)) return null;
    }
    if (request.operationId === "audit.updateRetention" && request.display.atRequestTime) {
      const { olderThanNewWindow: counts } = request.display.atRequestTime as { olderThanNewWindow: { auditLog: number; auditLogCapped: boolean; securityAudit: number; securityAuditCapped: boolean } };
      if (counts.auditLog > 10000 || counts.securityAudit > 10000 || (counts.auditLogCapped && counts.auditLog !== 10000)
        || (counts.securityAuditCapped && counts.securityAudit !== 10000)) return null;
    }
    return { title: definition.title, effect: definition.effect, consequences: actionApprovalConsequences(request.operationId, request.display, approvalLiteral), fields };
  } catch { return null; }
}
