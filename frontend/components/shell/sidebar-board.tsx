"use client";

import { useId } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { SquareKanban } from "lucide-react";
import { boardDirectoryHref, boardIdFromPath, BOARD_DIRECTORY_PATH } from "@/lib/board/location";
import { cx, focusRing } from "@/components/ui/styles";
import { SidebarHeading, TreeMarker, StorageGroup, indent, rowClasses, rowState } from "./sidebar-rows";
import { useBoardSection } from "./use-board-section";

export function SidebarBoard({ onNavigate }: { onNavigate?: () => void }) {
  const section = useBoardSection();
  const pathname = usePathname();
  const headingId = useId();
  const onDirectory = pathname === BOARD_DIRECTORY_PATH;
  const params = useSearchParams();
  const currentRoot = onDirectory ? params.get("root") : null;
  const currentBoard = boardIdFromPath(pathname);
  const boardRow = (item: { id: string; name: string; href: string }, nested: boolean) => {
    const selected = currentBoard === item.id;
    return (
      <li key={item.id}>
        <Link href={item.href} aria-current={selected ? "page" : undefined} onClick={onNavigate}
          className={cx(rowClasses, rowState(selected))} style={indent(nested ? 1 : 0)}>
          <TreeMarker />
          <SquareKanban size={16} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
        </Link>
      </li>
    );
  };

  return (
    <section aria-labelledby={headingId} className="mt-4">
      <SidebarHeading id={headingId} section="Boards" onNavigate={onNavigate} />
      {section.status === "loading" && <p role="status" className="px-2 py-1 text-control text-text-muted">Loading boards…</p>}
      {section.status === "error" && (
        <p role="alert" className="flex items-center gap-2 px-2 py-1 text-control text-text-secondary">
          Couldn&apos;t load boards.
          <button type="button" onClick={section.retry} className={cx("rounded px-1 text-accent hover:underline max-md:min-h-11", focusRing)}>Retry</button>
        </p>
      )}
      {section.status === "ready" && section.storages.length === 0 && section.ungrouped.length === 0 && (
        <p className="px-2 py-1 text-control text-text-muted">No boards yet</p>
      )}
      {section.status === "ready" && (section.storages.length > 0 || section.ungrouped.length > 0) && (
        <ul className="flex flex-col gap-px">
          {section.storages.map((storage) => (
            <StorageGroup key={storage.id} storage={storage} label={`Boards in ${storage.name}`}
              href={boardDirectoryHref(storage.id)} current={currentRoot === storage.id}
              containsCurrent={storage.items.some((item) => item.id === currentBoard)} onNavigate={onNavigate}>
              {storage.items.map((item) => boardRow(item, true))}
            </StorageGroup>
          ))}
          {section.ungrouped.map((item) => boardRow(item, false))}
        </ul>
      )}
    </section>
  );
}
