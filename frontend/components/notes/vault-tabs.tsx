"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { notesHref } from "@/lib/notes/location";
import type { NotesLocation } from "./use-notes-location";

const views = ["All", "Notes", "Graph", "Calendar", "Journal"] as const;

/** Folder listings and vault views share navigation. The editor has its
 *  own selected note tab, so all five destinations remain available. */
export function VaultTabs({ location, children }: { location: NotesLocation; children: ReactNode }) {
  const router = useRouter();
  const { root, path, view, folder, flat } = location;
  const selected = view !== "notes" ? view : path ? null : flat ? "notes" : "all";
  const select = (value: string) => {
    const href = value === "graph" || value === "calendar" || value === "journal"
      ? notesHref(root.id, { view: value, folder: path ? undefined : folder || undefined })
      : notesHref(root.id, { folder, flat: value === "notes" });
    router.push(href, { scroll: false });
  };

  const content = <div className="flex min-h-0 flex-1">{children}</div>;
  return (
    <Tabs value={selected} activation="manual" panels="selected" onValueChange={select}>
      <TabList aria-label="Vault views" className="shrink-0 border-b border-border-subtle bg-bg-titlebar px-4 max-md:px-1">
        {views.map((label) => (
          <Tab key={label} value={label.toLowerCase()} className="max-md:grow max-md:[&>button]:justify-center max-md:[&>button]:px-1">
            {label}
          </Tab>
        ))}
      </TabList>
      {selected ? (
        <TabPanel value={selected} className="flex min-h-0 flex-1 flex-col">{content}</TabPanel>
      ) : content}
    </Tabs>
  );
}
