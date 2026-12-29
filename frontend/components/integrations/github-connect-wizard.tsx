"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { cx } from "@/components/ui/styles";
import { GITHUB_CONNECT_ERRORS, GITHUB_STATUS, githubRequestErrorText } from "./github-display";
import { GitHubRepositoryList } from "./github-repository-list";
import type { GitHubConnectModel, GitHubConnectStep, GitHubReturnState } from "./use-github-connect";

const STEPS: Array<{ id: GitHubConnectStep; label: string }> = [
  { id: "github", label: "GitHub" },
  { id: "access", label: "Repository access" },
  { id: "next", label: "Next steps" },
];

/** The Integrations page's account detail route. */
export function githubAccountHref(accountId: string): string {
  return `/settings/integrations/github/${encodeURIComponent(accountId)}`;
}

function StepRail({ step }: { step: GitHubConnectStep }) {
  const current = STEPS.findIndex((s) => s.id === step);
  return (
    <>
      {/* Wide: a rail beside the content. Narrow: the steps above it. */}
      <ol aria-label="Steps" className="hidden w-48 shrink-0 flex-col gap-1 border-r border-border-subtle p-3 sm:flex">
        {STEPS.map((s, index) => (
          <li key={s.id} aria-current={index === current ? "step" : undefined}
            className={cx("flex items-center gap-2 rounded-[var(--radius-button)] px-2 py-1.5 text-control",
              index === current ? "bg-accent-soft font-medium text-accent" : index < current ? "text-text-secondary" : "text-text-muted")}>
            <span aria-hidden="true" className="inline-flex size-5 items-center justify-center rounded-full border border-border-subtle text-meta">
              {index < current ? <Check size={12} /> : index + 1}
            </span>
            {s.label}
          </li>
        ))}
      </ol>
      <ol aria-label="Steps" className="flex flex-wrap gap-1.5 border-b border-border-subtle px-3 py-2 sm:hidden">
        {STEPS.map((s, index) => (
          <li key={s.id} aria-current={index === current ? "step" : undefined}>
            <Badge tone={index === current ? "accent" : index < current ? "success" : "neutral"}>{index + 1} {s.label}{index < current ? " ✓" : ""}</Badge>
          </li>
        ))}
      </ol>
    </>
  );
}

/** The return from GitHub while it isn't a connected account yet. */
function ReturnStatus({ state, model }: { state: Exclude<GitHubReturnState, { kind: "connected" }>; model: GitHubConnectModel }) {
  if (state.kind === "finishing") {
    return (
      <div role="status" className="flex flex-col gap-1">
        <p className="font-medium text-text-primary">Finishing your GitHub connection…</p>
        <p className="text-control text-text-secondary">Checking the installation with GitHub.</p>
      </div>
    );
  }
  if (state.kind === "readError") {
    return (
      <ErrorBanner>
        <span className="font-medium">Couldn&apos;t check the connection.</span> Your GitHub step may have finished. Retry the check — you won&apos;t need to authorize again.{" "}
        <Button size="sm" variant="primary" onClick={model.retryRead}>Retry check</Button>
      </ErrorBanner>
    );
  }
  const text = state.kind === "canceled" ? { title: "Connection canceled", detail: "GitHub didn't install the app. Nothing changed." }
    : state.kind === "requested" ? { title: "Installation requested", detail: "An owner of that GitHub organization must approve the app. Connect again once they have." }
    : state.kind === "expired" ? GITHUB_CONNECT_ERRORS.GITHUB_CONNECT_EXPIRED
    : (state.errorCode && GITHUB_CONNECT_ERRORS[state.errorCode]) || GITHUB_CONNECT_ERRORS.GITHUB_UNAVAILABLE;
  return (
    <div role="status" className="flex flex-wrap items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-medium text-text-primary">{text.title}</p>
        <p className="text-control text-text-secondary">{text.detail}</p>
      </div>
      <Button size="sm" onClick={model.startAgain}>Start again</Button>
    </div>
  );
}

/**
 * Connect GitHub account (docs/design/board-github.md § Postgrip UI
 * acceptance): GitHub → Repository access → Next steps, in a modal that
 * returns focus to its trigger. Connecting and Done import nothing.
 */
export function GitHubConnectWizard({ model }: { model: GitHubConnectModel }) {
  const returning = model.returning;
  const unresolved = returning && returning.kind !== "connected" ? returning : null;
  const account = model.account;
  const step = unresolved ? "github" : model.step;
  return (
    <Dialog open={model.open} onClose={model.close} title={step === "next" && account ? `${account.login} is connected` : "Connect GitHub account"}
      className="w-full max-w-3xl" restoreFocus closeDisabled={model.starting}>
      <div className="flex min-h-0 flex-col sm:min-h-[22rem] sm:flex-row">
        <StepRail step={step} />
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-5">
          {unresolved && <ReturnStatus state={unresolved} model={model} />}
          {!unresolved && step === "github" && (
            <>
              <p className="text-control text-text-primary">You&apos;ll go to GitHub to choose which repositories the Filestor app can read, then come back here.</p>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-control text-text-secondary">
                <li>Read-only access to issues, labels and milestones you select</li>
                <li>Read-only access to pull requests, checks and commit statuses, to show pull requests on the board issues whose keys they name</li>
                <li>Filestor never changes anything on GitHub</li>
                <li>You can disconnect at any time</li>
              </ul>
              {model.startErrorCode && <ErrorBanner>{githubRequestErrorText(model.startErrorCode)}</ErrorBanner>}
            </>
          )}
          {!unresolved && step === "access" && account && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium text-text-primary">{account.login}</span>
                  <span className="text-meta text-text-muted">{account.accountType} · verified just now</span>
                </div>
                <Badge tone={GITHUB_STATUS[account.status].tone}>{GITHUB_STATUS[account.status].label}</Badge>
              </div>
              <p className="text-control text-text-secondary">
                Connecting this account copies no issues. A pull request whose branch or title names a board&apos;s issue key appears on that issue for everyone who can read the board.
              </p>
              <GitHubRepositoryList model={model.repositories} manageUrl={account.manageUrl} />
            </>
          )}
          {!unresolved && step === "next" && account && (
            <>
              <p className="text-control text-text-primary">You&apos;re connected. Pull requests whose branch or title names an issue key now appear on that issue.</p>
              <div className="flex flex-col gap-2">
                <Link href={githubAccountHref(account.id)} onClick={model.close}
                  className="inline-flex min-h-11 items-center rounded-[var(--radius-button)] border border-border-subtle px-3 text-control text-text-primary hover:bg-bg-hover">
                  Manage GitHub account
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle px-4 py-3">
        {!unresolved && step !== "github" && step !== "access" && <Button size="sm" variant="ghost" onClick={model.back}>Back</Button>}
        <span className="flex-1" />
        {step === "next" && !unresolved ? (
          <Button size="sm" variant="primary" onClick={model.close}>Done</Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={model.close} disabled={model.starting}>Close</Button>
            {!unresolved && step === "github" && (
              <Button size="sm" variant="primary" onClick={model.continueToGitHub} disabled={model.starting}>
                {model.starting ? "Opening GitHub…" : "Continue to GitHub"}
              </Button>
            )}
            {!unresolved && step === "access" && <Button size="sm" variant="primary" onClick={model.next}>Continue</Button>}
          </>
        )}
      </div>
    </Dialog>
  );
}
