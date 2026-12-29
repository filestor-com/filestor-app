"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SETTINGS_LANDING_PATH, settingsSectionForPath } from "@/lib/settings-sections";
import { useShellRoleGeneration } from "@/components/shell/shell-role";
import { cx, focusRing } from "@/components/ui/styles";
import { useSettingsSections } from "./use-settings-sections";

/**
 * The Settings area's frame (docs/design/ui-refresh.md § 5.7): a `nav
 * "Settings"` of the sections the user may use beside the section page,
 * inside the workspace shell's `<main>`. The shell resolves the session
 * first, moves focus to each section's title after an in-app change, and
 * makes no billing-gated request; neither does this frame, so a lapsed
 * workspace still reaches Settings → Billing (Appendix A, Session).
 */
export function SettingsFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { sections } = useSettingsSections();
  const current = settingsSectionForPath(pathname);
  // A role change while a section is open (Appendix A, Identity): its page
  // remounts under the new role, so no ViewModel keeps the previous role's
  // data in local state; and a section the new role may not use is left for
  // Account before it renders again. Opening a hidden section directly still
  // shows that page's own refusal (§ 5.7).
  const roleGeneration = useShellRoleGeneration();
  const entered = useRef({ pathname, roleGeneration });
  if (entered.current.pathname !== pathname) entered.current = { pathname, roleGeneration };
  const leftBehind = roleGeneration !== entered.current.roleGeneration
    && current !== null
    && !sections.some((section) => section.id === current.id);
  useLayoutEffect(() => {
    if (leftBehind) router.replace(SETTINGS_LANDING_PATH);
  }, [leftBehind, router]);

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-10 md:flex-row md:gap-10">
        <nav aria-label="Settings" className="md:w-48 md:shrink-0">
          <p className="mb-2 hidden px-3 text-meta font-medium uppercase tracking-wide text-text-muted md:block">Settings</p>
          <ul className="flex flex-wrap gap-1 md:sticky md:top-0 md:flex-col">
            {sections.map((section) => {
              const active = current?.id === section.id;
              return (
                <li key={section.id}>
                  <Link
                    href={section.href}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "flex items-center rounded-[var(--radius-button)] px-3 py-1.5 text-control transition-colors",
                      "max-md:min-h-11",
                      active
                        ? "bg-bg-selected font-medium text-text-on-selected"
                        : "text-text-secondary hover:bg-bg-hover hover:text-text-primary",
                      focusRing,
                    )}
                  >
                    {section.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div key={roleGeneration} className="min-w-0 flex-1">{leftBehind ? null : children}</div>
      </div>
    </div>
  );
}
