"use client";

import type { ReactNode } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { FOLDER_HEADER_CLASSES, type PageCrumbs } from "@/components/shell/page-breadcrumb";
import { BOARD_DIRECTORY_PATH } from "@/lib/board/location";
import { NOTES_ROUTE } from "@/lib/notes/location";
import { DirectoryToolbar, FILE_SORT_LABELS, NavigationButtons } from "./directory-controls";
import { FILE_COLUMNS, type DirectoryColumn } from "./directory-table";
import { DirectoryEntries } from "./directory-entries";
import { useDirectoryNavigation, useDirectoryOrder, type DirectoryEntry, type DirectoryField } from "./use-linked-directory";

const SECTION_PATH = { notes: NOTES_ROUTE, board: BOARD_DIRECTORY_PATH, issues: "/issues", agents: "/agents" };

function databaseColumns(keyLabel: string): DirectoryColumn<DirectoryField>[] {
  return [
    { field: "name", label: "Name" },
    { field: "key", label: keyLabel },
    { field: "access", label: "Access", className: "max-md:hidden" },
    { field: "modified", label: "Modified", className: "max-md:hidden" },
  ];
}

/** Non-file directories share Files' presentation. Entries open workspace URLs. */
export function LinkedDirectory({
  section, location, title, crumbs, parentHref, icon, meta, actions, label, entries, children, emptyMessage, footer,
}: {
  section: keyof typeof SECTION_PATH;
  location: string;
  title: string;
  crumbs: PageCrumbs;
  parentHref?: string;
  icon: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  label: string;
  entries: readonly DirectoryEntry[];
  children?: ReactNode;
  emptyMessage?: ReactNode;
  footer?: ReactNode;
}) {
  const keyLabel = section === "issues" ? "Prefix" : "Key";
  const columns: readonly DirectoryColumn<DirectoryField>[] = section === "agents" ? [
    { field: "name", label: "Name" },
    { field: "type", label: "Type", className: "max-md:hidden" },
  ] : section === "notes" ? FILE_COLUMNS : databaseColumns(keyLabel);
  const labels = section === "agents" ? { name: "Name", type: "Type" }
    : section === "notes" ? FILE_SORT_LABELS : { name: "Name", key: keyLabel, access: "Access", modified: "Modified" };
  const navigation = useDirectoryNavigation(SECTION_PATH[section], crumbs.at(-1)?.href ?? parentHref);
  const { rows, sortField, sortOrder, setSortField, setSortOrder, onSort } = useDirectoryOrder(entries);
  return (
    <>
      <PageHeader
        className={FOLDER_HEADER_CLASSES}
        title={title}
        crumbs={crumbs}
        icon={icon}
        meta={meta}
        actions={<NavigationButtons navigation={navigation} />}
        toolbar={
          <DirectoryToolbar<DirectoryField>
            labels={labels}
            sortField={sortField}
            sortOrder={sortOrder}
            setSortField={setSortField}
            setSortOrder={setSortOrder}
          >
            {actions}
          </DirectoryToolbar>
        }
      />
      <div key={location} className="min-h-0 min-w-0 flex-1 overflow-auto">
        {children}
        {(rows.length > 0 || !!emptyMessage) && (
          <DirectoryEntries
            label={label}
            rows={rows}
            columns={columns}
            sortField={sortField}
            sortOrder={sortOrder}
            onSort={onSort}
          />
        )}
        {!rows.length && emptyMessage && <p className="p-3">{emptyMessage}</p>}
        {footer}
      </div>
    </>
  );
}
