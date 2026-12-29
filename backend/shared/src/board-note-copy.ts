// Copy into Board from a legacy Markdown board note
// (docs/design/board-legacy-notes.md § Copy contract). Pure: classifies every
// source line and records whatever a copy cannot carry, so nothing is dropped
// silently. The existing Notes editor's parseBoard is not used here: it
// discards prose and nested lines by design.
import { BOARD_TITLE_MAX, type BoardStateCode } from "./boards";

export const NOTE_COPY_MAX_BYTES = 1024 * 1024;
export const NOTE_COPY_MAX_CARDS = 200;

export type NoteLineKind = "frontmatter" | "column" | "card" | "continuation" | "blank" | "unsupported";

export type NoteLossKind =
  | "unsupported_text" // prose, other headings, quotes, tables
  | "nested_content" // indented lines under a card: kept as description text, structure flattened
  | "frontmatter_key" // a frontmatter key with no Board meaning
  | "card_before_column" // a card before the first column
  | "kanban_settings" // an Obsidian `%% kanban:settings %%` block
  | "code_block" // a fenced code block: never read as columns or cards
  | "embedded_file"; // an embedded file or image, kept as a source link

export interface NoteLossItem {
  /** 1-based source line. */
  line: number;
  kind: NoteLossKind;
  /** At most 200 characters of the line, for the report. */
  excerpt: string;
}

export interface NoteCopyColumn {
  index: number;
  title: string;
  line: number;
  unchecked: number;
  checked: number;
}

export interface NoteCopyCard {
  /** Position across the whole note, 0-based. */
  index: number;
  column: number;
  line: number;
  text: string;
  done: boolean;
  /** Indented lines under the card, in order, as written. */
  details: string[];
}

export interface ParsedNoteCopy {
  /** Whether the frontmatter marks a board (`kind: board` or `kanban-plugin:`). */
  isBoard: boolean;
  title: string | null;
  columns: NoteCopyColumn[];
  cards: NoteCopyCard[];
  /** One entry per source line. */
  lines: NoteLineKind[];
  loss: NoteLossItem[];
}

/** A `## Title` column heading, recognized in linear time (no overlapping
 *  quantifiers): `##`, at least one whitespace, then a non-empty title. */
function columnTitle(row: string): string | null {
  if (!row.startsWith("##") || !/^\s/.test(row.slice(2, 3))) return null;
  const title = row.slice(2).trim();
  return title ? title : null;
}
const CARD = /^-\s+\[([ xX])\]\s+(.*)$/;
/** An embedded file or image (`![[…]]` or `![…](…)`), by substring search:
 *  linear in the line length. */
function hasEmbed(text: string): boolean {
  if (text.includes("![[")) return true;
  for (let start = text.indexOf("!["); start !== -1; start = text.indexOf("![", start + 2)) {
    const close = text.indexOf("](", start + 2);
    if (close === -1) return false;
    if (!text.slice(start + 2, close).includes("]")) return true;
  }
  return false;
}
const KNOWN_KEYS = new Set(["kind", "kanban-plugin", "title"]);

const excerpt = (line: string) => line.trim().slice(0, 200);

/** Parses `text` (BOM and CRLF tolerated) without dropping anything silently. */
export function parseNoteForCopy(text: string): ParsedNoteCopy {
  const source = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const rows = source.endsWith("\n") ? source.slice(0, -1).split("\n") : source.split("\n");
  const lines: NoteLineKind[] = [];
  const loss: NoteLossItem[] = [];
  const columns: NoteCopyColumn[] = [];
  const cards: NoteCopyCard[] = [];
  let isBoard = false;
  let title: string | null = null;
  let start = 0;

  if (rows[0]?.trim() === "---") {
    const end = rows.findIndex((row, index) => index > 0 && row.trim() === "---");
    if (end > 0) {
      for (let index = 0; index <= end; index++) {
        lines.push("frontmatter");
        if (index === 0 || index === end) continue;
        const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(rows[index]);
        if (!pair) {
          if (rows[index].trim()) loss.push({ line: index + 1, kind: "frontmatter_key", excerpt: excerpt(rows[index]) });
          continue;
        }
        const key = pair[1].toLowerCase();
        if (key === "kind" && pair[2].trim() === "board") isBoard = true;
        else if (key === "kanban-plugin") isBoard = true;
        else if (key === "title") title = pair[2].trim().replace(/^["']|["']$/g, "") || null;
        if (!KNOWN_KEYS.has(key) || (key === "kind" && pair[2].trim() !== "board")) {
          loss.push({ line: index + 1, kind: "frontmatter_key", excerpt: key });
        }
      }
      start = end + 1;
    }
  }

  let column: NoteCopyColumn | null = null;
  let card: NoteCopyCard | null = null;
  let settings = false;
  /** An open fenced code block: its fence, and whether it is nested under
   *  a card (kept in the card's details) or top level (unsupported). */
  let fence: { char: string; length: number; inCard: boolean } | null = null;
  for (let index = start; index < rows.length; index++) {
    const row = rows[index];
    const lineNo = index + 1;
    if (settings) {
      lines.push("unsupported");
      if (row.trim().startsWith("%%")) settings = false;
      continue;
    }
    const fenceMark = /^(\s*)(`{3,}|~{3,})/.exec(row);
    if (fence) {
      if (fence.inCard && card) {
        card.details.push(row.replace(/\s+$/, ""));
        lines.push("continuation");
        if (row.trim()) loss.push({ line: lineNo, kind: "nested_content", excerpt: excerpt(row) });
      } else {
        lines.push("unsupported");
      }
      const closing = fenceMark && fenceMark[2][0] === fence.char && fenceMark[2].length >= fence.length && row.trim() === fenceMark[2];
      if (closing) fence = null;
      continue;
    }
    if (fenceMark && (fenceMark[1].length <= 3 || card)) {
      const inCard = card !== null && fenceMark[1].length > 0;
      fence = { char: fenceMark[2][0], length: fenceMark[2].length, inCard };
      if (inCard && card) {
        card.details.push(row.replace(/\s+$/, ""));
        lines.push("continuation");
        loss.push({ line: lineNo, kind: "nested_content", excerpt: excerpt(row) });
      } else {
        lines.push("unsupported");
        loss.push({ line: lineNo, kind: "code_block", excerpt: excerpt(row) });
        card = null;
      }
      continue;
    }
    if (/^%%\s*kanban:settings/.test(row.trim())) {
      lines.push("unsupported");
      loss.push({ line: lineNo, kind: "kanban_settings", excerpt: "kanban:settings" });
      settings = !/%%\s*$/.test(row.trim().slice(2));
      continue;
    }
    if (row.trim() === "") {
      lines.push("blank");
      continue;
    }
    const heading = columnTitle(row);
    if (heading !== null) {
      column = { index: columns.length, title: heading, line: lineNo, unchecked: 0, checked: 0 };
      columns.push(column);
      card = null;
      lines.push("column");
      continue;
    }
    const item = CARD.exec(row);
    if (item) {
      if (!column) {
        lines.push("unsupported");
        loss.push({ line: lineNo, kind: "card_before_column", excerpt: excerpt(row) });
        card = null;
        continue;
      }
      const done = item[1] !== " ";
      card = { index: cards.length, column: column.index, line: lineNo, text: item[2].trim(), done, details: [] };
      cards.push(card);
      if (done) column.checked += 1;
      else column.unchecked += 1;
      lines.push("card");
      if (hasEmbed(item[2])) loss.push({ line: lineNo, kind: "embedded_file", excerpt: excerpt(item[2]) });
      continue;
    }
    if (card && /^\s/.test(row)) {
      card.details.push(row.replace(/\s+$/, ""));
      lines.push("continuation");
      loss.push({ line: lineNo, kind: "nested_content", excerpt: excerpt(row) });
      if (hasEmbed(row)) loss.push({ line: lineNo, kind: "embedded_file", excerpt: excerpt(row) });
      continue;
    }
    lines.push("unsupported");
    loss.push({ line: lineNo, kind: "unsupported_text", excerpt: excerpt(row) });
    card = null;
  }
  return { isBoard, title, columns, cards, lines, loss };
}

/** A suggested state for a column's unchecked and checked cards. */
export function suggestColumnMapping(title: string): { unchecked: BoardStateCode; checked: BoardStateCode } {
  const name = title.toLowerCase();
  if (/cancel|dropped|won'?t|abandon/.test(name)) return { unchecked: "canceled", checked: "canceled" };
  if (/done|complete|finished|shipped|closed/.test(name)) return { unchecked: "done", checked: "done" };
  if (/progress|doing|wip|active|started|review/.test(name)) return { unchecked: "in_progress", checked: "done" };
  if (/backlog|later|someday|icebox|ideas?\b/.test(name)) return { unchecked: "backlog", checked: "done" };
  return { unchecked: "todo", checked: "done" };
}

/** A card's proposed title: its text, never shortened. */
export function proposedCardTitle(card: NoteCopyCard): { title: string; tooLong: boolean } {
  return { title: card.text, tooLong: card.text.length > BOARD_TITLE_MAX || card.text.length === 0 };
}

export interface NoteCopyPreviewRequest {
  sourceRootId: string;
  sourcePath: string;
  targetBoardId?: string;
}

export interface NoteCopyPreview {
  source: { rootId: string; path: string; digest: string; byteSize: number; title: string | null };
  target: { boardId: string; name: string; key: string } | null;
  /** Creating a board from this copy needs manager authority. */
  canCreateBoard: boolean;
  audience: {
    sourceReadMode: "open" | "restricted";
    /** Groups whose path grants cover the note, preselected for a
     *  restricted target. Never expanded into member grants. */
    coveringGroupIds: string[];
  };
  columns: Array<NoteCopyColumn & { suggested: { unchecked: BoardStateCode; checked: BoardStateCode } }>;
  cards: Array<NoteCopyCard & { proposedTitle: string; titleTooLong: boolean }>;
  lossReport: NoteLossItem[];
  lossReportDigest: string;
  counts: { lines: number; columns: number; cards: number; checked: number; lost: number };
}

/** Which state a source column's unchecked and checked cards go to. */
export interface NoteCopyMapping {
  column: number;
  unchecked: BoardStateCode;
  checked: BoardStateCode;
}

/** A selected card and its reviewed title. */
export interface NoteCopyCardSelection {
  index: number;
  title: string;
}

/** `POST /api/boards/:b/note-copy`: the reviewed preview, by value. */
export interface NoteCopyRequest {
  sourceRootId: string;
  sourcePath: string;
  sourceDigest: string;
  mappings: NoteCopyMapping[];
  cards: NoteCopyCardSelection[];
  lossReportDigest: string;
}

export interface NoteCopyResult {
  issueIds: string[];
  sourceDigest: string;
  copiedCount: number;
  /** The accepted loss report; null when a replay finds the note changed
   *  since the copy (the copy itself is unchanged). */
  lossReport: NoteLossItem[] | null;
}

/** A copied issue's description: the source card's text, checkbox and
 *  column, then any nested lines as written, so nothing is lost. */
export function noteCopyDescription(card: NoteCopyCard, columnTitle: string, sourcePath: string): string {
  const header = `Copied from note \`${sourcePath}\` · column “${columnTitle}” · ${card.done ? "[x] done" : "[ ] open"}`;
  return [header, "", card.text, ...(card.details.length ? ["", ...card.details] : [])].join("\n");
}
