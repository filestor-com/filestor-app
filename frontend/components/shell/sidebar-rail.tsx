"use client";

import type { KeyboardEvent, ReactNode, Ref } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, House, PanelLeftOpen } from "lucide-react";
import { isEditableTarget } from "@/lib/keyboard";
import { HOME_PATH } from "@/lib/landing";
import { BOARD_DIRECTORY_PATH } from "@/lib/board/location";
import { iconButtonClasses } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip } from "@/components/ui/tooltip";
import { cx, focusRing } from "@/components/ui/styles";
import { SidebarSectionIcon } from "./sidebar-section-icon";

export interface SidebarRailProps {
  /** The Expand sidebar button's ref, so focus can return to it. */
  expandRef: Ref<HTMLButtonElement>;
  onExpand: () => void;
  /** Opens the search palette; `control` is what invoked it. */
  onSearch: (control: HTMLElement | null) => void;
}

interface RailLink {
  readonly label: string;
  readonly href: string;
  readonly icon: ReactNode;
  /** Whether the link is the current page's; Docs leaves the shell. */
  readonly current: (pathname: string | null) => boolean;
}

function isUnder(pathname: string | null, base: string): boolean {
  return pathname === base || !!pathname?.startsWith(`${base}/`);
}

const LINKS: readonly RailLink[] = [
  { label: "Home", href: HOME_PATH, icon: <House size={16} />, current: (pathname) => pathname === HOME_PATH },
  { label: "Docs", href: "/docs", icon: <BookOpen size={16} />, current: () => false },
  { label: "Notes", href: "/notes", icon: <SidebarSectionIcon section="Notes" />, current: (pathname) => isUnder(pathname, "/notes") },
  { label: "Files", href: "/explorer", icon: <SidebarSectionIcon section="Files" />, current: (pathname) => isUnder(pathname, "/explorer") },
  { label: "Issues", href: "/issues", icon: <SidebarSectionIcon section="Issues" />, current: (pathname) => isUnder(pathname, "/issues") },
  { label: "Boards", href: BOARD_DIRECTORY_PATH, icon: <SidebarSectionIcon section="Boards" />, current: (pathname) => isUnder(pathname, BOARD_DIRECTORY_PATH) },
  { label: "Agents", href: "/agents", icon: <SidebarSectionIcon section="Agents" />, current: (pathname) => isUnder(pathname, "/agents") || pathname === "/agent-context" },
];

/**
 * The collapsed sidebar (docs/design/sidebar-navigation-refresh.md, Part A):
 * a 48 px icon rail, `nav "Workspace"` like the full sidebar, with Expand,
 * Home, Docs, Notes, Files, Issues, Boards and Agents. Each control is named by its
 * label and shows it in a tooltip; `/` here opens search, except while
 * typing.
 */
export function SidebarRail({ expandRef, onExpand, onSearch }: SidebarRailProps) {
  const pathname = usePathname();

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    onSearch(event.target instanceof HTMLElement ? event.target : null);
  };

  return (
    <nav aria-label="Workspace" onKeyDown={onKeyDown} className="flex h-full flex-col items-center gap-1 py-2">
      <IconButton ref={expandRef} aria-label="Expand sidebar" icon={<PanelLeftOpen size={16} />} onClick={onExpand} />
      <ul className="mt-2 flex flex-col items-center gap-1">
        {LINKS.map((link) => {
          const current = link.current(pathname);
          return (
            <li key={link.href}>
              {/* The label is the link's name; the tooltip only shows it. */}
              <Tooltip describe={false} content={link.label}>
                <Link
                  href={link.href}
                  aria-label={link.label}
                  aria-current={current ? "page" : undefined}
                  className={cx(
                    iconButtonClasses(),
                    current && "bg-bg-selected text-text-on-selected hover:bg-bg-selected",
                    focusRing,
                  )}
                >
                  <span aria-hidden="true" className="inline-flex">{link.icon}</span>
                </Link>
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
