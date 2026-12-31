"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { canOpenAppAdmin } from "@/lib/app-admin";
import { signOutUser, useAppSession } from "@/lib/auth-client";
import type { SettingsSection } from "@/lib/settings-sections";
import { useSettingsSections } from "@/components/settings/use-settings-sections";

export interface AccountMenuModel {
  /** The signed-in user's name for the trigger and the menu's header, or
   *  null when nobody is signed in (the menu renders nothing). */
  readonly displayName: string | null;
  /** Shown under the name when it is not the name itself. */
  readonly email: string | null;
  /** The Settings sections this person may use, in navigation order: the
   *  same permission-filtered list as the Settings navigation
   *  (docs/design/account-menu-navigation.md). */
  readonly showAppAdmin: boolean;
  readonly sections: readonly SettingsSection[];
  /** True from Log out until the page leaves; Log out is refused meanwhile. */
  readonly signingOut: boolean;
  /** Set when Log out failed before Better Auth answered; cleared by the
   *  next attempt. */
  readonly logOutError: string | null;
  /** Ends the session (Better Auth sign-out, then a full-page load). */
  logOut(): Promise<void>;
}

/**
 * The account menu's ViewModel (docs/design/ui-refresh.md § 4.2, Account
 * menu, amended by docs/design/account-menu-navigation.md): who is signed
 * in, the Settings sections they may use, and the Log out command.
 * Sign-out is a Better Auth client mutation, so it lives here rather than in
 * the view (AGENTS.md, Frontend: views → ViewModels → model). A second Log
 * out while the first is in flight is ignored.
 */
export function useAccountMenu(): AccountMenuModel {
  const appSession = useAppSession();
  const { data: session } = appSession;
  const { sections } = useSettingsSections();
  const user = session?.user as { name?: string | null; username?: string | null; email?: string | null } | undefined;
  const [signingOut, setSigningOut] = useState(false);
  const [logOutError, setLogOutError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const logOut = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSigningOut(true);
    setLogOutError(null);
    try {
      // On success this leaves the page; nothing below runs for long.
      await signOutUser();
    } catch {
      inFlight.current = false;
      if (!mounted.current) return;
      setSigningOut(false);
      setLogOutError("Couldn't log out. Check your connection and try again.");
    }
  }, []);

  if (!user) return { displayName: null, email: null, sections: [], showAppAdmin: false, signingOut, logOutError, logOut };
  const displayName = user.name || user.username || user.email || "Account";
  const email = user.email && user.email !== displayName ? user.email : null;
  return { displayName, email, sections, showAppAdmin: canOpenAppAdmin(appSession), signingOut, logOutError, logOut };
}
