"use client";

import { useState } from "react";
import { createDestination, type BoardColumnState } from "@/lib/board/states";

export interface CreateIssueStateModel {
  /** The state the issue is created in; null leaves it to the server. */
  readonly stateId: string | null;
  choose(stateId: string): void;
}

/**
 * Create issue's Status (docs/design/board-custom-states.md): starts in the
 * column it was opened from, else the board's first Todo state; a chosen
 * state a manager has since removed falls back to the first Todo state.
 */
export function useCreateIssueState(states: readonly BoardColumnState[] | null, initialStateId: string | null): CreateIssueStateModel {
  const [chosen, choose] = useState<string | null>(initialStateId);
  return { stateId: createDestination(states, chosen), choose };
}
