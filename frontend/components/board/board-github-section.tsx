"use client";

import Link from "next/link";
import type { Board } from "@filestor/shared/boards";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useBoardGitHubLinks } from "./use-board-github-links";

/**
 * Board settings' GitHub section, for managers: the repositories whose pull
 * requests link to the board's issues, read-only. Importing GitHub issues was
 * removed (docs/design/board-github-imports-removed.md); pull requests link by
 * issue key once GitHub is connected in Settings → Integrations.
 */
export function BoardGitHubSection({ board }: { board: Board }) {
  const links = useBoardGitHubLinks(board.id, true);
  return (
    <section aria-labelledby="board-github" className="flex flex-col gap-2">
      <h3 id="board-github" className="text-control font-medium text-text-primary">GitHub</h3>
      <p className="text-control text-text-muted">
        A pull request whose branch or title names one of this board&apos;s issue keys, such as {board.key}-12, appears on
        that issue automatically. Connect GitHub accounts in{" "}
        <Link href="/settings/integrations" className="text-accent underline">Settings → Integrations</Link>.
      </p>
      {links.status === "loading" && <p role="status" className="text-control text-text-muted">Loading repositories…</p>}
      {links.status === "error" && <ErrorBanner>Repositories couldn&apos;t be loaded. <Button size="sm" onClick={links.retry}>Retry</Button></ErrorBanner>}
      {links.status === "ready" && links.bindings.length === 0 && (
        <p className="text-control text-text-muted">No pull request has linked to this board yet.</p>
      )}
      {links.bindings.length > 0 && (
        <ul aria-label="Linked repositories" className="flex flex-col divide-y divide-border-subtle rounded-[var(--radius-panel)] border border-border-subtle">
          {links.bindings.map((binding) => (
            <li key={binding.id} className="flex flex-col gap-1 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <a href={binding.repository.htmlUrl} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-medium text-text-primary hover:underline">
                  {binding.repository.fullName}
                </a>
                {binding.status === "paused" && <Badge tone="warning">Paused</Badge>}
              </div>
              <p className="text-meta text-text-muted">
                {`Pull requests linked since ${formatDateTime(binding.startedAt)}`}
                {binding.accountLogin ? ` · @${binding.accountLogin}` : ""}
              </p>
              {binding.status === "paused" && binding.pauseReason === "access" && (
                <p className="text-meta text-text-secondary">Paused: the GitHub account can&apos;t read this repository anymore. Its pull requests show again within 15 minutes of access returning.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
