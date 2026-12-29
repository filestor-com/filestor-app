"use client";

import type { StorageRoot } from "@/lib/api";
import { type ReactNode, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatDay, isSameDay } from "@/lib/notes/daily";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { VaultViewHeader } from "./vault-view-header";

const ONE_DAY_MS = 86_400_000;

function longDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** The current local date, re-rendering at each local midnight. */
function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const nextMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const timer = setTimeout(() => setToday(new Date()), nextMidnight.getTime() - Date.now());
    return () => clearTimeout(timer);
  }, [today]);
  return today;
}

/**
 * Journal: a focused daily-note editor. Navigates day-by-day; reuses the full
 * note editor (via `renderEditor`, whose title is an `<h2>` under the view's
 * `<h1>`) for the selected day's note, and offers to create the note when it
 * doesn't exist yet. The page header names the view and holds the day
 * navigation (docs/design/ui-refresh.md § 5.4).
 */
export function JournalView({
  vault,
  journalFolder,
  dailyNotePathFor,
  ensureDailyNote,
  renderEditor,
  canEdit,
  roleResolved,
}: {
  /** The vault shown, for the breadcrumb. */
  vault: Pick<StorageRoot, "id" | "name"> | null;
  journalFolder: string;
  dailyNotePathFor: (date: Date) => string | null;
  ensureDailyNote: (date: Date) => Promise<string | null>;
  renderEditor: (path: string) => ReactNode;
  canEdit: boolean;
  /** Whether the live workspace role is known (`useAppSession().roleResolved`). */
  roleResolved: boolean;
}) {
  const [date, setDate] = useState(() => new Date());
  const [creating, setCreating] = useState(false);
  const today = useToday();
  const shift = (days: number) => setDate((d) => new Date(d.getTime() + days * ONE_DAY_MS));

  const path = dailyNotePathFor(date);
  // The button names the day it creates: today's, or the one navigated to.
  const createLabel = isSameDay(date, today) ? "Create today's note" : `Create note for ${longDate(date)}`;

  const create = async () => {
    setCreating(true);
    try {
      await ensureDailyNote(date);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <VaultViewHeader
        view="journal"
        vault={vault}
        toolbar={
          <>
            <IconButton aria-label="Previous day" icon={<ChevronLeft size={16} />} onClick={() => shift(-1)} />
            <h2 className="text-body font-semibold text-text-primary">{longDate(date)}</h2>
            <IconButton aria-label="Next day" icon={<ChevronRight size={16} />} onClick={() => shift(1)} />
            <Button variant="secondary" size="sm" className="ml-auto" onClick={() => setDate(new Date())}>
              Today
            </Button>
          </>
        }
      />

      {path ? (
        <div className="flex min-h-0 flex-1 flex-col">{renderEditor(path)}</div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-body text-text-muted">
          <p>
            No note for {formatDay(date)} in <code>{journalFolder}</code> yet.
          </p>
          {canEdit ? (
            <Button variant="primary" onClick={() => void create()} disabled={creating}>
              {creating ? "Creating…" : createLabel}
            </Button>
          ) : roleResolved ? (
            <p className="text-meta">You don&apos;t have permission to create notes in this vault.</p>
          ) : null /* Nothing is claimed about the user's access while the role resolves. */}
        </div>
      )}
    </div>
  );
}
