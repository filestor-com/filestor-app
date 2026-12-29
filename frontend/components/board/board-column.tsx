"use client";

import { useId, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import type { BoardIssue } from "@filestor/shared/boards";
import type { BoardListFilters } from "@/lib/board/filters";
import { dropTarget, type LoadedColumn, type MoveTarget } from "@/lib/board/move";
import type { BoardColumnState } from "@/lib/board/states";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/styles";
import { BoardCard } from "./board-card";
import { useCardLinks } from "@/components/issues/use-lineage";
import { useBoardColumn } from "./use-board-column";

/**
 * One board state's column: heading with the state's name and authorized
 * count, Add issue for writers, its cards in board order with Load more,
 * and an end zone that accepts a dragged card.
 */
export function BoardColumn({ boardId, state, states, filters, canWrite, movable, dragged, hrefFor, onDragStart, onDragEnd, onMove, onAddIssue, className }: {
  boardId: string;
  state: BoardColumnState;
  /** Every state of the board, in board order: the cards' Move menu. */
  states: readonly BoardColumnState[];
  filters: BoardListFilters;
  canWrite: boolean;
  movable: boolean;
  dragged: BoardIssue | null;
  hrefFor: (issue: BoardIssue) => string;
  onDragStart: (issue: BoardIssue) => void;
  onDragEnd: () => void;
  onMove: (issue: BoardIssue, target: MoveTarget) => void;
  onAddIssue: (stateId: string) => void;
  className?: string;
}) {
  const column = useBoardColumn(boardId, state.id, filters);
  const linked = useCardLinks(boardId, column.items);
  const headingId = useId();
  const [hover, setHover] = useState<string | null>(null);
  const manualOrder = filters.sort === "rank";
  const loaded: LoadedColumn = useMemo(() => ({ state, items: column.items, complete: column.complete }), [state, column.items, column.complete]);
  // Move up/down step over active cards only: an archived card (shown with
  // archived=true) can't move or anchor a move.
  const orderable: LoadedColumn = useMemo(() => ({ ...loaded, items: loaded.items.filter((item) => item.archivedAt === null) }), [loaded]);
  const drop = (before: BoardIssue | null) => {
    setHover(null);
    if (!dragged) return;
    const target = dropTarget(state, before, dragged, manualOrder);
    if (target) onMove(dragged, target);
    onDragEnd();
  };
  const drag = canWrite ? {
    onDragStart,
    onDragEnd: () => { setHover(null); onDragEnd(); },
    // Between cards only in board order; across columns at the end otherwise.
    // Archived cards are read-only and never an ordering anchor.
    canDropBefore: (issue: BoardIssue) => dragged !== null && manualOrder && issue.id !== dragged.id && issue.archivedAt === null,
    onDropBefore: (issue: BoardIssue) => drop(issue),
  } : null;

  return (
    <section aria-labelledby={headingId} className={cx("flex w-72 shrink-0 flex-col gap-2 rounded-[var(--radius-panel)] bg-bg-secondary p-2 max-md:w-full", className)}>
      <div className="flex items-center gap-2 px-1">
        <h2 id={headingId} className="flex-1 text-control font-medium text-text-primary">
          {state.name} <span className="text-text-muted">({column.total ?? "…"})</span>
        </h2>
        {canWrite && (
          <Button size="sm" variant="ghost" aria-label={`Add issue to ${state.name}`} onClick={() => onAddIssue(state.id)}>
            <Plus size={14} aria-hidden="true" /> Add issue
          </Button>
        )}
      </div>
      {column.status === "loading" && <p className="px-1 text-meta text-text-muted">Loading…</p>}
      {column.status === "error" && (
        <p className="px-1 text-meta text-text-muted">Couldn&apos;t load. <Button size="sm" variant="ghost" onClick={column.retry}>Retry</Button></p>
      )}
      {column.status === "ready" && column.items.length === 0 && !dragged && <p className="px-1 text-meta text-text-muted">No issues</p>}
      <ul className="flex flex-col gap-2">
        {column.items.map((issue) => (
          <BoardCard key={issue.id} issue={issue} href={hrefFor(issue)} column={orderable} states={states} canWrite={canWrite} movable={movable && issue.archivedAt === null} manualOrder={manualOrder}
            ticketKeys={linked.get(issue.id)}
            dropIndicator={hover === issue.id} drag={drag} onMove={(target) => onMove(issue, target)} onDropHover={setHover} />
        ))}
      </ul>
      {column.hasMore && (
        <Button size="sm" onClick={column.loadMore} disabled={column.loadingMore}>{column.loadingMore ? "Loading…" : "Load more"}</Button>
      )}
      {dragged && canWrite && (
        <div
          onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setHover("end"); }}
          onDragLeave={() => setHover(null)}
          onDrop={(event) => { event.preventDefault(); drop(null); }}
          className={cx("rounded-[var(--radius-button)] border border-dashed border-border p-3 text-center text-meta text-text-muted", hover === "end" && "border-accent text-text-primary")}
        >
          Move to the end of {state.name}
        </div>
      )}
    </section>
  );
}
