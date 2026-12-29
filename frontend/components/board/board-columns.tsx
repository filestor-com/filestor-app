"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { BoardIssue } from "@filestor/shared/boards";
import type { BoardListFilters } from "@/lib/board/filters";
import type { MoveTarget } from "@/lib/board/move";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Select } from "@/components/ui/select";
import { TopScrollbar } from "@/components/ui/top-scrollbar";
import { cardMoveButtonId } from "./board-card";
import { BoardColumn } from "./board-column";
import type { BoardLayoutModel } from "./use-board-layout";
import { useBoardMove } from "./use-board-move";

/**
 * The board layout (docs/design/board-native-ui.md § Commands;
 * docs/design/board-custom-states.md): the board's states in board order,
 * each its own column keyed by state ID; a Status filter that hides
 * columns says so with Show all states. From 768 px every column is the
 * same fixed width on every screen and the row scrolls sideways when they
 * don't fit (FIX-29), with its scrollbar above the columns (FIX-30); below
 * 768 px one column shows at a time, chosen with Column. Drag and the Move
 * menu share one move command; its outcome is announced and a refused move
 * offers Refresh.
 */
export function BoardColumns({ boardId, layout, filters, canWrite, hrefFor, onAddIssue, onShowAllStates, focusIssue = null }: {
  boardId: string;
  /** The board's states. */
  layout: BoardLayoutModel;
  /** A created issue this layout shows, to focus once (its column first,
   *  below 768 px). */
  focusIssue?: Pick<BoardIssue, "id" | "stateId"> | null;
  filters: BoardListFilters;
  canWrite: boolean;
  hrefFor: (issue: BoardIssue) => string;
  /** Create issue in a column: its state's ID. */
  onAddIssue: (stateId: string) => void;
  onShowAllStates: () => void;
}) {
  const states = useMemo(() => layout.states ?? [], [layout.states]);
  const visible = useMemo(
    () => (filters.stateIds.length > 0 ? states.filter((state) => filters.stateIds.includes(state.id)) : states),
    [filters.stateIds, states],
  );
  const moves = useBoardMove(boardId, filters, visible);
  const [dragged, setDragged] = useState<BoardIssue | null>(null);
  const [narrowState, setNarrowState] = useState<string | null>(null);
  const [focusAfterMove, setFocusAfterMove] = useState<string | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const shownNarrow = visible.some((state) => state.id === narrowState) ? narrowState : visible[0]?.id ?? null;
  const isVisible = (stateId: string) => visible.some((state) => state.id === stateId);

  const move = (issue: BoardIssue, target: MoveTarget) => {
    moves.move(issue, target);
    // Below 768 px only one column shows: follow the card to its new state
    // so keyboard focus can land on it.
    if (isVisible(target.state.id)) setNarrowState(target.state.id);
    setFocusAfterMove(issue.id);
  };
  const focusId = focusIssue?.id ?? null;
  const focusState = focusIssue?.stateId ?? null;
  useEffect(() => {
    if (!focusId || !focusState) return;
    if (isVisible(focusState)) setNarrowState(focusState);
    setFocusAfterMove(focusId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per created issue
  }, [focusId, focusState]);
  // Keyboard moves keep focus on the moved card's Move button once it is
  // drawn in its new place (after the menu has closed).
  useEffect(() => {
    if (!focusAfterMove) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(cardMoveButtonId(focusAfterMove))?.focus();
      setFocusAfterMove(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusAfterMove]);

  if (layout.status === "loading") return <p role="status" className="text-control text-text-muted">Loading columns…</p>;
  if (layout.status === "error") {
    return <ErrorBanner>The board&apos;s columns couldn&apos;t be loaded. <Button size="sm" onClick={layout.retry}>Retry</Button></ErrorBanner>;
  }

  const status = moves.status === "checking" ? `Checking whether ${moves.pendingKey} moved…`
    : moves.status === "unknown" ? `We couldn't confirm whether ${moves.pendingKey} moved.`
    : moves.outcome?.message ?? "";
  const hidden = states.filter((state) => !isVisible(state.id));

  return (
    <div className="flex flex-col gap-3">
      {filters.stateIds.length > 0 && (
        <ErrorBanner tone="info">
          Status filter on: {hidden.length > 0 ? hidden.map((state) => state.name).join(", ") : "no columns"} hidden.{" "}
          <Button size="sm" onClick={onShowAllStates}>Show all states</Button>
        </ErrorBanner>
      )}
      <div role="status" aria-live="polite" className="min-h-0 text-control text-text-secondary empty:hidden">
        {status}
        {(moves.status === "unknown" || moves.outcome?.kind === "notMoved") && (
          <span className="ml-2 inline-flex gap-2">
            {moves.status === "unknown" && <Button size="sm" onClick={moves.checkAgain}>Check again</Button>}
            <Button size="sm" onClick={moves.refresh}>Refresh</Button>
          </span>
        )}
      </div>
      {shownNarrow !== null && (
        <div className="md:hidden">
          <Select label="Column" value={shownNarrow} onChange={(event) => setNarrowState(event.target.value)} className="w-full">
            {visible.map((state) => <option key={state.id} value={state.id}>{state.name}</option>)}
          </Select>
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <TopScrollbar target={rowRef} className="max-md:hidden" />
        <div ref={rowRef} className="flex min-w-0 items-start gap-3 overflow-x-auto overscroll-x-contain pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {visible.map((state) => (
            <BoardColumn
              key={state.id}
              boardId={boardId}
              state={state}
              states={states}
              filters={filters}
              canWrite={canWrite}
              movable={canWrite && moves.canMove}
              dragged={dragged}
              hrefFor={hrefFor}
              onDragStart={setDragged}
              onDragEnd={() => setDragged(null)}
              onMove={move}
              onAddIssue={onAddIssue}
              className={state.id === shownNarrow ? undefined : "max-md:hidden"}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
