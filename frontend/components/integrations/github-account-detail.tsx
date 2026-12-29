"use client";

import { useState } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { formatDateTime } from "@/lib/format";
import { GITHUB_PERMISSION_LABELS, GITHUB_STATUS, githubAccessText, githubRequestErrorText, githubVerifiedText } from "./github-display";
import { GitHubRepositoryList } from "./github-repository-list";
import type { GitHubAccountDetailModel } from "./use-github-account";

export const INTEGRATIONS_PATH = "/settings/integrations";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="w-44 shrink-0 text-control text-text-muted">{label}</dt>
      <dd className="min-w-0 text-control text-text-primary">{children}</dd>
    </div>
  );
}

/** One connected GitHub account: General and Repositories. */
export function GitHubAccountDetail({ model, tab, onTabChange }: {
  model: GitHubAccountDetailModel;
  tab: "general" | "repositories";
  onTabChange(tab: "general" | "repositories"): void;
}) {
  const [confirming, setConfirming] = useState(false);
  const crumbs = [{ name: "Integrations / GitHub", href: INTEGRATIONS_PATH }];
  if (model.status !== "ready" || !model.account) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="GitHub account" crumbs={crumbs} />
        {model.status === "loading" && <p role="status" className="text-control text-text-muted">Loading the account…</p>}
        {model.status === "notFound" && <p className="text-control text-text-secondary">This GitHub account isn&apos;t connected to this workspace.</p>}
        {model.status === "error" && <ErrorBanner>Couldn&apos;t load the account. <Button size="sm" onClick={model.retry}>Try again</Button></ErrorBanner>}
      </div>
    );
  }
  const account = model.account;
  const status = GITHUB_STATUS[account.status];
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={`GitHub account: @${account.login}`}
        crumbs={crumbs}
        meta={<span className="flex flex-wrap items-center gap-2"><Badge tone={status.tone}>{status.label}</Badge>{githubVerifiedText(account)}</span>}
        actions={(
          <div className="flex flex-wrap gap-2">
            <Button onClick={model.checkNow} disabled={model.checking}>{model.checking ? "Checking…" : "Check now"}</Button>
            <a href={account.htmlUrl} target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center rounded-[var(--radius-button)] border border-border-subtle px-3 text-control text-text-primary hover:bg-bg-hover">
              View on GitHub ↗
            </a>
          </div>
        )}
      />
      {model.checkErrorCode && <ErrorBanner>{githubRequestErrorText(model.checkErrorCode)}</ErrorBanner>}
      <Tabs value={tab} onValueChange={(value) => onTabChange(value as "general" | "repositories")}>
        <TabList aria-label="GitHub account">
          <Tab value="general">General</Tab>
          <Tab value="repositories">Repositories</Tab>
        </TabList>
        <TabPanel value="general">
          <div className="flex flex-col gap-6 pt-4">
            <section aria-labelledby="gh-facts" className="flex flex-col gap-3">
              <h2 id="gh-facts" className="text-control font-medium text-text-primary">Installation</h2>
              <dl className="flex flex-col gap-2">
                <Fact label="Account">@{account.login} · {account.accountType}</Fact>
                <Fact label="Installation ID">{account.installationId}</Fact>
                <Fact label="Repository access">{githubAccessText(account)}</Fact>
                <Fact label="Permissions">
                  <span className="flex flex-wrap gap-1.5">
                    {(Object.keys(GITHUB_PERMISSION_LABELS) as Array<keyof typeof GITHUB_PERMISSION_LABELS>).map((name) => (
                      <Badge key={name} tone={account.permissions[name] === "none" ? "warning" : "neutral"}>
                        {GITHUB_PERMISSION_LABELS[name]}: {account.permissions[name] === "none" ? "not granted" : account.permissions[name]}
                      </Badge>
                    ))}
                  </span>
                </Fact>
                {account.missingPermissions.length > 0 && (
                  <Fact label="Missing">
                    {account.missingPermissions.map((name) => GITHUB_PERMISSION_LABELS[name]).join(", ")} — approve the app&apos;s requested permissions on GitHub.
                  </Fact>
                )}
                <Fact label="Connected">{formatDateTime(account.connectedAt)}</Fact>
                <Fact label="Last verified">{formatDateTime(account.verifiedAt)}</Fact>
              </dl>
            </section>
            <section aria-labelledby="gh-danger" className="flex flex-col gap-2 rounded-[var(--radius-panel)] border border-border-subtle p-4">
              <h2 id="gh-danger" className="text-control font-medium text-text-primary">Danger zone</h2>
              <p className="text-control text-text-secondary">Disconnecting removes this account from Filestor. The app stays installed on GitHub; uninstall it there if you want to.</p>
              {model.disconnectErrorCode && <ErrorBanner>{githubRequestErrorText(model.disconnectErrorCode)}</ErrorBanner>}
              <div><Button variant="danger" onClick={() => setConfirming(true)} disabled={model.disconnecting}>Disconnect</Button></div>
            </section>
          </div>
        </TabPanel>
        <TabPanel value="repositories">
          <div className="pt-4">
            {account.status === "removed" || account.status === "suspended" ? (
              <p className="text-control text-text-secondary">This installation is {account.status} on GitHub, so its repository access is unknown.</p>
            ) : (
              <GitHubRepositoryList model={model.repositories} manageUrl={account.manageUrl} />
            )}
          </div>
        </TabPanel>
      </Tabs>
      <ConfirmDialog open={confirming} title={`Disconnect @${account.login}?`} danger pending={model.disconnecting}
        message="This removes the account from this workspace. Nothing is deleted on GitHub, and the app stays installed there."
        confirmLabel="Disconnect" onConfirm={() => { setConfirming(false); model.disconnect(); }} onCancel={() => setConfirming(false)} />
    </div>
  );
}
