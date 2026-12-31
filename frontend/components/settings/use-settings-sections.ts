"use client";

import { useMemo } from "react";
import { useAppSession } from "@/lib/auth-client";
import { effectiveWorkspaceRole } from "@/lib/permissions";
import { visibleSettingsSections, type SettingsSection } from "@/lib/settings-sections";

export interface SettingsSectionsModel {
  /** The Settings sections the signed-in user may use, in navigation order. */
  readonly sections: readonly SettingsSection[];
  /** True until Better Auth has answered whether anyone is signed in. */
  readonly isPending: boolean;
  readonly signedIn: boolean;
}

/** Settings sections for the current identity. Derived from `useAppSession`
 *  on every render, so a role change (the active-role cache
 *  refreshes without a reload) adds or removes sections in place. Manager
 *  sections wait for the looked-up workspace role: an unresolved base
 *  `admin` gets none (docs/design/role-resolved-least-privilege.md). */
export function useSettingsSections(): SettingsSectionsModel {
  const appSession = useAppSession();
  const { data: session, isPending } = appSession;
  const user = session?.user;
  const role = effectiveWorkspaceRole(appSession);
  const sections = useMemo(() => visibleSettingsSections({ role }), [role]);
  return { sections, isPending, signedIn: !!user?.id };
}
