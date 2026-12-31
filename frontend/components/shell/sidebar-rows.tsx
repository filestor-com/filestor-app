import { useId, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { FileIcon } from "@/components/explorer/file-icon";
import { iconButtonClasses } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/styles";
import { SidebarSectionIcon } from "./sidebar-section-icon";
import { useAddStorageHref } from "./use-workspace-sidebar";
import { StorageBadge } from "./storage-badge";

export function SidebarHeading({ id, section, onNavigate }: {
  id: string;
  section: ComponentProps<typeof SidebarSectionIcon>["section"];
  onNavigate?: () => void;
}) {
  const addStorage = useAddStorageHref();
  const label = section === "Files" ? "Add storage volume" : `Add storage for ${section}`;
  return (
    <div className="flex min-h-8 items-center gap-1 px-2 pb-1">
      <h2 id={id} className="flex min-w-0 flex-1 items-center gap-1.5 text-meta font-semibold uppercase tracking-wide text-text-muted">
        <SidebarSectionIcon section={section} />
        {section}
      </h2>
      {addStorage && (
        <Link href={addStorage} aria-label={label} title={label} onClick={onNavigate} className={iconButtonClasses()}>
          <Plus size={14} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

const row = "flex w-full min-w-0 items-center gap-1.5 rounded-[var(--radius-button)] text-left text-control transition-colors max-md:min-h-11";
export const rowClasses = cx(row, "py-1 pr-2 outline-none max-md:py-0", focusRing);

export function indent(depth: number) {
  return { paddingLeft: `${depth * 14 + 4}px` };
}

export function rowState(current: boolean, dragOver = false) {
  if (dragOver) return "bg-accent-soft text-text-primary ring-1 ring-accent";
  return current ? "bg-bg-selected font-medium text-text-on-selected" : "text-text-secondary hover:bg-bg-hover hover:text-text-primary";
}

const slot = "inline-flex h-4 w-4 shrink-0 items-center justify-center text-text-muted max-md:h-11 max-md:w-11";

function Chevron({ expanded }: { expanded?: boolean }) {
  if (expanded === undefined) return null;
  const Icon = expanded ? ChevronDown : ChevronRight;
  return <Icon size={12} aria-hidden="true" />;
}

/** Tree links already handle disclosure from the keyboard. */
export function TreeMarker({ expanded, onClick }: {
  expanded?: boolean;
  onClick?: (event: MouseEvent<HTMLSpanElement>) => void;
}) {
  return (
    <span aria-hidden="true" className={slot} onClick={expanded === undefined ? undefined : onClick}>
      <Chevron expanded={expanded} />
    </span>
  );
}

export function DriveLabel({ name, provider }: { name: string; provider: string }) {
  return (
    <>
      <FileIcon type="root" size={16} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <StorageBadge provider={provider} />
    </>
  );
}

type SidebarRowProps = {
  current: boolean;
  disclosure?: { label: string; expanded: boolean; controls?: string; toggle: () => void };
  dragOver?: boolean;
  link: Pick<ComponentProps<typeof Link>, "href" | "aria-label" | "onClick" | "onContextMenu" | "onKeyDown">;
};

export function StorageRow({ name, provider, ...props }: SidebarRowProps & { name: string; provider: string }) {
  return <SidebarRow {...props}><DriveLabel name={name} provider={provider} /></SidebarRow>;
}

/** Both drive and sharing rows keep disclosure separate from navigation. */
export function SidebarRow({ current, disclosure, dragOver, link, children }: SidebarRowProps & { children: ReactNode }) {
  return (
    <div className={cx(row, "pr-2", rowState(current, dragOver))} style={indent(0)}>
      {disclosure ? (
        <button
          type="button"
          aria-expanded={disclosure.expanded}
          aria-controls={disclosure.controls}
          aria-label={disclosure.label}
          onClick={disclosure.toggle}
          className={cx(slot, "relative rounded after:absolute after:-inset-1 hover:bg-bg-hover", focusRing)}
        >
          <Chevron expanded={disclosure.expanded} />
        </button>
      ) : <TreeMarker />}
      <Link
        {...link}
        prefetch={false}
        aria-current={current ? "page" : undefined}
        className={cx("flex min-w-0 flex-1 items-center gap-1.5 rounded-[var(--radius-button)] py-1 max-md:min-h-11", focusRing)}
      >
        {children}
      </Link>
    </div>
  );
}

/** A storage name navigates. The separate chevron only folds its entries. */
export function StorageGroup({ storage, label, href, current, containsCurrent, onNavigate, children }: {
  storage: { name: string; provider: string };
  label: string;
  href: string;
  current: boolean;
  containsCurrent: boolean;
  onNavigate?: () => void;
  children: ReactNode[];
}) {
  const listId = useId();
  const [chosen, setChosen] = useState<boolean>();
  const open = chosen ?? (current || containsCurrent);
  return (
    <li>
      <StorageRow
        name={storage.name}
        provider={storage.provider}
        current={current}
        disclosure={children.length ? {
          label,
          expanded: open,
          controls: open ? listId : undefined,
          toggle: () => setChosen(!open),
        } : undefined}
        link={{ href, onClick: () => { setChosen(true); onNavigate?.(); } }}
      />
      {open && children.length > 0 && (
        <ul id={listId} aria-label={label} className="flex flex-col gap-px">{children}</ul>
      )}
    </li>
  );
}
