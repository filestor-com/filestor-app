"use client";

import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import type { BoardLayoutModel } from "./use-board-layout";

/** A failed read of the board's states, with Retry: until it loads, Status
 *  can't be changed (Codex review on #846). */
export function BoardStatesError({ layout }: { layout: BoardLayoutModel }) {
  if (layout.status !== "error") return null;
  return (
    <ErrorBanner>
      The board&apos;s states couldn&apos;t be loaded, so Status can&apos;t be changed. <Button size="sm" onClick={layout.retry}>Retry</Button>
    </ErrorBanner>
  );
}
