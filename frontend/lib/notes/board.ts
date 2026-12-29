// Pure parse/serialize for a Kanban board stored as a Markdown note (the
// Obsidian-Kanban convention): a `## Heading` is a column and each top-level
// `- [ ] text` / `- [x] text` is a card. A leading YAML frontmatter block is
// preserved verbatim. `serializeBoard(parseBoard(md))` is stable for boards in
// this canonical shape, so the BoardView can round-trip its own writes.

import { splitFrontmatter } from "./frontmatter";

export interface BoardCard {
  text: string;
  done: boolean;
}

export interface BoardColumn {
  title: string;
  cards: BoardCard[];
}

export interface Board {
  /** Inner YAML of the frontmatter block (no `---` fences); "" when absent. */
  frontmatter: string;
  columns: BoardColumn[];
}

const COLUMN_RE = /^##\s+(.*\S)\s*$/;
const CARD_RE = /^\s*-\s+\[([ xX])\]\s+(.*)$/;

export function parseBoard(text: string): Board {
  const { frontmatter, body } = splitFrontmatter(text);
  const columns: BoardColumn[] = [];
  let current: BoardColumn | null = null;
  for (const line of body.split("\n")) {
    const col = COLUMN_RE.exec(line);
    if (col) {
      current = { title: col[1], cards: [] };
      columns.push(current);
      continue;
    }
    const card = CARD_RE.exec(line);
    if (card && current) {
      current.cards.push({ done: card[1] !== " ", text: card[2].trim() });
    }
    // Any other line (blank, prose, nested list) is intentionally dropped — the
    // board is edited through the view, which only ever emits canonical lines.
  }
  return { frontmatter, columns };
}

export function serializeBoard(board: Board): string {
  const parts: string[] = [];
  const fm = board.frontmatter.replace(/\n+$/, "");
  if (fm) parts.push(`---\n${fm}\n---\n`);
  parts.push(
    board.columns
      .map((col) => {
        const cards = col.cards.map((c) => `- [${c.done ? "x" : " "}] ${c.text}`);
        return [`## ${col.title}`, ...cards].join("\n");
      })
      .join("\n\n"),
  );
  return `${parts.join("\n").replace(/\n+$/, "")}\n`;
}

/**
 * Move a card between (or within) columns, returning new column arrays. Pure +
 * generic over the card shape so both the markdown model and the id-augmented
 * view model can use it. `to.idx === null` appends to the destination column.
 * When moving a card further down within the same column, the target index is
 * decremented to account for the card already removed above it.
 *
 * Cards are treated as immutable values — they're relocated by reference, never
 * deep-copied (so a `{...card}`-style edit elsewhere is required to change one).
 * Out-of-range or negative indices (and unknown columns) no-op, returning the
 * input array unchanged so a stray drag coordinate can't corrupt state.
 */
export function moveCardInColumns<C, Col extends { cards: C[] }>(
  columns: Col[],
  from: { col: number; idx: number },
  to: { col: number; idx: number | null },
): Col[] {
  if (from.idx < 0 || (to.idx !== null && to.idx < 0)) return columns;
  const next = columns.map((c) => ({ ...c, cards: [...c.cards] }));
  const source = next[from.col];
  const dest = next[to.col];
  if (!source || !dest) return columns;
  const [card] = source.cards.splice(from.idx, 1);
  if (card === undefined) return columns;
  let target = to.idx;
  if (to.col === from.col && target !== null && from.idx < target) target -= 1;
  dest.cards.splice(target ?? dest.cards.length, 0, card);
  return next;
}

/**
 * Reorder columns by moving the one at `from` to the slot of the column at
 * `to`. After removing the dragged column the remaining indices shift, so
 * inserting at `to` lands the column *after* the target when dragging right
 * (from < to) and *before* it when dragging left (from > to) — the intuitive
 * "drop onto a column to take its place" behavior. Out-of-range indices and a
 * no-op (`from === to`) return the input unchanged so a stray drop can't
 * corrupt state. Generic over the column shape so the view model can reuse it.
 */
export function moveColumn<T>(columns: T[], from: number, to: number): T[] {
  if (from < 0 || from >= columns.length || to < 0 || to >= columns.length || from === to) {
    return columns;
  }
  const next = [...columns];
  const [col] = next.splice(from, 1);
  next.splice(to, 0, col);
  return next;
}

/** True iff the note's frontmatter marks it as a board (Filestor `kind: board`
 *  or an Obsidian `kanban-plugin:` key). */
export function isBoardNote(text: string): boolean {
  const { frontmatter } = splitFrontmatter(text);
  if (!frontmatter) return false;
  return /^\s*kind\s*:\s*board\s*$/im.test(frontmatter) || /^\s*kanban-plugin\s*:/im.test(frontmatter);
}

/** A starter board with the conventional three empty columns. */
export function emptyBoard(title?: string): string {
  const fmLines = ["kind: board"];
  const clean = title?.trim();
  if (clean && !/[\n"]/.test(clean)) fmLines.push(`title: ${clean}`);
  return serializeBoard({
    frontmatter: fmLines.join("\n"),
    columns: [
      { title: "Todo", cards: [] },
      { title: "In Progress", cards: [] },
      { title: "Done", cards: [] },
    ],
  });
}
