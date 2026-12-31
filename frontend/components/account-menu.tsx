"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  CreditCard,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Globe,
  Palette,
  Plug,
  ScrollText,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { APP_ADMIN_PATH } from "@/lib/app-admin";
import { HOME_PATH } from "@/lib/landing";
import type { SettingsSectionId } from "@/lib/settings-sections";
import { THEMES, useTheme } from "@/lib/theme";
import { Menu, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuSub } from "@/components/ui/menu";
import { cx, focusRing, touchTarget } from "@/components/ui/styles";
import { Avatar } from "@/components/ui/avatar";
import { useAccountMenu } from "./use-account-menu";

const SECTION_ICONS: Record<SettingsSectionId, ReactNode> = {
  account: <UserRound size={14} />,
  "api-tokens": <KeyRound size={14} />,
  organization: <Building2 size={14} />,
  storage: <HardDrive size={14} />,
  publishing: <Globe size={14} />,
  integrations: <Plug size={14} />,
  billing: <CreditCard size={14} />,
  "audit-log": <ScrollText size={14} />,
};

/** The theme choices. Mounted only while the Theme submenu is open. */
function ThemeChoices() {
  const { theme, setTheme } = useTheme();
  return (
    <MenuRadioGroup label="Theme" value={theme} onValueChange={setTheme}>
      {THEMES.map((option) => (
        <MenuRadioItem key={option.id} value={option.id}>
          {option.label}
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
}

/**
 * The signed-in user's menu (docs/design/account-menu-navigation.md): an
 * avatar button at the top right of the workspace shell's top bar and of the
 * marketing header. It opens Workspace (Home), App Admin for operators, the Settings sections the
 * user may use (the Settings navigation's own permission-filtered list),
 * Theme (docs/design/ui-refresh.md § 3.4), Support and Log out.
 */
export function AccountMenu({ size = 28 }: { size?: number }) {
  const router = useRouter();
  const { displayName, email, sections, showAppAdmin, signingOut, logOutError, logOut } = useAccountMenu();
  if (!displayName) return null;

  return (
    // Relative, so a failed Log out's message shows under the avatar
    // without moving the bar's other controls.
    <div className="relative inline-flex">
      <Menu
        align="end"
        trigger={
          <button
            type="button"
            aria-label={`Account menu for ${displayName}`}
            className={cx("inline-flex items-center justify-center rounded-full", focusRing, touchTarget)}
          >
            <Avatar name={displayName} variant="accent" size={size} />
          </button>
        }
        header={
          <div className="flex items-center gap-2.5 px-3 py-2">
            <Avatar name={displayName} variant="accent" size={32} />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-text-primary">{displayName}</div>
              {email && <div className="truncate text-xs text-text-muted">{email}</div>}
            </div>
          </div>
        }
      >
        <MenuItem icon={<LayoutDashboard size={14} />} onSelect={() => router.push(HOME_PATH)}>
          Workspace
        </MenuItem>
        {showAppAdmin && (
          <MenuItem icon={<ShieldCheck size={14} />} onSelect={() => router.push(APP_ADMIN_PATH)}>
            App Admin
          </MenuItem>
        )}
        <MenuSeparator />
        {sections.map((section) => (
          <MenuItem key={section.id} icon={SECTION_ICONS[section.id]} onSelect={() => router.push(section.href)}>
            {section.label}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuSub label="Theme" icon={<Palette size={14} />}>
          <ThemeChoices />
        </MenuSub>
        <MenuItem icon={<LifeBuoy size={14} />} onSelect={() => router.push("/support")}>
          Support
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<LogOut size={14} />} danger disabled={signingOut} onSelect={() => { void logOut(); }}>
          {signingOut ? "Logging out…" : "Log out"}
        </MenuItem>
      </Menu>
      {logOutError && (
        <p
          role="alert"
          className="absolute right-0 top-full z-10 mt-1 w-max max-w-64 rounded-[var(--radius-button)] border border-border bg-bg-primary px-2 py-1 text-xs text-danger shadow-md"
        >
          {logOutError}
        </p>
      )}
    </div>
  );
}
