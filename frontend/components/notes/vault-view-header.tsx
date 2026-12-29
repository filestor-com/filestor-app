"use client";

import type { StorageRoot } from "@/lib/api";
import type { ReactNode } from "react";
import { BookOpen, Calendar, Network } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { vaultCrumb } from "@/lib/notes/note-header";
import { notesViewTitle } from "@/lib/notes/location";

export type VaultView = "graph" | "calendar" | "journal";

/** The icon beside the current vault view in the breadcrumb. */
const VIEW_ICON = { graph: Network, calendar: Calendar, journal: BookOpen } as const;

/**
 * The header of a vault view — Graph, Calendar (daily notes) or Journal
 * (docs/design/ui-refresh.md § 4.3, § 5.4) — on the shared `PageHeader`:
 * the breadcrumb (vault › view), the view's icon and its name as the page's
 * `<h1>`, where focus lands after a navigation (§ 6), the meta line and the
 * view's own controls. A View: every value and command comes from its
 * caller.
 */
export function VaultViewHeader({ view, vault, meta, toolbar }: {
  view: VaultView;
  /** The vault the view shows; null while unknown (the breadcrumb is the
   *  view alone then). */
  vault: Pick<StorageRoot, "id" | "name"> | null;
  meta?: ReactNode;
  toolbar?: ReactNode;
}) {
  const title = notesViewTitle(view);
  const Icon = VIEW_ICON[view];
  return (
    <PageHeader
      className="shrink-0 border-b border-border-subtle bg-bg-primary px-6 pb-3 pt-4 max-md:px-4"
      crumbs={vault ? [vaultCrumb(vault)] : []}
      icon={<Icon size={22} />}
      title={title}
      meta={meta}
      toolbar={toolbar}
    />
  );
}
