"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { INTEGRATIONS_PATH } from "./github-account-detail";
import { GitHubConnectWizard, githubAccountHref } from "./github-connect-wizard";
import { GITHUB_STATUS, githubAccessText, githubVerifiedText } from "./github-display";
import type { GitHubAccountsModel } from "./use-github-accounts";
import type { GitHubConnectModel } from "./use-github-connect";

/**
 * Settings → Integrations → GitHub (docs/design/board-github.md § Postgrip UI
 * acceptance): connected accounts, their status, and Connect GitHub account.
 */
export function GitHubIntegrationPanel({ accounts, connect }: { accounts: GitHubAccountsModel; connect: GitHubConnectModel }) {
  const ready = accounts.status === "ready";
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="GitHub"
        crumbs={[{ name: "Integrations", href: INTEGRATIONS_PATH }]}
        meta="Optional. A pull request in a connected repository whose branch or title names an issue key, such as ENG-12, appears on that issue for everyone who can read its board, and moves it to In progress, then Done when merged. Boards can also import GitHub issues you choose."
        actions={ready && accounts.enabled ? (
          <Button variant="primary" onClick={connect.openWizard}><Plus size={16} aria-hidden="true" />Connect GitHub account</Button>
        ) : undefined}
      />
      {accounts.status === "loading" && <p role="status" className="text-control text-text-muted">Loading GitHub accounts…</p>}
      {accounts.status === "error" && (
        <ErrorBanner>Couldn&apos;t load GitHub accounts. <Button size="sm" onClick={accounts.retry}>Try again</Button></ErrorBanner>
      )}
      {ready && !accounts.enabled && (
        <ErrorBanner tone="info">GitHub isn&apos;t set up for this Filestor deployment. An operator configures the GitHub App; accounts connected earlier can still be disconnected.</ErrorBanner>
      )}
      {ready && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label="Search accounts" placeholder="Search accounts…" value={accounts.search}
              onChange={(event) => accounts.setSearch(event.target.value)} className="min-w-0 flex-1 sm:max-w-xs" />
            <span className="flex-1" />
            <span className="text-meta text-text-muted">Admins and owners</span>
          </div>
          {accounts.loadedCount === 0 ? (
            <p className="rounded-[var(--radius-panel)] border border-border-subtle p-4 text-control text-text-secondary">
              No GitHub accounts are connected. {accounts.enabled ? "Connect one to show pull requests on board issues." : ""}
            </p>
          ) : (
            <ul aria-label="GitHub accounts" className="divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-panel)] border border-border-subtle">
              {accounts.accounts.map((account) => (
                <li key={account.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-text-primary">@{account.login}</span>
                      <Badge>{account.accountType}</Badge>
                    </span>
                    <span className="text-meta text-text-muted">{githubVerifiedText(account)}</span>
                  </div>
                  <Badge tone={GITHUB_STATUS[account.status].tone}>{GITHUB_STATUS[account.status].label}</Badge>
                  <span className="w-44 text-control text-text-secondary">{githubAccessText(account)}</span>
                  <span className="flex items-center gap-2">
                    {account.status === "removed" && accounts.enabled && (
                      <Button size="sm" onClick={connect.openWizard} aria-label={`Reconnect @${account.login}`}>Reconnect</Button>
                    )}
                    {/* Always reachable: a removed account is disconnected from its page. */}
                    <Link href={githubAccountHref(account.id)} aria-label={`Manage @${account.login}`}
                      className="inline-flex min-h-9 items-center rounded-[var(--radius-button)] border border-border-subtle px-3 text-control text-text-primary hover:bg-bg-hover">
                      Manage
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-meta text-text-muted">{accounts.loadedCount} {accounts.loadedCount === 1 ? "account" : "accounts"}</span>
            {accounts.hasMore && <Button size="sm" onClick={accounts.loadMore} disabled={accounts.loadingMore}>{accounts.loadingMore ? "Loading…" : "Load more"}</Button>}
          </div>
          <div className="flex flex-col gap-1 rounded-[var(--radius-panel)] bg-bg-hover p-4">
            <p className="text-control font-medium text-text-primary">What each status means</p>
            <p className="text-control text-text-secondary">
              <b>Suspended</b> and <b>Removed</b> come from GitHub. <b>Unreachable</b> means Filestor couldn&apos;t check — it is not a disconnect, and access unknown is not zero repositories.
            </p>
          </div>
        </>
      )}
      <GitHubConnectWizard model={connect} />
    </div>
  );
}
