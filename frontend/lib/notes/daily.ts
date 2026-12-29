// Pure date / daily-note helpers for the Calendar + Journal views. Daily
// (a.k.a. "journal") notes live at `<journalFolder>/<YYYY-MM-DD>.md`. Kept
// dependency-free and using LOCAL dates throughout (the calendar a user sees
// is their own wall-clock month, not UTC), so they're cheap to unit-test.
import { stripFrontmatter } from "./parse";
import type { NoteIndexEntry } from "./types";

const MD_EXT = /\.(md|markdown)$/i;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/** Local-date `YYYY-MM-DD`. */
export function formatDay(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Vault-relative path of a day's note, e.g. `Journal/2026-05-30.md`. */
export function dailyRelPath(journalFolder: string, date: Date): string {
  const folder = journalFolder.replace(/^\/+|\/+$/g, "");
  const file = `${formatDay(date)}.md`;
  return folder ? `${folder}/${file}` : file;
}

/**
 * Reverse of {@link dailyRelPath}: a note rel-path → the local Date it stands
 * for, or null if it isn't a daily note in `journalFolder`. The folder match is
 * exact (a `Journal2/…` note doesn't count) and the basename must be a valid
 * `YYYY-MM-DD` markdown file.
 */
export function parseDailyDate(relPath: string, journalFolder: string): Date | null {
  const folder = journalFolder.replace(/^\/+|\/+$/g, "");
  const prefix = folder ? `${folder}/` : "";
  if (folder && !relPath.startsWith(prefix)) return null;
  const rest = relPath.slice(prefix.length);
  if (rest.includes("/")) return null; // must sit directly in the journal folder
  const base = rest.replace(MD_EXT, "");
  const m = DAY_RE.exec(base);
  if (!m) return null;
  const [, y, mo, d] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  // Reject impossible dates that Date silently rolls over (e.g. 2026-02-30).
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

/** True iff two dates fall on the same local calendar day. */
export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** A new Date `delta` months from `date` (clamped to end-of-month by Date). */
export function addMonths(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

/**
 * The 42 (6×7) local dates that fill a Monday-start month grid for
 * `(year, month)` — leading days from the previous month and trailing days
 * from the next so every cell is populated. `month` is 0-indexed.
 */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7; // 0 = Mon … 6 = Sun
  const start = new Date(year, month, 1 - offset);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

/** Map of `YYYY-MM-DD` → its daily note entry, so the calendar can resolve a
 *  day to a note path (to fetch a preview) without re-deriving the rel-path. */
export function dailyNotesByDay(notes: NoteIndexEntry[], journalFolder: string): Map<string, NoteIndexEntry> {
  const out = new Map<string, NoteIndexEntry>();
  for (const note of notes) {
    const date = parseDailyDate(note.relPath, journalFolder);
    if (date) out.set(formatDay(date), note);
  }
  return out;
}

/**
 * A short, plain-text preview of a note's markdown for a compact UI (a calendar
 * cell). Strips the leading frontmatter block, then flattens the markdown to
 * readable text: removes code spans/fences and images, unwraps
 * `[[wikilinks]]`/`[text](url)` to their visible text, drops heading/quote/list
 * markers and task checkboxes, and collapses whitespace. Returns at most
 * `maxLen` chars, appending an ellipsis when truncated.
 */
export function notePreviewText(markdown: string, maxLen = 100): string {
  const body = stripFrontmatter(markdown.replace(/\r\n/g, "\n"));
  const text = body
    .replace(/(`{3,}|~{3,})[\s\S]*?\1/g, " ") // fenced code blocks (``` / ~~~, any fence length)
    .replace(/`[^`]*`/g, " ") // inline code
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ") // images
    .replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) =>
      // [[target|alias]] → alias; [[target#heading]] / [[target]] → target.
      (inner.includes("|") ? inner.slice(inner.indexOf("|") + 1) : inner.split("#")[0]).trim(),
    )
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // [text](url) → text
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "") // heading/quote/list markers
    .replace(/\[[ xX]\]\s*/g, "") // task checkboxes
    .replace(/[*_~]/g, "") // emphasis marks
    .replace(/\s+/g, " ")
    .trim();
  return text.length > maxLen ? `${text.slice(0, maxLen).trimEnd()}…` : text;
}
