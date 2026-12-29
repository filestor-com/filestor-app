// Ports for a board's states and layout (docs/design/board-custom-states.md).
// The states live in the board's file; the SQLite adapters in
// db/repositories/board-sqlite/ implement these.
import type { BoardDefaultViewFilters, BoardSort, BoardStateCode } from "@filestor/shared/boards";

/** A board state: one column, in one of the five categories. */
export interface BoardStateRecord {
  id: string;
  name: string;
  category: BoardStateCode;
  position: number;
}

/** A board's default view (docs/design/board-custom-states.md § Default
 *  view): its sort and the filters that are on. */
export interface BoardDefaultViewRecord {
  sort: BoardSort;
  filters: BoardDefaultViewFilters;
}

/** The board's states inside a write. */
export interface BoardStateRepository {
  /** Every state, in board order (position, then ID). Every category has at
   *  least one. */
  listStates(organizationId: string, boardId: string): Promise<BoardStateRecord[]>;
  /** `layout_rev`. */
  layoutRev(organizationId: string, boardId: string): Promise<bigint>;
  /** Updates the kept states and inserts the new ones, with their names and
   *  positions; a state's category never changes. */
  saveStates(organizationId: string, boardId: string, states: readonly BoardStateRecord[]): Promise<void>;
  /** Deletes states that hold no issues (the caller has moved them). */
  deleteStates(organizationId: string, boardId: string, ids: readonly string[]): Promise<void>;
  /** Advances `layout_rev` by one. */
  advanceLayoutRev(organizationId: string, boardId: string): Promise<void>;
  /** The default view as last saved, or null when none is (or the stored
   *  value isn't readable JSON). Unvalidated: the service checks it. */
  storedDefaultView(organizationId: string, boardId: string): Promise<unknown>;
  /** Saves the default view, replacing any earlier one. */
  saveDefaultView(organizationId: string, boardId: string, view: BoardDefaultViewRecord): Promise<void>;
}

export interface BoardLayoutRecord {
  /** `layout_rev`: advances with every layout edit. */
  rev: bigint;
  /** In board order; `issueCount` counts archived issues too. */
  states: Array<BoardStateRecord & { issueCount: number }>;
  /** The default view as last saved, or null: see `storedDefaultView`. */
  storedDefaultView: unknown;
}

/** The board's layout, read outside a write. */
export interface BoardLayoutReader {
  readLayout(organizationId: string, boardId: string): Promise<BoardLayoutRecord>;
}
