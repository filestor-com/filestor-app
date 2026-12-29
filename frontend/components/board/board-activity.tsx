"use client";

import { formatTimeAgo } from "@/lib/format";
import { feedOrigin, feedText } from "@/lib/board/work";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useBoardWorkFeed } from "./use-board-work-feed";

/**
 * The board's activity feed (docs/design/board-work-tracking.md § 6;
 * Canvas: AgentBoard rail, AgentData 4–6): newest first, content-free rows.
 * "No activity yet" appears only after a successful empty read; a failed
 * first page says so without it; a failed older page keeps what loaded and
 * offers Retry where the next page would be.
 */
export function BoardActivity({ boardId, headingLevel = 2 }: { boardId: string; headingLevel?: 2 | 3 }) {
  const feed = useBoardWorkFeed(boardId, true);
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <section aria-label="Activity" className="flex flex-col gap-2">
      <Heading className="text-control font-medium text-text-primary">Activity <span className="text-meta font-normal text-text-muted">Newest first</span></Heading>
      {feed.status === "loading" && (
        <ul aria-busy="true" aria-label="Loading activity" className="flex flex-col gap-3">
          {[0, 1, 2].map((row) => (
            <li key={row} className="flex flex-col gap-1">
              <span className="h-3 w-4/5 animate-pulse rounded bg-bg-hover" />
              <span className="h-2 w-1/3 animate-pulse rounded bg-bg-hover" />
            </li>
          ))}
        </ul>
      )}
      {feed.status === "error" && (
        <ErrorBanner>Couldn&apos;t load activity. <Button size="sm" onClick={feed.retry}>Retry</Button></ErrorBanner>
      )}
      {feed.status === "empty" && <p className="text-meta text-text-muted">No activity yet.</p>}
      {feed.items.length > 0 && (
        <ol className="flex flex-col">
          {feed.items.map((item) => {
            const origin = feedOrigin(item);
            return (
              <li key={item.sequence} className="border-b border-border-subtle py-2 text-control last:border-b-0">
                <span className="text-text-primary">{feedText(item)} <span className="font-medium">{item.issue.key}</span></span>
                {item.issue.archived && <span className="text-meta text-text-muted"> (archived)</span>}
                <span className="block text-meta text-text-muted">{formatTimeAgo(item.createdAt)}{origin ? ` · ${origin}` : ""}</span>
              </li>
            );
          })}
        </ol>
      )}
      {feed.moreFailed && (
        <p className="flex items-center gap-2 text-meta text-danger">Couldn&apos;t load older activity. <Button size="sm" onClick={feed.retry}>Retry</Button></p>
      )}
      {!feed.moreFailed && feed.hasMore && (
        <div><Button size="sm" onClick={feed.loadMore} disabled={feed.loadingMore}>{feed.loadingMore ? "Loading…" : "Load more"}</Button></div>
      )}
    </section>
  );
}
