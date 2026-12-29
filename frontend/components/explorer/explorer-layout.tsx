"use client";

import { FolderHeader } from "./folder-header";
import type { ReactNode } from "react";

/** Explorer's page area: the Files page header, then the folder. The
 *  workspace shell around it supplies the sidebar, whose Files section is
 *  Explorer's folder tree, and the page's one `<main>`
 *  (docs/design/ui-refresh.md § 4.1, § 4.2, § 5.2). Until the URL's folder
 *  is shown (`located`), nothing that describes a folder renders — no
 *  title, toolbar, breadcrumb or counts from the folder shown before. */
export function ExplorerLayout({ children, located = true }: { children: ReactNode; located?: boolean }) {
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden">
      {located ? (
        <FolderHeader />
      ) : (
        <div aria-hidden="true" className="h-36 shrink-0 border-b border-border-subtle bg-bg-titlebar" />
      )}
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </div>
  );
}
