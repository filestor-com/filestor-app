/**
 * The Files page's meta line (docs/design/ui-refresh.md § 5.2, Header):
 * "Cloudflare R2 · Editor · 9 items". Pure — no React, no data.
 */
import type { RootProvider } from "@filestor/shared/contracts";
import { canEditFiles, isWorkspaceRole } from "./permissions";

const PROVIDER_NAMES: Readonly<Record<RootProvider, string>> = {
  r2: "Cloudflare R2",
  s3: "Amazon S3",
  agent: "Filestor agent",
};

/** A volume's storage provider, as people call it. */
export function providerName(provider: RootProvider): string {
  return PROVIDER_NAMES[provider] ?? provider;
}

const ROLE_NAMES: Readonly<Record<string, string>> = {
  owner: "Owner",
  admin: "Admin",
  editor: "Editor",
};

/**
 * What the user may do here, from the effective workspace role
 * (`effectiveWorkspaceRole`): the role's name for anyone who can edit, and
 * "View only" for anyone who cannot. `null` while the role is unresolved,
 * so nothing is claimed before it is known.
 */
export function folderAccessLabel(role: string | null): string | null {
  if (!isWorkspaceRole(role)) return null;
  if (!canEditFiles(role)) return "View only";
  return ROLE_NAMES[role] ?? "Editor";
}

/** "1 item", "9 items"; while more pages exist, "200+ items". */
export function itemCountLabel(count: number, more: boolean): string {
  return `${count}${more ? "+" : ""} item${count === 1 && !more ? "" : "s"}`;
}
