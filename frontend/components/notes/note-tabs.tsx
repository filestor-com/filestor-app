"use client";

import { useRef, type ReactNode } from "react";
import { Calendar, FileText, KanbanSquare } from "lucide-react";
import type { NoteTab } from "@/lib/notes/types";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";

export interface NoteTabsProps {
  /** The current vault's open tabs, in order (from `useNotesStore`). */
  tabs: NoteTab[];
  activeTabPath: string | null;
  dirtyPaths: string[];
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  /** The active note's view, rendered in the tab panel. */
  children?: ReactNode;
  /** Shown instead of a panel when no tab of this vault is active. */
  empty?: ReactNode;
}

/**
 * The open-note tab strip and the active note's tab panel. Tab state (which
 * notes are open, which is active, which are dirty) belongs to the notes
 * store; this view only renders it and reports clicks, keys and closes.
 *
 * Manual activation: opening a note mounts its editor and may fetch it, so
 * arrow keys only move focus and Enter or Space opens the note. Closing a
 * tab (close button, Delete/Backspace, middle-click) goes through the same
 * `onClose`, so a dirty note's editor still flushes its pending edit on
 * unmount and keeps the draft if that save fails (`lib/notes/saver-registry.ts`).
 */
export function NoteTabs({ tabs, activeTabPath, dirtyPaths, onSelect, onClose, children, empty }: NoteTabsProps) {
  const emptyRef = useRef<HTMLDivElement>(null);
  const active = tabs.find((tab) => tab.path === activeTabPath) ?? null;
  return (
    <Tabs
      value={active?.path ?? null}
      onValueChange={onSelect}
      activation="manual"
      panels="selected"
      emptyFocusRef={emptyRef}
    >
      {tabs.length > 0 && (
        <TabList aria-label="Open notes" variant="enclosed" className="shrink-0 bg-bg-secondary">
          {tabs.map((tab) => {
            const Icon = tab.kind === "board" ? KanbanSquare : tab.kind === "calendar" ? Calendar : FileText;
            return (
              <Tab
                key={tab.path}
                value={tab.path}
                title={tab.title}
                modified={dirtyPaths.includes(tab.path)}
                onClose={() => onClose(tab.path)}
                closeLabel={`Close ${tab.title}`}
              >
                <Icon size={13} aria-hidden="true" className="shrink-0 opacity-60" />
                <span className="flex-1 truncate">{tab.title}</span>
              </Tab>
            );
          })}
        </TabList>
      )}
      {active ? (
        <TabPanel value={active.path} className="flex min-h-0 flex-1 flex-col">
          {children}
        </TabPanel>
      ) : (
        // Focus lands here when the last tab closes, so it is never lost.
        <div ref={emptyRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col focus:outline-none">
          {empty}
        </div>
      )}
    </Tabs>
  );
}
