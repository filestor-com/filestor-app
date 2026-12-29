"use client";

import type { DragEvent } from "react";
import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import type { BoardIssue } from "@filestor/shared/boards";
import { BOARD_PRIORITY_LABELS } from "@/lib/board/filters";
import { moveDownTarget, moveUpTarget, type LoadedColumn, type MoveTarget } from "@/lib/board/move";
import type { BoardColumnState } from "@/lib/board/states";
import { cardWorkLine } from "@/lib/board/work";
import { pullRequestRollupText } from "@/lib/board/pull-requests";
import { Badge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { cx, focusRing } from "@/components/ui/styles";

export function cardMoveButtonId(issueId: string): string {
  return `board-card-move-${issueId}`;
}

export interface CardDragHandlers {
  onDragStart(issue: BoardIssue): void;
  onDragEnd(): void;
  /** Whether a drop before this card is allowed for the dragged issue. */
  canDropBefore(issue: BoardIssue): boolean;
  onDropBefore(issue: BoardIssue): void;
}

/**
 * A card in the board layout: key, title, priority and assignee, and the
 * Move menu that does what dragging does (docs/design/board-native-ui.md §
 * Commands): up or down past the next visible card, or to the end of any
 * of the board's states. Manual order is off while sorted by Updated.
 */
export function BoardCard({ issue, ticketKeys, href, column, states, canWrite, movable, manualOrder, dropIndicator, drag, onMove, onDropHover }: {
  ticketKeys?: string[];
  issue: BoardIssue;
  href: string;
  column: LoadedColumn;
  /** The board's states in board order. */
  states: readonly BoardColumnState[];
  /** Writers on an active board: the Move menu is shown. */
  canWrite: boolean;
  /** No move is unresolved: its items and dragging are enabled. The menu
   *  button stays mounted meanwhile, so keyboard focus is kept. */
  movable: boolean;
  manualOrder: boolean;
  dropIndicator: boolean;
  drag: CardDragHandlers | null;
  onMove: (target: MoveTarget) => void;
  onDropHover: (issueId: string | null) => void;
}) {
  const up = manualOrder && movable ? moveUpTarget(column, issue.id) : null;
  const down = manualOrder && movable ? moveDownTarget(column, issue.id) : null;
  const dragOver = (event: DragEvent) => {
    if (!drag?.canDropBefore(issue)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    onDropHover(issue.id);
  };
  const assignee = issue.assignee?.name ?? (issue.assigneeUnavailable ? "Assignee can't edit" : "Unassigned");
  const workLine = cardWorkLine(issue);

  return (
    <li
      draggable={drag !== null && movable}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", issue.key);
        drag?.onDragStart(issue);
      }}
      onDragEnd={() => drag?.onDragEnd()}
      onDragOver={dragOver}
      onDragLeave={() => onDropHover(null)}
      onDrop={(event) => {
        if (!drag?.canDropBefore(issue)) return;
        event.preventDefault();
        drag.onDropBefore(issue);
      }}
      aria-label={`${issue.key} ${issue.title}`}
      className={cx(
        "flex min-w-0 flex-col gap-1 rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary p-3",
        drag !== null && movable && "cursor-grab",
        dropIndicator && "border-t-2 border-t-accent",
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <span className="text-meta font-medium text-text-muted">{issue.key}</span>
        <span className="flex-1" />
        {canWrite && (
          <Menu align="end" trigger={<IconButton id={cardMoveButtonId(issue.id)} aria-label={`Move ${issue.key}`} size="sm" icon={<MoreHorizontal size={14} />} />}>
            <MenuItem disabled={!up} onSelect={() => up && onMove(up)}>Move up</MenuItem>
            <MenuItem disabled={!down} onSelect={() => down && onMove(down)}>Move down</MenuItem>
            <MenuSeparator />
            {states.map((state) => (
              <MenuItem key={state.id} disabled={!movable || (state.id === issue.stateId && !manualOrder)} onSelect={() => onMove({ state, beforeIssueId: null })}>
                {state.id === issue.stateId ? `End of ${state.name}` : `Move to ${state.name}`}
              </MenuItem>
            ))}
          </Menu>
        )}
      </div>
      <Link href={href} draggable={false} className={cx("rounded text-control text-text-primary hover:underline [overflow-wrap:anywhere]", focusRing)}>{issue.title}</Link>
      <p className="text-meta text-text-muted">{BOARD_PRIORITY_LABELS[issue.priority]} · {assignee}</p>
      {/* A separate line: the last worker may differ from the assignee. */}
      {workLine && <p className="text-meta text-text-muted">{workLine}</p>}
      {!!ticketKeys?.length && <p className="break-all font-mono text-meta text-accent">{ticketKeys.join(" · ")}</p>}
      <PullRequestLine issue={issue} />
      {(issue.openQuestion || issue.archivedAt) && (
        <p className="flex flex-wrap gap-1">
          {issue.openQuestion && <Badge tone="warning">Needs input</Badge>}
          {issue.archivedAt && <Badge>Archived</Badge>}
        </p>
      )}
    </li>
  );
}

/** A board issue's linked pull requests in one line (board-work-tracking.md
 *  § 6, PRLINK L2), e.g. “3 PRs · 1 merged, 1 open, 1 draft · 1 failing”. */
export function PullRequestLine({ issue }: { issue: BoardIssue }) {
  const rollup = issue.pullRequests;
  if (!rollup || rollup.total === 0) return null;
  return (
    <p className="text-meta text-text-muted">
      {pullRequestRollupText(rollup)}
      {rollup.failingChecks > 0 && <> · <span className="text-danger">{rollup.failingChecks} failing</span></>}
    </p>
  );
}
