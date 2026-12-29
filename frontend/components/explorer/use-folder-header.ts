"use client";

import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppSession } from "@/lib/auth-client";
import { explorerCrumbs, explorerHref } from "@/lib/explorer-location";
import { useFiles, useRoots } from "@/lib/hooks";
import { effectiveWorkspaceRole } from "@/lib/permissions";
import { useExplorerStore } from "@/lib/store";
import type { RootProvider } from "@filestor/shared/contracts";

export interface FolderCrumb {
  name: string;
  href: string;
}

export interface FolderHeaderModel {
  /** The volume and each folder above this one, as links. */
  crumbs: FolderCrumb[];
  /** The folder shown: the volume's name at its top. */
  title: string;
  /** Whether the folder is the volume's top. */
  atRoot: boolean;
  /** The volume's storage provider. */
  provider: RootProvider;
  /** The effective workspace role: null until it is resolved. */
  role: string | null;
  /** Entries listed so far: undefined until the listing answers. */
  count: number | undefined;
  /** Whether more pages exist beyond those listed (Load more). */
  more: boolean;
}

/**
 * The Files page header's ViewModel (docs/design/ui-refresh.md § 5.2,
 * Header): the breadcrumb from the volume down, the folder's title and the
 * meta line, from the shown location, the volumes, the folder's listing (the
 * same query the content reads) and the effective workspace role. `null`
 * when no folder is shown (no volume).
 */
export function useFolderHeader(): FolderHeaderModel | null {
  const { currentPath, currentRootId, sortField, sortOrder } = useExplorerStore(useShallow((state) => ({
    currentPath: state.currentPath,
    currentRootId: state.currentRootId,
    sortField: state.sortField,
    sortOrder: state.sortOrder,
  })));
  const { data: roots } = useRoots();
  const { data: entries, hasNextPage } = useFiles(currentPath, currentRootId, sortField, sortOrder);
  const role = effectiveWorkspaceRole(useAppSession());
  const root = currentRootId ? roots?.find((candidate) => candidate.id === currentRootId) ?? null : null;
  const count = entries?.length;

  return useMemo(() => {
    if (!currentPath || !root) return null;
    const crumbs = explorerCrumbs(root, currentPath);
    const here = crumbs[crumbs.length - 1];
    return {
      crumbs: crumbs.slice(0, -1).map((crumb) => ({ name: crumb.name, href: explorerHref(root.id, crumb.path) })),
      title: here.name,
      atRoot: crumbs.length === 1,
      provider: root.provider,
      role,
      count,
      more: Boolean(hasNextPage),
    };
  }, [currentPath, root, role, count, hasNextPage]);
}
