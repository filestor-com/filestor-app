"use client";

import { Folder, HardDrive } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { FOLDER_HEADER_CLASSES } from "@/components/shell/page-breadcrumb";
import { FolderMeta } from "./directory-controls";
import { FolderNavigation, Toolbar } from "./toolbar";
import { useFolderHeader } from "./use-folder-header";

/**
 * The Files page header (docs/design/ui-refresh.md § 4.3, § 5.2): the
 * breadcrumb from the volume down (each folder above this one a link to its
 * location URL), Back / Forward / Up, the folder as the page's `<h1>` —
 * where focus lands after a navigation (§ 6) — the meta line
 * ("Cloudflare R2 · Editor · 9 items") and the toolbar.
 */
export function FolderHeader() {
  const header = useFolderHeader();
  if (!header) {
    // No volume yet: the page still has its title, and nothing to act on.
    return <PageHeader className={FOLDER_HEADER_CLASSES} title="Files" />;
  }
  return (
    <PageHeader
      className={FOLDER_HEADER_CLASSES}
      crumbs={header.crumbs}
      actions={<FolderNavigation />}
      icon={header.atRoot ? <HardDrive size={22} /> : <Folder size={22} />}
      title={header.title}
      meta={<FolderMeta provider={header.provider} role={header.role} count={header.count} more={header.more} />}
      toolbar={<Toolbar />}
    />
  );
}
