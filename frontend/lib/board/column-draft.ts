// A manager's draft of a board's columns (docs/design/board-custom-states.md
// § States, § Board settings): pure rules for adding, renaming, reordering
// and removing states before Save, and the `PUT states` body the draft
// becomes. The server applies the same rules; the draft keeps a manager
// from sending an edit it would refuse.
import {
  BOARD_STATE_CODES, BOARD_STATE_LABELS, BOARD_STATE_NAME_MAX, BOARD_STATES_MAX,
  type BoardLayout, type BoardStateCode, type ReplaceBoardStatesRequest,
} from "@filestor/shared/boards";

/** One column in the draft. A new one has no `id` until it is saved. */
export interface DraftColumn {
  /** Stable within the draft: the state's ID, or a local key for a new one. */
  key: string;
  id: string | null;
  name: string;
  category: BoardStateCode;
  /** Issues it holds now (archived included); 0 for a new one. */
  issueCount: number;
}

/** A saved column the draft removes, and the kept column its issues move to. */
export interface DraftRemoval {
  id: string;
  name: string;
  issueCount: number;
  moveTo: string;
}

export interface ColumnDraft {
  /** The layout revision the draft was started from. */
  rev: string;
  columns: DraftColumn[];
  removals: DraftRemoval[];
  /** Counter for new columns' local keys. */
  added: number;
}

export function draftFrom(layout: BoardLayout): ColumnDraft {
  return {
    rev: layout.rev,
    columns: layout.states.map((s) => ({ key: s.id, id: s.id, name: s.name, category: s.category, issueCount: s.issueCount })),
    removals: [],
    added: 0,
  };
}

/** Why a name can't be used, or null. Names are trimmed, 1–32 characters
 *  and unique on the board ignoring case. */
export function nameProblem(draft: ColumnDraft, name: string, exceptKey: string | null = null): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "Enter a name.";
  if (trimmed.length > BOARD_STATE_NAME_MAX) return `Use at most ${BOARD_STATE_NAME_MAX} characters.`;
  const lower = trimmed.toLowerCase();
  if (draft.columns.some((c) => c.key !== exceptKey && c.name.toLowerCase() === lower)) return "Another column has this name.";
  return null;
}

/** Why no column can be added, or null. */
export function addProblem(draft: ColumnDraft): string | null {
  return draft.columns.length >= BOARD_STATES_MAX ? `A board has at most ${BOARD_STATES_MAX} columns.` : null;
}

/** A new column goes after the last column of its category. */
export function addColumn(draft: ColumnDraft, name: string, category: BoardStateCode): ColumnDraft {
  const added = draft.added + 1;
  const column: DraftColumn = { key: `new-${added}`, id: null, name: name.trim(), category, issueCount: 0 };
  const last = draft.columns.map((c) => c.category).lastIndexOf(category);
  const at = last === -1 ? draft.columns.length : last + 1;
  return { ...draft, added, columns: [...draft.columns.slice(0, at), column, ...draft.columns.slice(at)] };
}

export function renameColumn(draft: ColumnDraft, key: string, name: string): ColumnDraft {
  return { ...draft, columns: draft.columns.map((c) => (c.key === key ? { ...c, name: name.trim() } : c)) };
}

/** Moves a column one place up (-1) or down (+1); at an end it stays. */
export function moveColumn(draft: ColumnDraft, key: string, by: -1 | 1): ColumnDraft {
  const from = draft.columns.findIndex((c) => c.key === key);
  const to = from + by;
  if (from === -1 || to < 0 || to >= draft.columns.length) return draft;
  const columns = [...draft.columns];
  [columns[from], columns[to]] = [columns[to]!, columns[from]!];
  return { ...draft, columns };
}

/** Issues that would be in the column once the draft is saved: its own and
 *  those of the removals moving into it. */
export function draftIssueCount(draft: ColumnDraft, key: string): number {
  const column = draft.columns.find((c) => c.key === key);
  if (!column) return 0;
  return column.issueCount + draft.removals.filter((r) => r.moveTo === column.id).reduce((sum, r) => sum + r.issueCount, 0);
}

/** The saved columns a removed column's issues can move to: the kept ones
 *  other than itself (a new column has no ID until it is saved). */
export function destinations(draft: ColumnDraft, key: string): DraftColumn[] {
  return draft.columns.filter((c) => c.key !== key && c.id !== null);
}

/** Why a column can't be removed, or null: every category keeps one, and
 *  a saved column needs a saved column to take its issues. */
export function removeProblem(draft: ColumnDraft, key: string): string | null {
  const column = draft.columns.find((c) => c.key === key);
  if (!column) return null;
  if (!draft.columns.some((c) => c.key !== key && c.category === column.category)) {
    return `The only ${BOARD_STATE_LABELS[column.category]} column can't be removed. Every category keeps at least one column.`;
  }
  if (column.id !== null && destinations(draft, key).length === 0) return "Save the new columns before removing this one.";
  return null;
}

/** Whether removing the column asks where its issues go. */
export function needsDestination(draft: ColumnDraft, key: string): boolean {
  const column = draft.columns.find((c) => c.key === key);
  return column !== undefined && column.id !== null && draftIssueCount(draft, key) > 0;
}

/**
 * Removes a column. A new one just leaves the draft. A saved one becomes a
 * removal whose issues move to `moveTo` (for an empty one, the first saved
 * column of its category, else the first saved column); removals that were
 * moving into it move on to the same place.
 */
export function removeColumn(draft: ColumnDraft, key: string, moveTo?: string): ColumnDraft {
  const column = draft.columns.find((c) => c.key === key);
  if (!column || removeProblem(draft, key)) return draft;
  const columns = draft.columns.filter((c) => c.key !== key);
  if (column.id === null) return { ...draft, columns };
  const options = destinations(draft, key);
  const target = (moveTo !== undefined ? options.find((c) => c.id === moveTo) : undefined)
    ?? options.find((c) => c.category === column.category) ?? options[0]!;
  const removals = draft.removals.map((r) => (r.moveTo === column.id ? { ...r, moveTo: target.id! } : r));
  return { ...draft, columns, removals: [...removals, { id: column.id, name: column.name, issueCount: column.issueCount, moveTo: target.id! }] };
}

/** Whether the draft differs from the layout it was started from. */
export function isDirty(draft: ColumnDraft, layout: BoardLayout): boolean {
  if (draft.removals.length > 0 || draft.columns.length !== layout.states.length) return true;
  return draft.columns.some((c, i) => {
    const s = layout.states[i]!;
    return c.id !== s.id || c.name !== s.name;
  });
}

/** The `PUT states` body for the draft. */
export function toRequest(draft: ColumnDraft): ReplaceBoardStatesRequest {
  return {
    expectedRev: draft.rev,
    states: draft.columns.map((c) => (c.id === null ? { name: c.name, category: c.category } : { id: c.id, name: c.name, category: c.category })),
    removals: draft.removals.map((r) => ({ id: r.id, moveTo: r.moveTo })),
  };
}

/** The categories, in the order the Add column picker lists them. */
export const COLUMN_CATEGORIES: ReadonlyArray<{ value: BoardStateCode; label: string }> =
  BOARD_STATE_CODES.map((code) => ({ value: code, label: BOARD_STATE_LABELS[code] }));
