"use client";

import { useId } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Layers3 } from "lucide-react";
import { useContextStorage } from "@/components/agent-context/use-context-storage";
import { cx } from "@/components/ui/styles";
import { SidebarHeading, StorageGroup, TreeMarker, indent, rowClasses, rowState } from "./sidebar-rows";

export function SidebarAgents({ onNavigate }: { onNavigate?: () => void }) {
  const section = useContextStorage();
  const pathname = usePathname();
  const params = useSearchParams();
  const id = useId();
  return <section aria-labelledby={id} className="mt-4">
    <SidebarHeading id={id} section="Agents" onNavigate={onNavigate} />
    {section.status === "loading" && <p role="status" className="px-2 py-1 text-control text-text-muted">Loading agents…</p>}
    {section.status === "error" && <p className="px-2 py-1 text-control text-text-secondary">
      Couldn&apos;t load agents. <button className="text-accent hover:underline" onClick={section.retry}>Retry</button>
    </p>}
    {section.status === "ready" && !section.volumes.length &&
      <p className="px-2 py-1 text-control text-text-muted">No Agent Context storage yet.</p>}
    {section.status === "ready" && <ul className="flex flex-col gap-px">
      {section.volumes.map(volume => (
        <StorageGroup key={volume.id} storage={volume} label={`Agents in ${volume.name}`}
          href={volume.href} current={pathname === "/agents" && params.get("root") === volume.id}
          containsCurrent={(volume.attached && pathname === "/agent-context") || (volume.teamAttached && pathname === "/agent-context/team")} onNavigate={onNavigate}>
          {[
            { attached: volume.attached, href: "/agent-context", title: "Your Context" },
            { attached: volume.teamAttached, href: "/agent-context/team", title: "Team Context" },
          ].filter(item => item.attached).map(({ href, title }) => <li key={href}>
            <Link href={href} aria-current={pathname === href ? "page" : undefined} onClick={onNavigate}
              className={cx(rowClasses, rowState(pathname === href))} style={indent(1)}>
              <TreeMarker /><Layers3 size={16} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{title}</span>
            </Link>
          </li>)}
        </StorageGroup>
      ))}
    </ul>}
  </section>;
}
