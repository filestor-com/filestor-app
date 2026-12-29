"use client";

import { Link2, ListTree, NotebookPen } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { NoteGraph } from "@/lib/notes/graph";
import type { OutlineHeading } from "@/lib/notes/outline";
import { NOTES_SIDE_PANEL_VIEWS, type NotesSidePanelView } from "@/lib/notes/store";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { cx, focusRing } from "@/components/ui/styles";
import { BacklinksPanel } from "./backlinks-panel";

const TABS: Record<NotesSidePanelView, { label: string; Icon: LucideIcon }> = {
  outline: { label: "Outline", Icon: ListTree },
  backlinks: { label: "Backlinks", Icon: Link2 },
  scratch: { label: "Scratch pad", Icon: NotebookPen },
};

export interface NotesSidePanelProps {
  activeView: NotesSidePanelView;
  onSelectView: (view: NotesSidePanelView) => void;
  scratchPad: string;
  onChangeScratchPad: (text: string) => void;
  activeTabPath: string | null;
  graph: NoteGraph | null;
  onOpenPath: (path: string) => void;
  /** Whether a plain note (not a board, drawing or calendar) is in front. */
  noteInFront: boolean;
  /** The note's headings; null while its content is not in hand. */
  outline: OutlineHeading[] | null;
  /** Bring the note's `index`-th heading into view. */
  onJumpToHeading: (index: number) => void;
}

/**
 * The note page's side panel (docs/design/ui-refresh.md § 5.3): Outline,
 * Backlinks and Scratch pad as real tabs (`Tabs`, § 3.5) with automatic
 * activation — the panels are already in hand and cheap to show — so the
 * arrows, Home and End move between them and Tab enters the panel. Which
 * tab is open belongs to the notes store; whether the panel shows at all
 * is the header's side-panel toggle.
 */
export function NotesSidePanel({
  activeView,
  onSelectView,
  scratchPad,
  onChangeScratchPad,
  activeTabPath,
  graph,
  onOpenPath,
  noteInFront,
  outline,
  onJumpToHeading,
}: NotesSidePanelProps) {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <Tabs value={activeView} onValueChange={(view) => onSelectView(view as NotesSidePanelView)}>
        <TabList aria-label="Side panel" className="shrink-0 border-b border-border px-2 pt-1">
          {NOTES_SIDE_PANEL_VIEWS.map((view) => {
            const { label, Icon } = TABS[view];
            return (
              <Tab key={view} value={view}>
                <Icon size={14} aria-hidden="true" className="shrink-0" />
                {label}
              </Tab>
            );
          })}
        </TabList>
        <TabPanel value="outline" className="min-h-0 flex-1 overflow-y-auto p-2">
          <OutlinePanel noteInFront={noteInFront} outline={outline} onJumpToHeading={onJumpToHeading} />
        </TabPanel>
        <TabPanel value="backlinks" className="min-h-0 flex-1 overflow-hidden">
          <BacklinksPanel activeTabPath={activeTabPath} graph={graph} onOpenPath={onOpenPath} />
        </TabPanel>
        <TabPanel value="scratch" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <textarea
            aria-label="Scratch pad"
            value={scratchPad}
            onChange={(event) => onChangeScratchPad(event.target.value)}
            placeholder="Scratch..."
            spellCheck
            className="min-h-0 flex-1 resize-none border-0 bg-bg-primary p-3 text-sm leading-6 text-text-primary outline-none placeholder:text-text-muted"
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}

function OutlinePanel({
  noteInFront,
  outline,
  onJumpToHeading,
}: Pick<NotesSidePanelProps, "noteInFront" | "outline" | "onJumpToHeading">) {
  if (!noteInFront) return <p className="px-1 text-sm text-text-muted">Open a note to see its outline.</p>;
  if (outline === null) return <p className="px-1 text-sm text-text-muted">Loading…</p>;
  if (outline.length === 0) return <p className="px-1 text-sm text-text-muted">No headings in this note.</p>;
  const top = Math.min(...outline.map((heading) => heading.level));
  return (
    <ul aria-label="Headings" className="space-y-0.5">
      {outline.map((heading, index) => (
        <li key={`${heading.offset}:${heading.text}`}>
          <button
            type="button"
            onClick={() => onJumpToHeading(index)}
            style={{ paddingInlineStart: `${0.5 + (heading.level - top) * 0.75}rem` }}
            className={cx(
              "block w-full truncate rounded py-1 pr-2 text-left text-sm hover:bg-bg-hover hover:text-text-primary max-md:min-h-11",
              heading.level === top ? "font-medium text-text-primary" : "text-text-secondary",
              focusRing,
              // Inside the scrolling panel, so the ring is drawn within it.
              "focus-visible:outline-offset-[-2px]",
            )}
          >
            {heading.text}
          </button>
        </li>
      ))}
    </ul>
  );
}
