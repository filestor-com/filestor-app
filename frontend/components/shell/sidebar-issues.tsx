"use client";

import { useId } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { CircleDot } from "lucide-react";
import type { IssueDatabase } from "@filestor/shared/issues";
import { issueDirectoryHref, issueHref } from "@/components/issues/controls";
import { cx } from "@/components/ui/styles";
import { SidebarHeading, StorageGroup, TreeMarker, indent, rowClasses, rowState } from "./sidebar-rows";
import { useIssuesSection } from "./use-issues-section";

export function SidebarIssues({ onNavigate }: { onNavigate?: () => void }) {
  const section = useIssuesSection();
  const pathname = usePathname();
  const params = useSearchParams();
  const currentRoot = pathname === "/issues" ? params.get("root") : null;
  const id = useId();
  const isCurrent = (item: IssueDatabase) => {
    const href = issueHref(item.id);
    return pathname === href || pathname.startsWith(href + "/");
  };
  const databaseRow = (item: IssueDatabase, nested: boolean) => {
    const current = isCurrent(item);
    return <li key={item.id}>
      <Link className={cx(rowClasses, rowState(current))} href={issueHref(item.id)} style={indent(nested ? 1 : 0)}
        aria-current={current ? "page" : undefined} onClick={onNavigate}>
        <TreeMarker />
        <CircleDot size={16} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{item.name}</span>
        <span className="font-mono text-meta">{item.key}</span>
      </Link>
    </li>;
  };

  return <section className="mt-4" aria-labelledby={id}>
    <SidebarHeading id={id} section="Issues" onNavigate={onNavigate} />
    {section.failed && <button className="px-2 text-control" onClick={section.retry}>Retry issue databases</button>}
    {section.storageFailed && <button className="px-2 text-control" onClick={section.retryStorage}>Retry issue storage</button>}
    <ul className="flex flex-col gap-px">
      {section.storages.map((storage) => (
        <StorageGroup key={storage.id} storage={storage} label={`Issue databases in ${storage.name}`}
          href={issueDirectoryHref(storage.id)} current={currentRoot === storage.id}
          containsCurrent={storage.items.some(isCurrent)} onNavigate={onNavigate}>
          {storage.items.map((item) => databaseRow(item, true))}
        </StorageGroup>
      ))}
      {section.ungrouped.map((item) => databaseRow(item, false))}
    </ul>
  </section>;
}
