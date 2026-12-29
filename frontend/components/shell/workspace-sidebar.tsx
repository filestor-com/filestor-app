"use client";

import type { KeyboardEvent, ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, House, UserPlus } from "lucide-react";
import { isEditableTarget } from "@/lib/keyboard";
import { HOME_PATH } from "@/lib/landing";
import { SidebarBoard } from "./sidebar-board";
import { SidebarIssues } from "./sidebar-issues";
import { SidebarFiles } from "./sidebar-files";
import { SidebarNotes } from "./sidebar-notes";
import { SidebarPublished } from "./sidebar-published";
import { useWorkspaceSidebar } from "./use-workspace-sidebar";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { INVITE_MEMBERS_SETTINGS_PATH } from "@/lib/settings-sections";
import { cx, focusRing } from "@/components/ui/styles";

export interface WorkspaceSidebarProps {
  /** The active workspace's name; "Workspace" until it is known. */
  workspaceName: string | null;
  /** Opens the search palette; `control` is what invoked it. */
  onSearch: (control: HTMLElement | null) => void;
  /** Runs when a sidebar link is followed (the drawer closes). */
  onNavigate?: () => void;
  /** The header's button: Collapse sidebar, or the drawer's Close. */
  headerAction: ReactNode;
}

const itemClasses = cx(
  "flex w-full min-w-0 items-center gap-2 rounded-[var(--radius-button)] px-2 py-1.5 text-left text-control transition-colors",
  "max-md:min-h-11",
  focusRing,
);

/**
 * The workspace sidebar (docs/design/ui-refresh.md § 4.2), `nav
 * "Workspace"`: the workspace switcher, Home, Docs, the NOTES, FILES,
 * ISSUES, BOARD and PUBLISHED sections, and in the footer Invite members (managers).
 * Every in-app destination is a client-side link here; the account menu is
 * in the shell's top bar and holds the Settings sections
 * (docs/design/account-menu-navigation.md); the sidebar has no Settings link
 * (docs/design/sidebar-navigation-refresh.md).
 */
export function WorkspaceSidebar({ workspaceName, onSearch, onNavigate, headerAction }: WorkspaceSidebarProps) {
  const pathname = usePathname();
  const onHome = pathname === HOME_PATH;
  const { identityKey, canInviteMembers } = useWorkspaceSidebar();

  // `/` anywhere in the sidebar opens search (§ 4.4), except while typing.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    onSearch(event.target instanceof HTMLElement ? event.target : null);
  };

  return (
    <nav aria-label="Workspace" className="flex h-full min-h-0 flex-col" onKeyDown={onKeyDown}>
      <div className="flex min-w-0 items-center gap-2 px-2 pb-2 pt-3">
        <WorkspaceSwitcher fallbackName={workspaceName} />
        {headerAction}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <ul className="flex flex-col gap-0.5">
          <li>
            <Link
              href={HOME_PATH}
              aria-current={onHome ? "page" : undefined}
              onClick={onNavigate}
              className={cx(
                itemClasses,
                onHome
                  ? "bg-bg-selected font-medium text-text-on-selected"
                  : "text-text-secondary hover:bg-bg-hover hover:text-text-primary",
              )}
            >
              <House size={16} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">Home</span>
            </Link>
          </li>
          <li>
            <Link
              href="/docs"
              onClick={onNavigate}
              className={cx(itemClasses, "text-text-secondary hover:bg-bg-hover hover:text-text-primary")}
            >
              <BookOpen size={16} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">Docs</span>
            </Link>
          </li>
        </ul>
        {/* Keyed by identity, so a new user or workspace starts with its
            own vaults and no folder expanded (Appendix A, Identity). */}
        <SidebarNotes key={`notes:${identityKey}`} onNavigate={onNavigate} />
        <SidebarFiles key={identityKey} onNavigate={onNavigate} />
        <SidebarIssues key={`issues:${identityKey}`} onNavigate={onNavigate} />
        <SidebarBoard key={`board:${identityKey}`} onNavigate={onNavigate} />
        <SidebarPublished key={`published:${identityKey}`} onNavigate={onNavigate} />
      </div>

      {canInviteMembers && (
        <div className="flex flex-col gap-0.5 border-t border-border-subtle px-2 py-2">
          {/* Settings → Organization opens its Invite member dialog (§ 4.2). */}
          <Link
            href={INVITE_MEMBERS_SETTINGS_PATH}
            onClick={onNavigate}
            className={cx(itemClasses, "text-text-secondary hover:bg-bg-hover hover:text-text-primary")}
          >
            <UserPlus size={16} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">Invite members</span>
          </Link>
        </div>
      )}
    </nav>
  );
}
