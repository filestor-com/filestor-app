import { ApiError, ApiTokenOriginMismatchError } from "./api-error";
import { API_TOKEN_LIMITS, API_TOKEN_SCOPE_CATALOG, API_TOKEN_SCOPES, API_TOKEN_ISSUABLE_ACCOUNT_SCOPES, API_TOKEN_ISSUABLE_WORKSPACE_SCOPES, type ApiTokenScope } from "@filestor/shared/api-tokens";
import type { OrganizationRole } from "@filestor/shared/contracts";

export const API_TOKEN_DEFAULT_SCOPES: readonly ApiTokenScope[] = Object.freeze(["files:read", "roots:read"]);
export type TokenBoundary = "workspace" | "account" | "platform" | "auth-admin";
export const API_TOKEN_SCOPE_PRESENTATIONS = {
  "files:read": {
    "label": "Read files",
    "effect": "Read file lists, info, content, previews and versions, search/status and notes graph under current access rules.",
    "boundary": "workspace"
  },
  "files:write": {
    "label": "Change and delete files",
    "effect": "Write, move, delete, restore and undelete files, including bulk mutations; no other permission family is implied.",
    "boundary": "workspace"
  },
  "roots:read": {
    "label": "View storage roots",
    "effect": "Read bound-workspace root metadata available under current access rules; no storage credentials.",
    "boundary": "workspace"
  },
  "roots:manage": {
    "label": "Manage storage roots",
    "effect": "Manage roots and manager-only version/CORS probes under current policy.",
    "boundary": "workspace"
  },
  "groups:read": {
    "label": "View access groups",
    "effect": "Read bound-workspace groups; retains manager checks.",
    "boundary": "workspace"
  },
  "groups:manage": {
    "label": "Manage access groups",
    "effect": "Change bound-workspace groups and access assignments under current policy.",
    "boundary": "workspace"
  },
  "agents:read": {
    "label": "View storage agents",
    "effect": "Read safe bound-workspace agent metadata.",
    "boundary": "workspace"
  },
  "agents:manage": {
    "label": "Manage storage agents",
    "effect": "Staged: may create separate enrollment/tunnel credentials and requires its reviewed human-proof adapter.",
    "boundary": "workspace"
  },
  "search:reindex": {
    "label": "Rebuild the search index",
    "effect": "Request bound-workspace reindexing under manager policy.",
    "boundary": "workspace"
  },
  "audit:read": {
    "label": "Read workspace audit events",
    "effect": "Read bound-workspace audit events under manager policy.",
    "boundary": "workspace"
  },
  "workspace:read": {
    "label": "Read workspace status",
    "effect": "Read workspace status exposed by implemented routes under current policy.",
    "boundary": "workspace"
  },
  "shares:read": {
    "label": "View download shares",
    "effect": "Read share metadata in the bound workspace under current ownership/access rules.",
    "boundary": "workspace"
  },
  "shares:create": {
    "label": "Create download shares",
    "effect": "Create separate public download capabilities with their own lifetimes.",
    "boundary": "workspace"
  },
  "links:revoke": {
    "label": "Revoke download shares and published-page links",
    "effect": "Revoke both kinds of public capability in the bound workspace, subject to current creator/manager checks.",
    "boundary": "workspace"
  },
  "publishing:pages:read": {
    "label": "View published pages",
    "effect": "List the pages you published from the bound workspace. The list also returns your global publishing profile, so it additionally needs “Read your global publishing profile”.",
    "boundary": "workspace"
  },
  "publishing:pages:create": {
    "label": "Publish pages",
    "effect": "Publish notes from the bound workspace as separate public pages with their own lifetimes, under file-write rules. Pages appear under your global handle and domain, and a first publish can create your handle, so it additionally needs “Change your global publishing profile”.",
    "boundary": "workspace"
  },
  "account:publishing:read": {
    "label": "Read your global publishing profile",
    "effect": "Read your publishing identity, template, domain and routing metadata across workspaces. Works on its own for your publishing profile; listing your pages also needs “View published pages”.",
    "boundary": "account"
  },
  "account:publishing:manage": {
    "label": "Change your global publishing profile",
    "effect": "Change your publishing identity, template, domain and verification/routing settings; affects pages across workspaces. Currently saves your template and re-checks or refreshes a custom domain you have already verified on its own, and publishes together with “Publish pages”; a template save or a publish can create your handle if you have none. Changing your handle or custom domain needs fresh human approval, which tokens cannot complete yet.",
    "boundary": "account"
  },
  "billing:read": {
    "label": "Read workspace billing",
    "effect": "Read bound-workspace subscription/transaction metadata with existing owner/admin checks.",
    "boundary": "workspace"
  },
  "billing:manage": {
    "label": "Manage workspace billing",
    "effect": "Manage the bound workspace's billing as a current owner or admin: start checkout, open its billing portal, cancel or reactivate subscriptions, change plan, and cancel scheduled downgrades. These actions can change recurring charges and trigger existing refund behavior. Payment or checkout continuation may still be required.",
    "boundary": "workspace"
  },
  "workspace:plan:manage": {
    "label": "Change workspace plan",
    "effect": "Switch the bound workspace between the Individual and Team plan, as its current owner only. Refused while a Stripe subscription is active (use billing instead). Changes no members.",
    "boundary": "workspace"
  },
  "organization:read": {
    "label": "Read workspace organization details",
    "effect": "Read organization details from the implemented bound-workspace adapter.",
    "boundary": "workspace"
  },
  "organization:manage": {
    "label": "Change workspace organization settings",
    "effect": "Rename the bound workspace or change its slug, as a current owner or admin. As its owner, transfer ownership to another member, which needs your approval in the browser each time.",
    "boundary": "workspace"
  },
  "organization:delete": {
    "label": "Delete the workspace organization",
    "effect": "Permanently delete the bound workspace, as a current owner or admin, once it has no storage, agents, groups or share links. Needs your approval in the browser each time, ends this token, and is refused until billing is verified ended.",
    "boundary": "workspace"
  },
  "members:read": {
    "label": "Read workspace membership details",
    "effect": "Read membership details exposed by the implemented bound-workspace adapter.",
    "boundary": "workspace"
  },
  "members:manage": {
    "label": "Change workspace membership",
    "effect": "Staged: change roles/remove members while preserving tenant, seat and last-owner protections and required fresh proof.",
    "boundary": "workspace"
  },
  "invitations:read": {
    "label": "View workspace invitations",
    "effect": "See who is invited to the bound workspace, at which role and status. Invitation links (accept capabilities) are returned only to admins and owners.",
    "boundary": "workspace"
  },
  "invitations:manage": {
    "label": "Manage workspace invitations",
    "effect": "Invite people to the bound workspace (each invitation needs your approval in the browser) or cancel pending invitations, as a current admin or owner, within the plan and seat limit. The token receives each new invitation's link.",
    "boundary": "workspace"
  },
  "context:team:read": {
    label: "Read team context",
    effect: "Read shared instructions and receive them before work. Team instructions take precedence over personal preferences.",
    boundary: "workspace",
  },
  "context:read": {
    label: "Read your agent context",
    effect: "Read your private instructions and automatically receive matching guidance before work on Notes, Files, Issues and Boards in this workspace.",
    boundary: "workspace",
  },
  "issues:read": {
    label: "Read workspace issues",
    effect: "View readable ticket databases, tickets and activity. Reading Board links also requires Read Boards.",
    boundary: "workspace",
  },
  "issues:write": {
    label: "Work on workspace issues",
    effect: "Create, edit, archive and restore tickets, comment and propose or accept sub-issues as a current editor or manager.",
    boundary: "workspace",
  },
  "issues:manage": {
    label: "Manage issue databases",
    effect: "Create, archive and restore databases and configure states as an admin or owner. Access changes and deletion stay in the browser.",
    boundary: "workspace",
  },
  "boards:read": {
    "label": "Read Boards",
    "effect": "Read the boards, issues, comments, activity, linked pull requests and images this member can read; the live board role is checked on every request.",
    "boundary": "workspace"
  },
  "boards:write": {
    "label": "Work on Board issues",
    "effect": "Create, edit, move and archive issues, comment and add images as an editor. Linking workspace tickets also requires Read workspace issues.",
    "boundary": "workspace"
  },
  "boards:manage": {
    "label": "Manage Boards",
    "effect": "Create, archive and restore boards, edit states and default views, inspect GitHub links and hide pull requests as an admin or owner. Access changes stay in the browser.",
    "boundary": "workspace"
  },
  "account:profile:read": {
    "label": "Read your account profile",
    "effect": "Read your own account profile across workspaces: name, email and verification, username, image, whether two-factor authentication is on, and timestamps. No passwords, sessions, MFA secrets or administrator roles.",
    "boundary": "account"
  },
  "account:profile:manage": {
    "label": "Change your account profile",
    "effect": "Change your own profile; security-sensitive changes retain separate fresh-human-proof requirements.",
    "boundary": "account"
  },
  "account:accounts:read": {
    "label": "View your linked accounts",
    "effect": "List your own sign-in methods across workspaces: provider, provider account ID, granted OAuth scopes and timestamps. No OAuth tokens, passwords or MFA material.",
    "boundary": "account"
  },
  "account:sessions:read": {
    "label": "View your signed-in sessions",
    "effect": "Read your own active browser sessions across workspaces: session identifier, browser user agent, and sign-in, last-refresh and expiry times. No session tokens, IP addresses or impersonation sessions.",
    "boundary": "account"
  },
  "account:sessions:revoke": {
    "label": "Sign out your sessions",
    "effect": "Sign out your own browser sessions across workspaces, one by identifier or all (optionally keeping one you name); never revokes API tokens.",
    "boundary": "account"
  },
  "account:tokens:read": {
    "label": "View your API-token metadata",
    "effect": "List your own API tokens across issuing workspaces: name, identifier, workspace, permissions, and creation, expiry, revocation and last-use times. No token secrets or hashes.",
    "boundary": "account"
  },
  "account:tokens:rename": {
    "label": "Rename your API tokens",
    "effect": "Rename any of your own API tokens across issuing workspaces; changes the label only, never permissions, expiry or workspace.",
    "boundary": "account"
  },
  "account:tokens:revoke": {
    "label": "Revoke your API tokens",
    "effect": "Permanently revoke any of your own API tokens across issuing workspaces; no create, reveal, renewal or un-revoke.",
    "boundary": "account"
  },
  "account:organizations:read": {
    "label": "View your workspace directory",
    "effect": "List every workspace you belong to: name, slug, logo, metadata and creation time. No roles, members, billing or file access in those workspaces.",
    "boundary": "account"
  },
  "account:organizations:create": {
    "label": "Create a workspace for your account",
    "effect": "Create a workspace you own, if your account may create one, and check whether a workspace slug is taken across Filestor. The token never joins the new workspace.",
    "boundary": "account"
  },
  "account:invitations:read": {
    "label": "View invitations to your account",
    "effect": "Read invitations addressed to your account across workspaces.",
    "boundary": "account"
  },
  "account:memberships:manage": {
    "label": "Manage your own memberships",
    "effect": "Leave a workspace you belong to, unless you are its only owner. Leaving this token's own workspace ends this token.",
    "boundary": "account"
  },
  "platform:releases:read": {
    "label": "Read platform releases",
    "effect": "Read platform release information with live Filestor app-admin authority.",
    "boundary": "platform"
  },
  "platform:releases:manage": {
    "label": "Manage platform releases",
    "effect": "Change platform releases with live Filestor app-admin authority.",
    "boundary": "platform"
  },
  "platform:audit:read": {
    "label": "Read platform audit settings",
    "effect": "Read platform-wide audit settings/metadata under live Filestor app-admin policy.",
    "boundary": "platform"
  },
  "platform:audit:manage": {
    "label": "Manage platform audit settings",
    "effect": "Change platform-wide audit settings under live Filestor app-admin policy.",
    "boundary": "platform"
  },
  "auth-admin:users:read": {
    "label": "Read authentication user metadata",
    "effect": "Read platform-wide user metadata under the distinct Better Auth admin permission model.",
    "boundary": "auth-admin"
  },
  "auth-admin:users:manage": {
    "label": "Manage authentication users",
    "effect": "Manage users under Better Auth admin authority; destructive/ban/security actions retain required human proof.",
    "boundary": "auth-admin"
  },
  "auth-admin:roles:manage": {
    "label": "Change authentication administrator roles",
    "effect": "Change global authentication roles under Better Auth admin authority and required fresh proof.",
    "boundary": "auth-admin"
  },
  "auth-admin:sessions:read": {
    "label": "Read administrative session metadata",
    "effect": "Read sanitized session metadata under Better Auth administration; no raw session tokens.",
    "boundary": "auth-admin"
  },
  "auth-admin:sessions:revoke": {
    "label": "Revoke sessions as an authentication administrator",
    "effect": "Revoke sessions under Better Auth administration and required target/authority safeguards.",
    "boundary": "auth-admin"
  }
} satisfies Record<ApiTokenScope, { label: string; effect: string; boundary: TokenBoundary }>;
const knownScopes = new Set<string>(API_TOKEN_SCOPES);
// The server's issuance ranks (D/4): owner outranks admin for owner-only grants (F/2a plan change).
const ranks: Record<OrganizationRole, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };
export interface TokenScopeOption {
  scope: string; label: string; effect: string; boundary: TokenBoundary;
  availability: "implemented" | "staged"; selectable: boolean; reason: string | null;
}
type CatalogRow = { scope: string; boundary: TokenBoundary; availability: "implemented" | "staged" };
/** Account grants reviewed for this interface: the account boundary needs this
 *  explicit predicate as well as server availability. Workspace roles never
 *  grant or withhold them; platform/auth-admin have no reviewed predicate. */
const reviewedAccountScopes = new Set<string>(API_TOKEN_ISSUABLE_ACCOUNT_SCOPES);
const reviewedAccountScope = (row: CatalogRow) => row.boundary === "account" && row.availability === "implemented" && reviewedAccountScopes.has(row.scope)
  && knownScopes.has(row.scope) && API_TOKEN_SCOPE_PRESENTATIONS[row.scope as ApiTokenScope].boundary === "account";
/** Server route policies that need a page grant AND an account grant (H/1).
 *  Shown as a warning only: the interface never adds the partner by itself. */
const SCOPE_PARTNERS: Partial<Record<ApiTokenScope, ApiTokenScope>> = {
  "publishing:pages:read": "account:publishing:read",
  "publishing:pages:create": "account:publishing:manage",
};
export function unmetScopePartners(scopes: readonly string[]): Array<{ scope: ApiTokenScope; partner: ApiTokenScope }> {
  return (Object.entries(SCOPE_PARTNERS) as Array<[ApiTokenScope, ApiTokenScope]>)
    .filter(([scope, partner]) => scopes.includes(scope) && !scopes.includes(partner)).map(([scope, partner]) => ({ scope, partner }));
}
/** Wider boundaries whose unchecked section opt-in may be offered. */
export function availableWiderBoundaries(catalog: readonly CatalogRow[] = API_TOKEN_SCOPE_CATALOG): TokenBoundary[] {
  return catalog.some(reviewedAccountScope) ? ["account"] : [];
}
/** Catalog availability is server-version metadata; live admission remains authoritative.
 *  `enabledBoundaries` are the wider sections the person explicitly opted into. */
export function deriveTokenScopeOptions(role: OrganizationRole | null, catalog: readonly CatalogRow[] = API_TOKEN_SCOPE_CATALOG, enabledBoundaries: readonly TokenBoundary[] = []): TokenScopeOption[] {
  return catalog.map(row => {
    const presentation = knownScopes.has(row.scope) ? API_TOKEN_SCOPE_PRESENTATIONS[row.scope as ApiTokenScope] : undefined;
    const required = API_TOKEN_ISSUABLE_WORKSPACE_SCOPES[row.scope as keyof typeof API_TOKEN_ISSUABLE_WORKSPACE_SCOPES];
    const rank = role === null ? undefined : ranks[role];
    if (row.boundary === "account" && presentation && reviewedAccountScope(row)) {
      // Still tied to the issuing membership, so a workspace and role must be loaded.
      const optedIn = enabledBoundaries.includes("account"), selectable = optedIn && rank !== undefined;
      return { ...row, label: presentation.label, effect: presentation.effect, selectable,
        reason: selectable ? null : !optedIn ? "Enable account-wide permissions above to select this" : "Choose a workspace and load your role" };
    }
    const selectable = !!presentation && presentation.boundary === row.boundary && row.boundary === "workspace"
      && row.availability === "implemented" && required !== undefined && rank !== undefined && rank >= required;
    return { ...row, label: presentation?.label ?? "Unrecognized permission", effect: presentation?.effect ?? "This permission needs a reviewed description before it can be selected.", selectable,
      reason: selectable ? null : row.availability === "staged" ? "Not available on this server version"
        : !presentation || row.boundary !== "workspace" || required === undefined ? "Not available in this interface"
        : rank === undefined ? "Choose a workspace and load your role" : "Your workspace role does not allow this permission" };
  });
}
/** The areas the selected-workspace permissions are grouped into
 *  (docs/design/api-token-creation-simplified.md § 6, T2). */
export type TokenScopeArea = "files" | "issues" | "boards" | "sharing" | "workspace";
export const TOKEN_SCOPE_AREAS: readonly { id: TokenScopeArea; label: string }[] = Object.freeze([
  { id: "files", label: "Files" },
  { id: "issues", label: "Issues" },
  { id: "boards", label: "Boards" },
  { id: "sharing", label: "Sharing and publishing" },
  { id: "workspace", label: "Workspace" },
]);
/** The area of a selected-workspace permission; anything not named below
 *  (members, groups, billing, audit, organization) is Workspace. */
export function tokenScopeArea(scope: string): TokenScopeArea {
  if (/^(files|roots|agents):/.test(scope) || scope === "search:reindex") return "files";
  if (scope.startsWith("issues:")) return "issues";
  if (scope.startsWith("boards:")) return "boards";
  if (/^(shares|links|publishing):/.test(scope)) return "sharing";
  return "workspace";
}

/** Editable workspace templates. Context always requires its own opt-in. */
export type TokenPresetId = "board-agent" | "board-manager" | "files-read" | "files-write"
  | "issues-agent" | "issues-boards" | "workspace-read" | "workspace-agent";
export interface TokenPreset { id: TokenPresetId; label: string; description: string; scopes: readonly ApiTokenScope[] }

function template(id: TokenPresetId, label: string, description: string, ...grants: ApiTokenScope[]): TokenPreset {
  return { id, label, description, scopes: Object.freeze(["roots:read" as const, ...grants]) };
}

export const API_TOKEN_PRESETS: readonly TokenPreset[] = Object.freeze([
  template("files-read", "Files read-only", "Read notes and download files.", "files:read"),
  template("files-write", "Files read and write", "Read, create, edit and delete notes and files.", "files:read", "files:write"),
  template("issues-agent", "Issues agent", "Read, create, update and archive workspace issues and add comments.", "issues:read", "issues:write"),
  template("board-agent", "Board agent", "Read boards and work on their issues, including moving and archiving them.", "boards:read", "boards:write"),
  template("issues-boards", "Issues and boards", "Work on workspace issues and board issues and link them together.",
    "issues:read", "issues:write", "boards:read", "boards:write"),
  template("workspace-read", "Workspace read-only", "Read notes, files, issues and boards without changing them.",
    "files:read", "issues:read", "boards:read"),
  template("workspace-agent", "Workspace agent", "Read, edit and delete notes and files. Work on issues and boards, including linking and archiving issues.",
    "files:read", "files:write", "issues:read", "issues:write", "boards:read", "boards:write"),
  template("board-manager", "Board manager", "Work on board issues and create, configure and archive boards.",
    "boards:read", "boards:write", "boards:manage"),
]);
export interface TokenPresetOption extends TokenPreset { selectable: boolean; reason: string | null; selected: boolean }
/** Each preset against the current options: selectable only when every one
 *  of its permissions is (so it respects the role and the server version),
 *  with the first blocking permission's reason; `selected` when the
 *  selection matches except for the independent context permission. */
export function derivePresetOptions(options: readonly TokenScopeOption[], selected: readonly string[]): TokenPresetOption[] {
  const chosen = new Set(selected);
  chosen.delete("context:read");
  chosen.delete("context:team:read");
  return API_TOKEN_PRESETS.map(preset => {
    // A permission missing from the options blocks the preset too.
    const rows = preset.scopes.map(scope => options.find(row => row.scope === scope));
    const blockingIndex = rows.findIndex(row => !row?.selectable);
    const selectable = blockingIndex === -1;
    return { ...preset, selectable, reason: selectable ? null : rows[blockingIndex]?.reason ?? "Not available on this server version",
      selected: chosen.size === preset.scopes.length && preset.scopes.every(scope => chosen.has(scope)) };
  });
}
export function normalizeApiTokenName(name: string): string | null {
  if (/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(name)) return null;
  const normalized = name.trim(), count = Array.from(normalized).length;
  return count >= 1 && count <= API_TOKEN_LIMITS.maximumNameCharacters ? normalized : null;
}
export interface ApiTokenDraft { organizationId: string; name: string; scopes: readonly string[]; expiresAt?: string; }
export interface ApiTokenSelection { organizationId: string; name: string; scopes: readonly ApiTokenScope[]; expiresAt?: string; }
export function validateApiTokenDraft(draft: ApiTokenDraft, nowMs: number): { valid: boolean; errors: Record<string, string>; selection: ApiTokenSelection | null } {
  const errors: Record<string, string> = {}, name = normalizeApiTokenName(draft.name);
  if (!draft.organizationId) errors.organizationId = "Choose a workspace.";
  if (name === null) errors.name = `Use 1–${API_TOKEN_LIMITS.maximumNameCharacters} characters without control characters.`;
  const scopes = [...draft.scopes];
  if (scopes.some(scope => !knownScopes.has(scope)) || new Set(scopes).size !== scopes.length) errors.scopes = "Choose distinct supported permissions.";
  let expiresAt: string | undefined;
  if (draft.expiresAt !== undefined) {
    const value = draft.expiresAt, parsed = Date.parse(value);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(parsed)
      || !Number.isFinite(nowMs) || parsed - nowMs < API_TOKEN_LIMITS.minimumIntentLifetimeMs || parsed - nowMs > API_TOKEN_LIMITS.maximumLifetimeMs) {
      errors.expiresAt = `Choose an expiry at least ${API_TOKEN_LIMITS.minimumIntentLifetimeMs / 60000} minutes and at most ${API_TOKEN_LIMITS.maximumLifetimeMs / 86400000} days from now.`;
    } else expiresAt = new Date(parsed).toISOString();
  }
  if (!Number.isFinite(nowMs)) errors.expiresAt = "The current time could not be determined.";
  const valid = Object.keys(errors).length === 0;
  return { valid, errors, selection: valid ? Object.freeze({ organizationId: draft.organizationId, name: name!, scopes: Object.freeze(scopes.sort()) as readonly ApiTokenScope[], ...(expiresAt ? { expiresAt } : {}) }) : null };
}
export function tokenTimestamp(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long" }).format(new Date(value));
}

/** Immutable review equality excludes phase/proof expiry, which progress may advance. */
export function sameTokenReview(a: import("@filestor/shared/api-tokens").ApiTokenReviewDto, b: import("@filestor/shared/api-tokens").ApiTokenReviewDto): boolean {
  return a.intentId === b.intentId && a.organizationId === b.organizationId && a.name === b.name && a.expiresAt === b.expiresAt
    && a.scopes.length === b.scopes.length && [...a.scopes].sort().every((scope, index) => scope === [...b.scopes].sort()[index]);
}
export const API_TOKEN_REVIEW_PATH = "/account/api-tokens/review";
export function tokenActionError(error: unknown): string {
  const value = error instanceof ApiError ? error : null;
  if (["INVALID_EMAIL_OR_PASSWORD", "INVALID_PASSWORD"].includes(value?.code ?? "")) return "That password wasn't accepted. Check verification status before trying again.";
  if (value?.code === "INVALID_BACKUP_CODE") return "That backup code wasn't accepted. Check verification status before trying again.";
  if (["INVALID_TWO_FACTOR_CODE", "INVALID_TOTP"].includes(value?.code ?? "")) return "That authenticator code wasn't accepted. Check verification status before trying again.";
  if (value?.status === 402 || value?.code === "SUBSCRIPTION_REQUIRED") return "Your subscription needs attention. Verification can't continue.";
  if (value?.status === 429) return "Too many attempts. Wait before trying again.";
  if (value?.code === "API_TOKEN_LIMIT_REACHED") return "The token limit for this issuing membership was reached. Review existing tokens before starting again.";
  if (value?.code === "API_TOKEN_INVALID_INPUT") return "The selection or request changed. Review it before starting again.";
  if (error instanceof ApiTokenOriginMismatchError) return `This page is open at another address. Open it at ${error.appOrigin} and start again.`;
  if (value?.status === 401 || value?.status === 403) return "Verification expired or changed. Start again with your current session.";
  if (value?.status === 404 && value.code !== "API_TOKEN_NOT_FOUND") return "API tokens are turned off on this server.";
  if (value?.status === 404) return "That token wasn't found. Refresh the list.";
  return "The operation couldn't be confirmed. Refresh status before continuing.";
}
