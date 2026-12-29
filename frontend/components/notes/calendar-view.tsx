"use client";

import type { StorageRoot } from "@/lib/api";
import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Settings2 } from "lucide-react";
import { useCalendarPreview } from "./use-calendar-preview";
import type { NoteIndexEntry } from "@/lib/notes/types";
import {
  addMonths,
  formatDay,
  isSameDay,
} from "@/lib/notes/daily";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { cx, focusRing } from "@/components/ui/styles";
import { VaultViewHeader } from "./vault-view-header";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * Daily-note calendar: a Monday-start month grid. Days that already have a
 * journal note are dotted; clicking a day opens (creating if needed) that
 * day's note. Note existence is derived from the vault's note list — no extra
 * fetch. The journal folder is configurable via the inline popover. The page
 * header names the view and holds the month navigation
 * (docs/design/ui-refresh.md § 5.4).
 */
export function CalendarView({
  notes,
  vault,
  journalFolder,
  onSetJournalFolder,
  onOpenDay,
  canEdit,
  roleResolved,
}: {
  notes: NoteIndexEntry[];
  /** The vault shown, for the breadcrumb. */
  vault: Pick<StorageRoot, "id" | "name"> | null;
  journalFolder: string;
  onSetJournalFolder: (folder: string) => void;
  onOpenDay: (date: Date) => void;
  canEdit: boolean;
  /** Whether the live workspace role is known (`useAppSession().roleResolved`). */
  roleResolved: boolean;
}) {
  const [cursor, setCursor] = useState(() => new Date());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement | null>(null);
  const today = new Date();

  const { year, month, grid, byDay, previewByPath } = useCalendarPreview(notes, journalFolder, cursor);
  const closeSettings = () => {
    setSettingsOpen(false);
    settingsButton.current?.focus();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <VaultViewHeader
        view="calendar"
        vault={vault}
        meta={<>Daily notes in <code>{journalFolder}/</code></>}
        toolbar={
          <>
            <h2 className="mr-auto text-body font-semibold text-text-primary">
              {MONTHS[month]} {year}
            </h2>
            <IconButton aria-label="Previous month" icon={<ChevronLeft size={16} />} onClick={() => setCursor(addMonths(cursor, -1))} />
            <Button variant="secondary" size="sm" onClick={() => setCursor(new Date())}>Today</Button>
            <IconButton aria-label="Next month" icon={<ChevronRight size={16} />} onClick={() => setCursor(addMonths(cursor, 1))} />
            <div className="relative">
              <IconButton
                ref={settingsButton}
                aria-label="Journal settings"
                aria-expanded={settingsOpen}
                aria-controls="journal-settings"
                icon={<Settings2 size={16} />}
                onClick={() => setSettingsOpen((v) => !v)}
              />
              {settingsOpen && (
                <div
                  id="journal-settings"
                  role="group"
                  aria-label="Journal settings"
                  // Escape closes it and returns to its button.
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      closeSettings();
                    }
                  }}
                  className="absolute right-0 top-10 z-10 w-64 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-3 shadow-md"
                >
                  <Input
                    label="Journal folder"
                    fieldSize="sm"
                    autoFocus
                    defaultValue={journalFolder}
                    onBlur={(e) => onSetJournalFolder(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        // Focus returns to the toggle, which this Enter must
                        // not activate again.
                        e.preventDefault();
                        onSetJournalFolder((e.target as HTMLInputElement).value);
                        closeSettings();
                      }
                    }}
                  />
                  <p className="mt-2 text-meta text-text-muted">
                    Daily notes live at <code>{journalFolder}/YYYY-MM-DD.md</code>.
                  </p>
                </div>
              )}
            </div>
          </>
        }
      />

      <div className="grid grid-cols-7 border-b border-border-subtle text-center text-meta font-medium uppercase text-text-muted">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-2">
            {d}
          </div>
        ))}
      </div>

      <div className="grid flex-1 grid-cols-7 grid-rows-6">
        {grid.map((day) => {
          const inMonth = day.getMonth() === month;
          const isToday = isSameDay(day, today);
          const note = byDay.get(formatDay(day));
          const hasNote = Boolean(note);
          const preview = note ? previewByPath.get(note.path) ?? "" : "";
          // Nothing is claimed about creating one until the role is known.
          const title = hasNote ? "Open daily note" : canEdit ? "Create daily note" : roleResolved ? "No note" : undefined;
          return (
            <button
              key={day.toISOString()}
              type="button"
              onClick={() => onOpenDay(day)}
              title={title}
              className={cx(
                "flex min-w-0 flex-col gap-1 overflow-hidden border-b border-r border-border-subtle p-1.5 text-left transition-colors hover:bg-bg-hover",
                inMonth ? "text-text-primary" : "text-text-muted/60",
                focusRing,
                "focus-visible:-outline-offset-2",
              )}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-meta ${
                  isToday ? "bg-accent font-semibold text-text-on-accent" : ""
                }`}
              >
                {day.getDate()}
              </span>
              {hasNote &&
                (preview ? (
                  <span className="line-clamp-3 w-full break-words text-[10px] leading-snug text-text-muted">
                    {preview}
                  </span>
                ) : (
                  // Note exists but is empty / still loading — keep the dot marker.
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-label="has note" />
                ))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
