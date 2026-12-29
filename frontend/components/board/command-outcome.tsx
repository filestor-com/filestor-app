"use client";

import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import type { CommandStatus } from "./use-idempotent-command";

/** The lost-response states of a create (docs/design/board-native-ui.md):
 *  checking while the same request is resent, then unknown with Check
 *  again. Never shown as a failure, and the draft stays. */
export function CommandOutcome({ status, subject, onCheckAgain }: { status: CommandStatus; subject: string; onCheckAgain: () => void }) {
  if (status === "checking") {
    return <p role="status" className="text-meta text-text-muted">Checking whether your {subject} was saved…</p>;
  }
  if (status !== "unknown") return null;
  return (
    <ErrorBanner tone="info">
      <span role="status">We couldn&apos;t confirm whether your {subject} was saved. Your draft is kept.</span>{" "}
      <Button size="sm" onClick={onCheckAgain}>Check again</Button>
    </ErrorBanner>
  );
}
