"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Globe, Link2 } from "lucide-react";
import { SHARING_NAVIGATION } from "@/lib/sharing-navigation";
import { cx, focusRing } from "@/components/ui/styles";
import { useRemovalFocus } from "@/components/ui/use-removal-focus";
import { SidebarRow, TreeMarker, indent, rowClasses, rowState } from "./sidebar-rows";
import { useDownloadShortcuts, usePublishedShortcuts, type SharingShortcuts } from "./use-sharing-shortcuts";

type GroupProps = { section: keyof typeof SHARING_NAVIGATION; onNavigate?: () => void };

export function SidebarSharingGroup({ section, onNavigate }: GroupProps) {
  const { href, label } = SHARING_NAVIGATION[section];
  const current = usePathname() === href;
  const [chosen, setChosen] = useState<boolean>();
  const expanded = chosen ?? current;
  const listId = useId();
  const Icon = section === "Notes" ? Globe : Link2;
  const Entries = section === "Notes" ? PublishedEntries : DownloadEntries;
  return (
    <>
      <SidebarRow
        current={current}
        disclosure={{
          label: `${expanded ? "Collapse" : "Expand"} ${label}`,
          expanded,
          controls: expanded ? listId : undefined,
          toggle: () => setChosen(!expanded),
        }}
        link={{ href, onClick: () => { setChosen(true); onNavigate?.(); } }}
      >
        <Icon size={16} className="shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </SidebarRow>
      {expanded && <Entries section={section} onNavigate={onNavigate} id={listId} />}
    </>
  );
}

type EntriesProps = GroupProps & { id: string };

function PublishedEntries(props: EntriesProps) {
  const model = usePublishedShortcuts();
  return <ShortcutList {...props} model={model} />;
}

function DownloadEntries(props: EntriesProps) {
  const model = useDownloadShortcuts();
  return <ShortcutList {...props} model={model} />;
}

function ShortcutList({ id, section, onNavigate, model }: EntriesProps & { model: SharingShortcuts }) {
  const { label } = SHARING_NAVIGATION[section];
  const Icon = section === "Notes" ? Globe : Link2;
  const listRef = useRef<HTMLUListElement>(null);
  const fallback = useRef<HTMLDivElement>(null);
  useRemovalFocus({
    ids: model.items.map(item => item.id),
    listRef,
    selector: "a[data-row-id]",
    fallbackRef: fallback,
  });
  return (
    <div id={id} ref={fallback} tabIndex={-1} className={focusRing}>
      {model.items.length > 0 && (
        <ul ref={listRef} aria-label={label} className="flex flex-col gap-px">
          {model.items.map(item => (
            <li key={item.id}>
              <Link href={item.href} data-row-id={item.id} title={item.title} prefetch={false} onClick={onNavigate}
                className={cx(rowClasses, rowState(false))} style={indent(1)}>
                <TreeMarker />
                <Icon size={16} className="shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {model.retry ? (
        <div className="py-1 pl-10 text-meta text-text-secondary">
          {model.items.length ? "List may be out of date." : `Couldn’t load ${label}.`}{" "}
          <button type="button" onClick={model.retry} className={cx("text-accent underline max-md:min-h-11", focusRing)}>Retry</button>
        </div>
      ) : model.items.length === 0 && (
        <p role="status" className="py-1 pl-10 text-meta text-text-muted">{model.loading ? "Loading…" : `No ${label}.`}</p>
      )}
    </div>
  );
}
