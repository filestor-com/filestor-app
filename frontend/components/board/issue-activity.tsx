"use client";

import type { BoardActivity } from "@filestor/shared/boards";
import { activityActorName } from "@/lib/board/work";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";

const FIELD_LABELS: Record<string, string> = {
  linkedTickets: "linked issues",
  title: "title", description: "description", state: "status", priority: "priority", assignee: "assignee",
  assigneeMemberId: "assignee", dueDate: "due date", due_date: "due date",
};

/** What one content-free activity row says: who did what, never the
 *  values before or after. GitHub sync rows have no actor and say "GitHub". */
export function activityText(entry: BoardActivity): string {
  const who = activityActorName(entry);
  switch (entry.action) {
    case "created": return `${who} created the issue`;
    case "fields_updated": {
      const fields = entry.fields.map((field) => FIELD_LABELS[field] ?? field);
      return `${who} changed ${fields.length ? fields.join(", ") : "the issue"}`;
    }
    case "moved": return `${who} moved the issue`;
    case "archived": return `${who} archived the issue`;
    case "restored": return `${who} restored the issue`;
    case "comment_created": return `${who} commented`;
    case "comment_updated": return `${who} edited a comment`;
    case "comment_redacted": return `${who} removed a comment`;
    case "question_answered": return `${who} marked the question answered`;
    // GitHub sync rows have no actor: they describe the source, not a person.
    case "source_closed": return "The GitHub issue was closed";
    case "source_reopened": return "The GitHub issue was reopened";
    case "pr_linked": return "A pull request was linked";
    case "pr_unlinked": return "A pull request was unlinked";
    case "pr_state_changed": return "A linked pull request changed state";
    case "pr_checks_failing": return "Checks started failing on a linked pull request";
    case "pr_checks_recovered": return "Checks recovered on a linked pull request";
    case "pr_hidden": return `${who} hid a pull request`;
  }
}

export function IssueActivity({ activity, status, onRetry, hasMore, onLoadMore }: {
  activity: readonly BoardActivity[];
  status: "loading" | "ready" | "error";
  onRetry: () => void;
  hasMore: boolean;
  onLoadMore: () => void;
}) {
  return (
    <section aria-label="Activity" className="flex flex-col gap-2">
      <h2 className="text-h2 font-medium text-text-primary">Activity</h2>
      {status === "loading" && activity.length === 0 && <p role="status" className="text-meta text-text-muted">Loading activity…</p>}
      {status === "error" && activity.length === 0 && (
        <ErrorBanner>Activity couldn&apos;t be loaded. <Button size="sm" onClick={onRetry}>Retry</Button></ErrorBanner>
      )}
      <ol className="flex flex-col gap-1">
        {activity.map((entry) => (
          <li key={entry.sequence} className="text-meta text-text-secondary">
            {activityText(entry)} · <span className="text-text-muted">{formatDateTime(entry.createdAt)}</span>
          </li>
        ))}
      </ol>
      {hasMore && <Button size="sm" onClick={onLoadMore}>Load more activity</Button>}
    </section>
  );
}
