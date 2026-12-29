// Pure parse/serialize for an event calendar stored as a Markdown note: each
// top-level `- YYYY-MM-DD text` list item is a dated event, and a leading YAML
// frontmatter block (carrying `kind: calendar`) is preserved verbatim.
// `serializeCalendar(parseCalendar(md))` is stable for calendars in this
// canonical shape, so the EventCalendarView can round-trip its own writes.

import { splitFrontmatter } from "./frontmatter";

export interface CalendarEvent {
  /** Local date, `YYYY-MM-DD`. */
  date: string;
  text: string;
}

export interface CalendarDoc {
  /** Inner YAML of the frontmatter block (no `---` fences); "" when absent. */
  frontmatter: string;
  events: CalendarEvent[];
}

const EVENT_RE = /^\s*-\s+(\d{4}-\d{2}-\d{2})\s+(.*\S)\s*$/;

export function parseCalendar(text: string): CalendarDoc {
  const { frontmatter, body } = splitFrontmatter(text);
  const events: CalendarEvent[] = [];
  for (const line of body.split("\n")) {
    const m = EVENT_RE.exec(line);
    if (m) events.push({ date: m[1], text: m[2].trim() });
    // Any other line (blank, prose, non-dated item) is intentionally dropped —
    // the calendar is edited through the view, which only emits canonical lines.
  }
  return { frontmatter, events };
}

export function serializeCalendar(doc: CalendarDoc): string {
  const parts: string[] = [];
  const fm = doc.frontmatter.replace(/\n+$/, "");
  if (fm) parts.push(`---\n${fm}\n---\n`);
  // Stable order: by date, then by original relative order within a day, so the
  // markdown stays diff-friendly regardless of insertion order.
  const lines = [...doc.events]
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.date < b.e.date ? -1 : a.e.date > b.e.date ? 1 : a.i - b.i))
    .map(({ e }) => `- ${e.date} ${e.text}`);
  parts.push(lines.join("\n"));
  return `${parts.join("\n").replace(/\n+$/, "")}\n`;
}

/** True iff the note's frontmatter marks it as a calendar (`kind: calendar`). */
export function isCalendarNote(text: string): boolean {
  const { frontmatter } = splitFrontmatter(text);
  if (!frontmatter) return false;
  return /^\s*kind\s*:\s*calendar\s*$/im.test(frontmatter);
}

/** A starter calendar: just the `kind: calendar` marker and no events. */
export function emptyCalendar(title?: string): string {
  const fmLines = ["kind: calendar"];
  const clean = title?.trim();
  if (clean && !/[\n"]/.test(clean)) fmLines.push(`title: ${clean}`);
  return serializeCalendar({ frontmatter: fmLines.join("\n"), events: [] });
}

/**
 * Map of `YYYY-MM-DD` → that day's events (preserving array order). Generic over
 * the event shape so the view-model (which augments {@link CalendarEvent} with a
 * runtime id) can reuse it without the id being narrowed away — mirroring the
 * generic `moveCardInColumns`/`moveColumn` helpers in board.ts.
 */
export function eventsByDay<E extends { date: string }>(events: E[]): Map<string, E[]> {
  const out = new Map<string, E[]>();
  for (const ev of events) {
    const list = out.get(ev.date);
    if (list) list.push(ev);
    else out.set(ev.date, [ev]);
  }
  return out;
}
