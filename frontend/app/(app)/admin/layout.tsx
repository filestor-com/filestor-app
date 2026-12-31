"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, LifeBuoy, Package, ScrollText, ShieldCheck, Users } from "lucide-react";
import { AccountMenu } from "@/components/account-menu";
import { useWindowTitle } from "@/components/shell/use-window-title";
import { cx, focusRing } from "@/components/ui/styles";
import { ADMIN_RELEASES_PATH, ADMIN_SUPPORT_PATH, ADMIN_USERS_PATH, APP_ADMIN_PATH, AUDIT_RETENTION_PATH } from "@/lib/app-admin";
import { HOME_PATH } from "@/lib/landing";
import { useAppAdmin } from "./use-app-admin";

const sections = [
  { label: "Support Tickets", href: ADMIN_SUPPORT_PATH, icon: LifeBuoy },
  { label: "Users", href: ADMIN_USERS_PATH, icon: Users },
  { label: "Agent releases", href: ADMIN_RELEASES_PATH, icon: Package },
  { label: "Audit retention", href: AUDIT_RETENTION_PATH, icon: ScrollText },
];

export default function AppAdminLayout({ children }: { children: ReactNode }) {
  const key = useAppAdmin();
  const location = usePathname();
  const path = location === APP_ADMIN_PATH ? ADMIN_SUPPORT_PATH : location;
  const main = useRef<HTMLElement>(null);
  useWindowTitle("Filestor - App Admin");
  useEffect(() => {
    if (key) main.current?.focus();
  }, [location, key]);

  if (!key) return <p role="status" className="p-6 text-sm text-text-secondary">Checking admin access…</p>;

  return (
    <div key={key} className="h-dvh overflow-auto bg-bg-primary text-text-primary">
      <header className="border-b border-border-subtle">
        <div className="mx-auto flex max-w-screen-xl items-center gap-3 px-4 py-2 md:px-7">
          <ShieldCheck size={20} className="text-accent" aria-hidden />
          <span className="mr-auto text-base font-medium">App Admin</span>
          <Link href={HOME_PATH} className={cx("inline-flex min-h-11 items-center gap-1 text-sm text-text-secondary hover:text-text-primary", focusRing)}>
            <ArrowLeft size={14} aria-hidden /> Workspace
          </Link>
          <AccountMenu />
        </div>
      </header>
      <div className="mx-auto grid max-w-screen-xl md:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="App Admin" className="flex flex-wrap content-start gap-1 p-3 md:flex-col md:pt-10">
          {sections.map(({ label, href, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={path === href ? "page" : undefined}
              className={cx(
                "flex items-center gap-2 rounded-[var(--radius-button)] px-3 py-2 text-control max-md:min-h-11 md:w-full",
                path === href ? "bg-bg-selected font-medium text-text-on-selected" : "text-text-secondary hover:bg-bg-hover",
                focusRing,
              )}
            >
              <Icon size={15} aria-hidden /> {label}
            </Link>
          ))}
        </nav>
        <main ref={main} tabIndex={-1} aria-label={sections.find((item) => path === item.href)?.label} className={cx("min-w-0 outline-none", path !== ADMIN_SUPPORT_PATH && "p-4 md:p-7")}>
          {children}
        </main>
      </div>
    </div>
  );
}
