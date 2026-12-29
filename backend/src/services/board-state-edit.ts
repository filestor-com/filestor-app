// A manager's edit of a board's states (docs/design/board-custom-states.md §
// States, § API): the rules `PUT /api/boards/:b/states` applies. Pure: the
// layout service validates the request before its write, then plans it
// against the board's current states inside the write.
import { BOARD_STATE_CODES, BOARD_STATE_ID_PATTERN, BOARD_STATE_NAME_MAX, BOARD_STATES_MAX, type BoardStateCode } from "@filestor/shared/boards";
import { BoardError } from "./board-errors";
import type { BoardStateRecord } from "./board-state-ports";

/** The request as the route passes it: shapes only, values unchecked. */
export interface ReplaceStatesInput {
  expectedRev: string;
  states: ReadonlyArray<{ id?: string; name: string; category: string }>;
  removals: ReadonlyArray<{ id: string; moveTo: string }>;
}

/** A validated request: names trimmed, IDs and categories well formed. */
export interface StatesEdit {
  expectedRev: bigint;
  /** In board order; a new state has `id: null`. */
  states: Array<{ id: string | null; name: string; category: BoardStateCode }>;
  removals: Array<{ id: string; moveTo: string }>;
}

/** What the write does, in board order. */
export interface StatesPlan {
  /** Every state the board keeps or gains, with its position. */
  states: BoardStateRecord[];
  /** Each removed state and the kept state its issues move to. */
  removals: Array<{ id: string; moveTo: BoardStateRecord }>;
  added: number;
  renamed: number;
}

function invalid(message: string): never {
  throw new BoardError("BOARD_INVALID_INPUT", message);
}

/** A layout `expectedRev`: a positive decimal revision. */
export function validLayoutRev(value: string): bigint {
  if (!/^[1-9]\d{0,18}$/.test(value)) invalid("Invalid expected revision");
  return BigInt(value);
}

function validId(value: unknown): string {
  if (typeof value !== "string" || !BOARD_STATE_ID_PATTERN.test(value)) invalid("Invalid state ID");
  return value as string;
}

function validName(value: string): string {
  const name = value.trim();
  if (/[\r\n]/.test(name)) invalid("A state name is one line");
  if (name.length < 1 || name.length > BOARD_STATE_NAME_MAX) invalid(`State names must be 1–${BOARD_STATE_NAME_MAX} characters`);
  return name;
}

function validCategory(value: string): BoardStateCode {
  if (!(BOARD_STATE_CODES as readonly string[]).includes(value)) invalid("Unknown state category");
  return value as BoardStateCode;
}

/**
 * The rules a request meets on its own: at most BOARD_STATES_MAX states,
 * names 1–32 characters and unique ignoring case, every category kept,
 * no state listed twice or both kept and removed, and every `moveTo` a kept
 * state. A new state has no ID yet, so it can't be a `moveTo`.
 */
export function validateStatesEdit(input: ReplaceStatesInput): StatesEdit {
  const expectedRev = validLayoutRev(input.expectedRev);
  if (input.states.length > BOARD_STATES_MAX) {
    throw new BoardError("BOARD_LIMIT", `A board has at most ${BOARD_STATES_MAX} states`);
  }
  const states = input.states.map((s) => ({
    id: s.id === undefined ? null : validId(s.id), name: validName(s.name), category: validCategory(s.category),
  }));
  const names = new Set(states.map((s) => s.name.toLowerCase()));
  if (names.size !== states.length) invalid("State names must be unique");
  const kept = states.flatMap((s) => (s.id === null ? [] : [s.id]));
  if (new Set(kept).size !== kept.length) invalid("A state is listed twice");
  const removals = input.removals.map((r) => ({ id: validId(r.id), moveTo: validId(r.moveTo) }));
  const removed = new Set(removals.map((r) => r.id));
  if (removed.size !== removals.length) invalid("A state is removed twice");
  if (kept.some((id) => removed.has(id))) invalid("A state is both kept and removed");
  if (removals.some((r) => !kept.includes(r.moveTo))) invalid("Issues can only move to a kept state");
  const categories = new Set(states.map((s) => s.category));
  if (BOARD_STATE_CODES.some((code) => !categories.has(code))) throw new BoardError("BOARD_STATE_CATEGORY_EMPTY");
  return { expectedRev, states, removals };
}

/**
 * The edit against the board's states: a kept state exists and keeps its
 * category, every current state is kept or removed (a removed one must
 * exist), and new states get `newId()`. Positions follow the list.
 */
export function planStatesEdit(current: readonly BoardStateRecord[], edit: StatesEdit, newId: () => string): StatesPlan {
  const byId = new Map(current.map((s) => [s.id, s]));
  const states: BoardStateRecord[] = edit.states.map((s, position) => {
    if (s.id === null) return { id: newId(), name: s.name, category: s.category, position };
    const found = byId.get(s.id);
    if (!found) invalid("Unknown state");
    if (found.category !== s.category) invalid("A state's category can't change; add a state and remove this one");
    return { id: s.id, name: s.name, category: s.category, position };
  });
  if (edit.removals.some((r) => !byId.has(r.id))) invalid("Unknown state");
  const listed = new Set([...edit.states.flatMap((s) => (s.id === null ? [] : [s.id])), ...edit.removals.map((r) => r.id)]);
  if (current.some((s) => !listed.has(s.id))) invalid("Every state is kept or removed");
  const keptById = new Map(states.map((s) => [s.id, s]));
  return {
    states,
    removals: edit.removals.map((r) => ({ id: r.id, moveTo: keptById.get(r.moveTo)! })),
    added: edit.states.filter((s) => s.id === null).length,
    renamed: edit.states.filter((s) => s.id !== null && byId.get(s.id)!.name !== s.name).length,
  };
}
