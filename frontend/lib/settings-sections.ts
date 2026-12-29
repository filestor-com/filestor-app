import { canManageMembers, canManageRoots, canReadAuditLog } from "./permissions";

/**
 * The Settings area's sections (docs/design/ui-refresh.md § 5.7): one
 * permission-filtered list that the Settings navigation renders and the
 * search palette's "Go to a Settings section" actions reuse (§ 5.5). Pure —
 * no React, no data access — so server redirect pages can import it too.
 *
 * Visibility is a UI hint over the signed-in user's active-workspace role and
 * platform flag; every page and API still enforces its own authority.
 */

export type SettingsSectionId = "account" | "organization" | "storage" | "publishing" | "integrations" | "billing" | "audit-log" | "admin";

/** What a section's visibility depends on. `role` is
 *  `effectiveWorkspaceRole(useAppSession())`: the looked-up active-workspace
 *  role, or null until it resolves, which fails closed
 *  (docs/design/role-resolved-least-privilege.md); `isAppAdmin` is
 *  `isAppAdminUser(session.user)`. */
export interface SettingsAccess {
  readonly role: string | null | undefined;
  readonly isAppAdmin: boolean;
}

export interface SettingsSection {
  readonly id: SettingsSectionId;
  readonly label: string;
  readonly href: `/settings/${SettingsSectionId}`;
  /** The pre-Settings page that now redirects here; null when the section
   *  had no page of its own (Publishing was a Notes view). */
  readonly legacyPath: string | null;
  readonly visible: (access: SettingsAccess) => boolean;
}

const everyone = () => true;

/** In navigation order. */
const SECTIONS: SettingsSection[] = [
  { id: "account", label: "Account", href: "/settings/account", legacyPath: "/account", visible: everyone },
  { id: "organization", label: "Organization", href: "/settings/organization", legacyPath: "/organization", visible: everyone },
  // Storage and Billing are manager surfaces; viewers and editors would only
  // reach a "your admin manages this" message (as the account menu decided).
  { id: "storage", label: "Storage", href: "/settings/storage", legacyPath: "/storage", visible: ({ role }) => canManageRoots(role) },
  // Every role had the Notes Publish view this replaces: the publishing
  // profile (handle, template, custom domain) is the user's own, and its
  // endpoints carry no workspace-role permission.
  { id: "publishing", label: "Publishing", href: "/settings/publishing", legacyPath: null, visible: everyone },
  // Connected GitHub accounts (docs/design/board-github.md § G1 contract):
  // workspace admins and owners manage them; the API enforces the same.
  { id: "integrations", label: "Integrations", href: "/settings/integrations", legacyPath: null, visible: ({ role }) => canManageMembers(role) },
  { id: "billing", label: "Billing", href: "/settings/billing", legacyPath: "/billing", visible: ({ role }) => canManageMembers(role) },
  { id: "audit-log", label: "Audit log", href: "/settings/audit-log", legacyPath: "/audit", visible: ({ role }) => canReadAuditLog(role) },
  { id: "admin", label: "Admin", href: "/settings/admin", legacyPath: "/admin", visible: ({ isAppAdmin }) => isAppAdmin },
];
export const SETTINGS_SECTIONS: readonly SettingsSection[] = Object.freeze(SECTIONS.map((section) => Object.freeze(section)));

/** Where `/settings` itself lands (the `next.config.ts` redirect): the one
 *  section every signed-in user has. */
export const SETTINGS_LANDING_PATH = "/settings/account";

/** The API tokens card's anchor on Settings → Account, and the destination of
 *  the "Return to API tokens" links on the token review and approval pages. */
export const API_TOKENS_ANCHOR = "api-tokens";
export const API_TOKENS_SETTINGS_PATH = `/settings/account#${API_TOKENS_ANCHOR}`;

/** The Add storage card on Settings → Storage, where the sidebar's "Add
 *  storage volume" leads (docs/design/ui-refresh.md § 4.2). */
export const ADD_STORAGE_ANCHOR = "add-storage";
export const ADD_STORAGE_SETTINGS_PATH = `/settings/storage#${ADD_STORAGE_ANCHOR}`;

/** The Team card on Settings → Organization, where the sidebar's "Invite
 *  members" leads (§ 4.2): an arrival opens its Invite member dialog when
 *  the workspace can invite, else focuses the card's heading. */
export const INVITE_MEMBERS_ANCHOR = "invite";
export const INVITE_MEMBERS_SETTINGS_PATH = `/settings/organization#${INVITE_MEMBERS_ANCHOR}`;

/** The sections `access` may use, in navigation order. */
export function visibleSettingsSections(access: SettingsAccess): readonly SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => section.visible(access));
}

export function settingsSection(id: SettingsSectionId): SettingsSection {
  const section = SETTINGS_SECTIONS.find((candidate) => candidate.id === id);
  if (!section) throw new Error(`Unknown settings section: ${id}`);
  return section;
}

/** The section whose page `pathname` is (or is under), else null. */
export function settingsSectionForPath(pathname: string | null | undefined): SettingsSection | null {
  if (!pathname) return null;
  return SETTINGS_SECTIONS.find((section) => pathname === section.href || pathname.startsWith(`${section.href}/`)) ?? null;
}

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

/** Appends `searchParams` (a page's resolved `searchParams` prop) to `path`,
 *  keeping every key, repeated values and their order. */
export function withSearchParams(path: string, searchParams: SearchParamsRecord | null | undefined): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams ?? {})) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, item);
  }
  const serialized = query.toString();
  return serialized ? `${path}?${serialized}` : path;
}

/** The destination of a pre-Settings page's server redirect: its section with
 *  the original query string. The fragment never reaches the server; browsers
 *  carry it across the redirect themselves (`/account#api-tokens` lands on
 *  `/settings/account#api-tokens`). */
export function legacySettingsRedirect(id: SettingsSectionId, searchParams: SearchParamsRecord | null | undefined): string {
  return withSearchParams(settingsSection(id).href, searchParams);
}
