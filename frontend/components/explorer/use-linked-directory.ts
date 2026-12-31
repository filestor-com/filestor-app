"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useNavigationHistory } from "@/lib/navigation-history";
import type { SortOrder } from "@/lib/store";

export interface DirectoryEntry {
  name: string;
  href: string;
  type: "Folder" | "Note" | "Board" | "Issue database" | "Agent Context";
  detail?: string;
  size?: number;
  modified?: number;
  key?: string;
  access?: "Restricted" | "Open";
  archived?: boolean;
}

export type DirectoryField = "name" | "type" | "size" | "modified" | "key" | "access";

export function useDirectoryNavigation(section: string, parent?: string) {
  const router = useRouter();
  const inSection = (key?: string) => !!key && (key.startsWith(section + "?") || key.startsWith(section + "/"));
  const canBack = useNavigationHistory((state) => inSection(state.entries[state.index - 1]?.key));
  const canForward = useNavigationHistory((state) => inSection(state.entries[state.index + 1]?.key));
  return {
    canBack, canForward, canUp: !!parent,
    back: () => router.back(),
    forward: () => router.forward(),
    up: () => { if (parent) router.push(parent); },
  };
}

/** Only sort rows provided by the authorized listing. Leave Files' query and selection alone. */
export function useDirectoryOrder(entries: readonly DirectoryEntry[]) {
  const [sortField, setSortField] = useState<DirectoryField>("name");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");
  const rows = useMemo(() => {
    const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
    return [...entries].sort((a, b) => {
      if ((a.type === "Folder") !== (b.type === "Folder")) return a.type === "Folder" ? -1 : 1;
      const x = a[sortField];
      const y = b[sortField];
      const order = typeof x === "number" && typeof y === "number"
        ? x - y : collator.compare(String(x ?? ""), String(y ?? ""));
      return (sortOrder === "asc" ? order : -order) || collator.compare(a.name, b.name);
    });
  }, [entries, sortField, sortOrder]);

  const onSort = (field: DirectoryField) => {
    setSortOrder(field === sortField && sortOrder === "asc" ? "desc" : "asc");
    setSortField(field);
  };
  return { rows, sortField, sortOrder, setSortField, setSortOrder, onSort };
}
