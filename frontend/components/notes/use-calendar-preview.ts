"use client";

import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { noteContentQueryOptions } from "@/lib/hooks";
import type { NoteIndexEntry } from "@/lib/notes/types";
import { dailyNotesByDay, formatDay, monthGrid, notePreviewText } from "@/lib/notes/daily";

export function useCalendarPreview(notes: NoteIndexEntry[], journalFolder: string, cursor: Date) {
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  // Memoize so opening the settings popover (or any unrelated re-render) doesn't
  // rebuild the 42-cell grid or rescan the vault for daily notes.
  const grid = useMemo(() => monthGrid(year, month), [year, month]);
  const byDay = useMemo(() => dailyNotesByDay(notes, journalFolder), [notes, journalFolder]);

  // Fetch the content of just the daily notes visible this month so each day
  // can show a short preview. Reuses the editor's ["note-content", path] cache
  // (staleTime: Infinity) — opening a day in the editor and previewing it here
  // share one fetch, and switching months only fetches newly-visible days.
  const visiblePaths = useMemo(() => {
    const paths = new Set<string>();
    for (const day of grid) {
      const note = byDay.get(formatDay(day));
      if (note) paths.add(note.path);
    }
    return [...paths];
  }, [grid, byDay]);

  const contentQueries = useQueries({
    queries: visiblePaths.map((path) => noteContentQueryOptions(path)),
  });

  // Re-flatten previews only when the visible set or a note's content actually
  // changes — `dataUpdatedAt` bumps on fetch but is stable across unrelated
  // re-renders (settings popover, store changes) under staleTime: Infinity, so
  // notePreviewText's regex passes don't re-run for free. Matches the memoized
  // grid/byDay/visiblePaths idiom above.
  const contentStamp = contentQueries.map((q) => q.dataUpdatedAt).join(",");
  const previewByPath = useMemo(() => {
    const m = new Map<string, string>();
    visiblePaths.forEach((path, i) => {
      const data = contentQueries[i]?.data;
      if (typeof data === "string") m.set(path, notePreviewText(data));
    });
    return m;
    // contentQueries is a fresh array each render; key on its stable content stamp.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visiblePaths, contentStamp]);

  return { year, month, grid, byDay, previewByPath };
}
