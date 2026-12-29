"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { githubRequestErrorText } from "./github-display";
import type { GitHubRepositoriesModel } from "./use-github-repositories";

/** An installation's repository access: what it can reach, not a selection. */
export function GitHubRepositoryList({ model, manageUrl }: { model: GitHubRepositoriesModel; manageUrl: string | null }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Search repositories" placeholder="Search repositories…" value={model.search}
          onChange={(event) => model.setSearch(event.target.value)} className="min-w-0 flex-1 sm:max-w-xs" />
        <Button size="sm" onClick={model.refresh} disabled={model.refreshing || model.status === "loading"}>
          {model.refreshing ? "Refreshing…" : "Refresh"}
        </Button>
        {manageUrl && (
          <a href={manageUrl} target="_blank" rel="noopener noreferrer" className="text-control text-accent underline-offset-2 hover:underline">
            Manage access on GitHub ↗
          </a>
        )}
      </div>
      {model.status === "loading" && <p role="status" className="text-control text-text-muted">Loading repositories…</p>}
      {model.status === "error" && (
        <ErrorBanner>
          Repository access is unknown. {githubRequestErrorText(model.errorCode)}{" "}
          <Button size="sm" onClick={model.refresh}>Try again</Button>
        </ErrorBanner>
      )}
      {model.status === "ready" && (
        <>
          {model.repositories.length === 0 ? (
            <p className="text-control text-text-muted">{model.loadedCount === 0 ? "This installation can't access any repositories." : "No loaded repository matches."}</p>
          ) : (
            <ul aria-label="Repositories" className="divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-panel)] border border-border-subtle">
              {model.repositories.map((repo) => (
                <li key={repo.id} className="flex min-h-11 flex-wrap items-center gap-2 px-3 py-2 text-control">
                  <a href={repo.htmlUrl} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-medium text-text-primary hover:underline">{repo.fullName}</a>
                  <Badge>{repo.private ? "Private" : "Public"}</Badge>
                  {repo.archived && <Badge>Archived</Badge>}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-meta text-text-muted">
              {model.totalCount === null ? "" : `This installation can access ${model.totalCount} ${model.totalCount === 1 ? "repository" : "repositories"}; ${model.loadedCount} loaded.`}
            </p>
            {model.hasMore && <Button size="sm" onClick={model.loadMore} disabled={model.loadingMore}>{model.loadingMore ? "Loading…" : "Load more"}</Button>}
          </div>
        </>
      )}
    </div>
  );
}
