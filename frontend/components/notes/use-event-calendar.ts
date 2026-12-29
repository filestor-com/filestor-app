"use client";

import { useCallback, useMemo } from "react";
import {
  type CalendarDoc,
  type CalendarEvent,
  eventsByDay,
  parseCalendar,
  serializeCalendar,
} from "@/lib/notes/calendar";
import { useNoteDocument } from "./use-note-document";

const SAVE_DELAY_MS = 700;

// View model: events carry a stable runtime id so React keys survive
// insert/delete/edit. Ids live only in memory; serialization strips them.
export type EventVM = CalendarEvent & { id: string };
interface CalendarVM {
  frontmatter: string;
  events: EventVM[];
}

let idSeq = 0;
const nextId = () => `cv${idSeq++}`;

function withIds(doc: CalendarDoc): CalendarVM {
  return { frontmatter: doc.frontmatter, events: doc.events.map((e) => ({ id: nextId(), ...e })) };
}

function toDoc(vm: CalendarVM): CalendarDoc {
  return { frontmatter: vm.frontmatter, events: vm.events.map(({ date, text }) => ({ date, text })) };
}

const parseCalendarVM = (text: string): CalendarVM => withIds(parseCalendar(text));
const serializeCalendarVM = (vm: CalendarVM): string => serializeCalendar(toDoc(vm));

/**
 * One event-calendar note (docs/design/ui-refresh.md § 5.4): its events,
 * grouped by day, and the commands that add, edit and delete them; load and
 * debounced save are `useNoteDocument`'s. The view keys it by path and owns
 * only the month shown and the inline inputs.
 */
export function useEventCalendar({ path, canEdit, onChanged }: {
  path: string; canEdit: boolean; onChanged: () => void;
}) {
  const { doc, getDoc, loadState, update, saveState, saveError, isDirty, unsavedText } = useNoteDocument<CalendarVM>({
    path,
    canEdit,
    onChanged,
    saveDelayMs: SAVE_DELAY_MS,
    parse: parseCalendarVM,
    serialize: serializeCalendarVM,
  });

  const updateEvents = useCallback(
    (fn: (events: EventVM[]) => EventVM[]) => {
      const prev = getDoc();
      if (!prev) return;
      update({ ...prev, events: fn(prev.events) });
    },
    [getDoc, update],
  );

  const addEvent = useCallback((day: string, text: string) => {
    const t = text.trim();
    if (!t) return;
    updateEvents((evs) => [...evs, { id: nextId(), date: day, text: t }]);
  }, [updateEvents]);
  // Editing to empty deletes the event (an empty list item is meaningless).
  const editEvent = useCallback((id: string, text: string) =>
    updateEvents((evs) => evs.map((e) => (e.id === id ? { ...e, text: text.trim() } : e)).filter((e) => e.text)),
  [updateEvents]);
  const deleteEvent = useCallback((id: string) => updateEvents((evs) => evs.filter((e) => e.id !== id)), [updateEvents]);

  // This calendar's events by day (generic, so the view-model `id` is kept).
  const byDay = useMemo(() => eventsByDay(doc?.events ?? []), [doc]);

  return {
    loaded: doc !== null,
    eventCount: doc?.events.length ?? 0,
    byDay,
    loadState,
    saveState,
    saveError,
    isDirty,
    unsavedText,
    addEvent,
    editEvent,
    deleteEvent,
  };
}
