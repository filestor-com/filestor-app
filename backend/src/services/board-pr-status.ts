// Status follows a linked pull request (docs/design/board-github-pr-links.md,
// L3): opened (draft or ready) moves the issue to In progress, merged to
// Done. Pure: the consumer reads the facts and applies the answer. Every
// decision compares categories; the consumer moves the issue into the first
// state of the answer's category (docs/design/board-custom-states.md).
import type { BoardStateCode } from "@filestor/shared/boards";
import type { PullRequestMove, PullRequestMoveFacts } from "./board-github-ports";

const ORDER: Record<string, number> = { backlog: 0, todo: 1, in_progress: 2, done: 3 };
const MOVE_ORDER: Record<PullRequestMove | "none", number> = { none: 0, in_progress: 1, done: 2 };

export interface PullRequestEvent {
  state: "draft" | "open" | "merged" | "closed";
  createdAt: Date;
  mergedAt: Date | null;
}

/** The move this pull request asks for, with GitHub's time for it. */
export function requestedMove(pr: PullRequestEvent): { move: PullRequestMove; at: Date } | null {
  if (pr.state === "merged") return pr.mergedAt ? { move: "done", at: pr.mergedAt } : null;
  if (pr.state === "open" || pr.state === "draft") return { move: "in_progress", at: pr.createdAt };
  // Closed without merging: no change.
  return null;
}

/**
 * Whether to move the issue, and whether to record the move as made:
 * - each link makes each move once (`applied`), so a redelivered or
 *   reconciled event never repeats one;
 * - an event no later than a person's last state change is ignored, so
 *   your own move always wins, however late a delivery arrives;
 * - an issue only moves forward, never out of Done or Canceled, and an
 *   archived issue doesn't move.
 * `record` without `state` marks a move that's already true (the issue is
 * there or further), so it isn't reconsidered.
 */
export function pullRequestMove(facts: PullRequestMoveFacts, request: { move: PullRequestMove; at: Date }):
  { state: BoardStateCode | null; record: boolean } {
  if (MOVE_ORDER[facts.applied] >= MOVE_ORDER[request.move]) return { state: null, record: false };
  if (facts.humanStateChangedAt !== null && request.at.getTime() <= Date.parse(facts.humanStateChangedAt)) return { state: null, record: false };
  if (facts.archived || facts.state === "canceled") return { state: null, record: false };
  const target: BoardStateCode = request.move === "done" ? "done" : "in_progress";
  if ((ORDER[facts.state] ?? 0) >= ORDER[target]!) return { state: null, record: true };
  return { state: target, record: true };
}
