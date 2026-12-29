"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import type { StorageRoot } from "@/lib/api";
import { addMonths, formatDay, isSameDay, monthGrid } from "@/lib/notes/daily";
import { noteSaveStatus } from "@/lib/notes/note-header";
import { copyTextToClipboard } from "@/lib/notes/clipboard";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { cx, fieldFocusRing, focusRing } from "@/components/ui/styles";
import { useEventCalendar } from "./use-event-calendar";
import { NoteKindHeader } from "./note-kind-header";
import { useNotesContextMenu, type NotesMenuItem } from "./notes-context-menu";
import { EDIT_TARGET_ATTRIBUTE, editOnKey, useInlineEditFocus } from "./inline-edit";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * Event-calendar editor for a single calendar note (a markdown file under
 * `Calendar/`). Opened as a tab in the Notes workspace and routed here by its
 * {@link NoteKind}; renders a month grid where each day lists its events and
 * (when editable) lets you add/edit/delete dated events inline. The page
 * header names it, with its save state and the month navigation
 * (docs/design/ui-refresh.md § 5.4); `useEventCalendar` owns its events,
 * load and debounced save. The view keys it by path. An editor opens an
 * event's inline editor by double-clicking its text, by Enter, Space or F2
 * on it, or from its context menu (a right-click, Shift+F10 or the
 * ContextMenu key); Enter and Escape close the editor and return focus to
 * the event's text, or to its day's Add event when the edit removed it
 * (§ 5.4, § 6).
 */
export function EventCalendarView(props: EventCalendarViewProps) {
  return <EventCalendarEditor key={props.path} {...props} />;
}

interface EventCalendarViewProps {
  path: string;
  /** The note's title, the page's `<h1>`. */
  title: string;
  /** The vault the calendar is in, for the breadcrumb. */
  vault: Pick<StorageRoot, "id" | "name" | "path"> | null;
  /** Whether the calendar may be written now (role, and access not lost). */
  canEdit: boolean;
  /** Whether the live workspace role is known (`useAppSession().roleResolved`). */
  roleResolved: boolean;
  /** The note tabs' side-panel toggle, for the header. */
  sidePanel?: { open: boolean; onToggle: () => void } | null;
  onChanged: () => void;
}

function EventCalendarEditor({ path, title, vault, canEdit, roleResolved, sidePanel = null, onChanged }: EventCalendarViewProps) {
  const [cursor, setCursor] = useState(() => new Date());
  const {
    loaded, eventCount, byDay, loadState, saveState, saveError, isDirty, unsavedText,
    addEvent, editEvent, deleteEvent,
  } = useEventCalendar({ path, canEdit, onChanged });
  const saveStatus = noteSaveStatus({ canEdit, roleResolved, isDirty, saveState, saveError });
  const [addingDay, setAddingDay] = useState<string | null>(null);
  const [addingText, setAddingText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const { container, returnFocus } = useInlineEditFocus<HTMLDivElement>(editingId);
  const contextMenu = useNotesContextMenu();
  // Built as the menu opens: an editor's event that is not being edited.
  const eventMenu = (id: string): NotesMenuItem[] =>
    canEdit && editingId !== id ? [{ label: "Edit event", onClick: () => setEditingId(id) }] : [];
  const today = new Date();

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const grid = useMemo(() => monthGrid(year, month), [year, month]);

  return (
    <div ref={container} className="flex min-h-0 flex-1 flex-col overflow-auto">
      <NoteKindHeader
        kind="calendar"
        title={title}
        path={path}
        vault={vault}
        saveStatus={saveStatus}
        unsaved={unsavedText !== null ? { mode: "copy", onTake: () => copyTextToClipboard(unsavedText) } : null}
        meta={loaded ? `${eventCount} event${eventCount === 1 ? "" : "s"}` : undefined}
        sidePanel={sidePanel}
        toolbar={
          <>
            <h2 className="mr-auto text-body font-semibold text-text-primary">
              {MONTHS[month]} {year}
            </h2>
            <IconButton aria-label="Previous month" icon={<ChevronLeft size={16} />} onClick={() => setCursor(addMonths(cursor, -1))} />
            <Button variant="secondary" size="sm" onClick={() => setCursor(new Date())}>Today</Button>
            <IconButton aria-label="Next month" icon={<ChevronRight size={16} />} onClick={() => setCursor(addMonths(cursor, 1))} />
          </>
        }
      />

      {loadState === "error" ? (
        <p role="alert" className="px-6 py-4 text-body text-danger max-md:px-4">Couldn&apos;t load this calendar.</p>
      ) : loadState === "loading" ? (
        <p className="px-6 py-4 text-body text-text-muted max-md:px-4">Loading…</p>
      ) : (
        <>
          <div className="grid grid-cols-7 border-b border-border-subtle text-center text-meta font-medium uppercase text-text-muted">
            {WEEKDAYS.map((d) => (
              <div key={d} className="py-2">
                {d}
              </div>
            ))}
          </div>

          <div className="grid flex-1 grid-cols-7 grid-rows-6">
            {grid.map((day) => {
              const dayKey = formatDay(day);
              const inMonth = day.getMonth() === month;
              const isToday = isSameDay(day, today);
              const events = byDay.get(dayKey) ?? [];
              return (
                <div
                  key={day.toISOString()}
                  className={`group/cell flex min-w-0 flex-col gap-1 overflow-hidden border-b border-r border-border-subtle p-1.5 ${
                    inMonth ? "text-text-primary" : "text-text-muted/60"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-meta ${
                        isToday ? "bg-accent font-semibold text-text-on-accent" : ""
                      }`}
                    >
                      {day.getDate()}
                    </span>
                    {canEdit && (
                      // Shown on hover, and while focused so the keyboard sees it.
                      <button
                        type="button"
                        aria-label={`Add event on ${dayKey}`}
                        title="Add event"
                        data-add-day={dayKey}
                        onClick={() => {
                          setAddingText("");
                          setAddingDay(dayKey);
                        }}
                        className={cx(
                          "rounded p-0.5 text-text-muted opacity-0 hover:bg-bg-hover hover:text-text-primary focus-visible:opacity-100 group-hover/cell:opacity-100",
                          focusRing,
                        )}
                      >
                        <Plus size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  <div className="flex min-w-0 flex-col gap-1">
                    {events.map((ev) =>
                      editingId === ev.id && canEdit ? (
                        <input
                          key={ev.id}
                          autoFocus
                          aria-label="Event text"
                          defaultValue={ev.text}
                          onBlur={(e) => {
                            editEvent(ev.id, e.target.value);
                            setEditingId(null);
                          }}
                          onKeyDown={(e) => {
                            // Back to the event, or to its day's Add event
                            // when an empty text deleted it. Enter's default is
                            // prevented so its keypress cannot activate the
                            // element focus returns to.
                            if (e.key === "Enter") {
                              e.preventDefault();
                              returnFocus(ev.id, `[data-add-day="${dayKey}"]`);
                              (e.target as HTMLInputElement).blur();
                            }
                            if (e.key === "Escape") {
                              returnFocus(ev.id, `[data-add-day="${dayKey}"]`);
                              setEditingId(null);
                            }
                          }}
                          className={cx("w-full rounded bg-bg-primary px-1 py-0.5 text-[11px] text-text-primary outline-none ring-1 ring-accent", fieldFocusRing)}
                        />
                      ) : (
                        <div
                          key={ev.id}
                          onContextMenu={(e) => contextMenu.onContextMenu(e, () => eventMenu(ev.id), `Context menu for ${ev.text}`)}
                          // Shift+F10 or the ContextMenu key from the event's text or Delete.
                          onKeyDown={(e) => { contextMenu.onKeyDown(e, () => eventMenu(ev.id), `Context menu for ${ev.text}`); }}
                          className="group/event flex items-start gap-1 rounded bg-bg-hover px-1 py-0.5 text-[11px] leading-snug text-text-secondary"
                        >
                          {canEdit ? (
                            // The event's text is its edit target, as a board card's is.
                            <span
                              role="button"
                              tabIndex={0}
                              aria-keyshortcuts="F2"
                              {...{ [EDIT_TARGET_ATTRIBUTE]: ev.id }}
                              onDoubleClick={() => setEditingId(ev.id)}
                              onKeyDown={(e) => editOnKey(e, () => setEditingId(ev.id))}
                              className={cx("min-w-0 flex-1 break-words rounded", fieldFocusRing)}
                            >
                              {ev.text}
                            </span>
                          ) : (
                            <span className="min-w-0 flex-1 break-words">{ev.text}</span>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              aria-label="Delete event"
                              onClick={() => deleteEvent(ev.id)}
                              className={cx(
                                "shrink-0 rounded text-text-muted opacity-0 hover:text-text-primary focus-visible:opacity-100 group-hover/event:opacity-100",
                                focusRing,
                              )}
                            >
                              <Trash2 size={11} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      ),
                    )}
                    {addingDay === dayKey && canEdit && (
                      <input
                        autoFocus
                        aria-label={`New event on ${dayKey}`}
                        value={addingText}
                        placeholder="Event"
                        onChange={(e) => setAddingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && addingText.trim()) {
                            addEvent(dayKey, addingText);
                            setAddingText("");
                            setAddingDay(null);
                          }
                          if (e.key === "Escape") {
                            setAddingText("");
                            setAddingDay(null);
                          }
                        }}
                        onBlur={() => {
                          setAddingText("");
                          setAddingDay(null);
                        }}
                        className={cx("w-full rounded bg-bg-primary px-1 py-0.5 text-[11px] text-text-primary outline-none ring-1 ring-accent", fieldFocusRing)}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
      {contextMenu.menu}
    </div>
  );
}
