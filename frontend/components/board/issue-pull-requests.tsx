"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { BoardChecksRollup, BoardIssuePullRequests, BoardPrState, BoardPullRequest } from "@filestor/shared/board-github";
import { boardErrorMessage } from "@/lib/board/errors";
import { formatDateTime } from "@/lib/format";
import { pullRequestRollupText } from "@/lib/board/pull-requests";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { cx, focusRing } from "@/components/ui/styles";
import { CommandOutcome } from "./command-outcome";
import { GitHubLink } from "./github-link";
import type { IssuePullRequestsModel } from "./use-issue-pull-requests";

const STATE: Record<BoardPrState, { label: string; tone: BadgeTone }> = {
  open: { label: "Open", tone: "success" },
  draft: { label: "Draft", tone: "neutral" },
  merged: { label: "Merged", tone: "accent" },
  closed: { label: "Closed", tone: "neutral" },
};
const CHECKS: Record<BoardChecksRollup, { label: string; tone: BadgeTone }> = {
  passing: { label: "Checks passing", tone: "success" },
  failing: { label: "Checks failing", tone: "danger" },
  pending: { label: "Checks pending", tone: "warning" },
  none: { label: "No checks", tone: "neutral" },
  unknown: { label: "Checks unknown", tone: "neutral" },
};
const REVIEWER_STATE: Record<string, string> = {
  approved: "Approved", changes_requested: "Changes requested", dismissed: "Dismissed", requested: "Review requested",
};
const MERGE_HINT: Record<string, string> = {
  clean: "Ready to merge", blocked: "Merging is blocked", behind: "Behind its base branch", dirty: "Has merge conflicts",
  unstable: "Mergeable with failing checks", has_hooks: "Mergeable (hooks pending)", draft: "Draft", unknown: "Merge state unknown",
};


const isGitHubUrl = (url: string) => {
  try { return new URL(url).hostname === "github.com"; } catch { return false; }
};

/**
 * A board issue's Pull requests section (docs/design/board-work-tracking.md
 * § 6, PRLINK L2): the rollup, the snapshot's time, and one disclosure row per linked
 * pull request. Rows show state, title, link kinds, branches, author,
 * reviews and checks; expanded, they list checks, reviewers, change size,
 * the merge hint, View on GitHub and, for managers, Hide pull request.
 */
export function IssuePullRequests({ model, rollup, canManage }: {
  model: IssuePullRequestsModel;
  rollup: BoardIssuePullRequests | null;
  canManage: boolean;
}) {
  const headingId = useId();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [hidingId, setHidingId] = useState<string | null>(null);
  const list = model.list;
  const items = list?.items ?? [];
  // The confirmation shows only a pull request still listed: one that
  // became unavailable meanwhile closes it rather than showing its title.
  const hiding = hidingId === null ? null : items.find((pr) => pr.id === hidingId) ?? null;
  const toggle = (id: string) => setExpanded((open) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={headingId} className="text-h2 font-medium text-text-primary">Pull requests</h2>
        {rollup && rollup.total > 0 && (
          <p className="text-meta text-text-muted">
            {pullRequestRollupText(rollup)}
            {rollup.failingChecks > 0 && <> · <span className="text-danger">{rollup.failingChecks} failing</span></>}
          </p>
        )}
      </div>
      {model.snapshotAt && <p className="text-meta text-text-muted">Snapshot from {formatDateTime(model.snapshotAt)}. Changes on GitHub appear after a refresh.</p>}
      {model.status === "loading" && <p role="status" className="text-control text-text-muted">Loading pull requests…</p>}
      {model.status === "error" && (
        <ErrorBanner>Pull requests couldn&apos;t be loaded. <Button size="sm" onClick={model.retry}>Retry</Button></ErrorBanner>
      )}
      {list && (
        <>
          {list.coverage === "partial" && <p className="text-meta text-text-muted">Some links couldn&apos;t be read from GitHub; showing the last known ones.</p>}
          {list.coverage === "denied" && <p className="text-meta text-text-muted">GitHub didn&apos;t allow reading this issue&apos;s links.</p>}
          {list.linksTruncated && <p className="text-meta text-text-muted">This issue has more links than are shown here; see GitHub for all of them.</p>}
          {list.linkedNotLoaded && <p className="text-meta text-text-muted">Some linked pull requests appear after their repository&apos;s next refresh.</p>}
          {list.linkedOutsideScope && <p className="text-meta text-text-muted">Linked work outside this board&apos;s imported repositories isn&apos;t shown.</p>}
          {list.someUnavailable && <p className="text-meta text-text-muted">Some linked pull requests are unavailable: GitHub access for their repository was lost.</p>}
          {items.length === 0 && <p className="text-control text-text-muted">No linked pull requests found.</p>}
        </>
      )}
      <CommandOutcome status={model.hide.status} subject="hide" onCheckAgain={model.hide.checkAgain} />
      {model.hide.status === "failed" && (
        <ErrorBanner onDismiss={model.hide.dismissError}>{boardErrorMessage(model.hide.error, "The pull request couldn't be hidden.")}</ErrorBanner>
      )}
      {items.length > 0 && (
        <ul className="flex flex-col divide-y divide-border-subtle rounded-[var(--radius-panel)] border border-border-subtle">
          {items.map((pr) => (
            <PullRequestRow key={pr.id} pr={pr} open={expanded.has(pr.id)} onToggle={() => toggle(pr.id)}
              canManage={canManage} hidePending={model.hide.busy} onHide={() => setHidingId(pr.id)} />
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={hiding !== null}
        title={hiding ? `Hide #${hiding.number} from this board?` : ""}
        message={hiding ? `"${hiding.title}" is removed from every issue on this board, with its reviews and checks, and later refreshes skip it. It stays on GitHub. Re-importing with hidden pull requests acknowledged brings it back.` : ""}
        confirmLabel="Hide pull request"
        danger
        pending={model.hide.busy}
        onConfirm={() => { if (hiding) model.hide.submit(hiding.id); setHidingId(null); }}
        onCancel={() => setHidingId(null)}
      />
    </section>
  );
}

function PullRequestRow({ pr, open, onToggle, canManage, hidePending, onHide }: {
  pr: BoardPullRequest; open: boolean; onToggle: () => void; canManage: boolean; hidePending: boolean; onHide: () => void;
}) {
  const detailsId = useId();
  const state = STATE[pr.state];
  const checks = CHECKS[pr.checks.rollup];
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li>
      <button type="button" aria-expanded={open} aria-controls={detailsId} onClick={onToggle}
        className={cx("flex min-h-11 w-full flex-col gap-1 px-3 py-2 text-left hover:bg-surface-hover", focusRing)}>
        <span className="flex flex-wrap items-center gap-2 text-control">
          <Chevron size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
          <Badge tone={state.tone}>{state.label}</Badge>
          <span className={cx("min-w-0 font-medium text-text-primary", pr.state === "closed" && "line-through")}>#{pr.number} {pr.title}</span>
          {pr.closes && <Badge>Closes</Badge>}
          {pr.mentions && <Badge>Mentions</Badge>}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-meta text-text-muted">
          <span>{pr.headLabel} → {pr.baseRef}</span>
          {pr.author && <span>by {pr.author.login}</span>}
          <span>{pr.reviews.approvals} approved{pr.reviews.changesRequested > 0 ? `, ${pr.reviews.changesRequested} changes requested` : ""}{pr.reviews.pendingRequests > 0 ? `, ${pr.reviews.pendingRequests} pending` : ""}</span>
          <Badge tone={checks.tone}>{checks.label}</Badge>
        </span>
      </button>
      {open && (
        <div id={detailsId} className="flex flex-col gap-3 px-3 pb-3 pl-9 text-control">
          {pr.truncatedFields.length > 0 && <p className="text-meta text-text-muted">Shortened; see GitHub.</p>}
          <FamilyNotice pr={pr} />
          <div>
            <h3 className="text-meta font-medium text-text-muted">Checks</h3>
            {pr.checks.items.length === 0 ? (
              // Unread checks are unknown, never "none" (§ 3.3).
              <p className="text-text-muted">{checksReadFully(pr) ? "None" : "Unavailable: GitHub didn't return them all."}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {pr.checks.items.map((check) => (
                  <li key={check.key} className="flex flex-wrap items-center gap-2">
                    <span>{check.name}</span>
                    {check.appSlug && <span className="text-meta text-text-muted">· {check.appSlug}</span>}
                    <span className="text-meta text-text-muted">{check.conclusion ?? check.status}</span>
                    {check.detailsUrl && (
                      <GitHubLink href={check.detailsUrl}>
                        Details ↗{!isGitHubUrl(check.detailsUrl) && <span className="text-meta text-text-muted"> (external site)</span>}
                      </GitHubLink>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {pr.checks.truncated && <p className="text-meta text-text-muted">Showing {pr.checks.items.length} of {pr.checks.total} checks; failing ones first.</p>}
          </div>
          <div>
            <h3 className="text-meta font-medium text-text-muted">Reviewers</h3>
            {pr.reviews.reviewers.length === 0 ? <p className="text-text-muted">None</p> : (
              <ul className="flex flex-col gap-1">
                {pr.reviews.reviewers.map((r) => (
                  <li key={r.key}>
                    {r.login} <span className="text-meta text-text-muted">· {REVIEWER_STATE[r.state] ?? r.state}{r.previousState ? ` (was ${REVIEWER_STATE[r.previousState]?.toLowerCase() ?? r.previousState})` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
            {pr.reviews.truncated && <p className="text-meta text-text-muted">More reviewers are on GitHub.</p>}
          </div>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-meta">
            {pr.changedFiles !== null && <div><dt className="text-text-muted">Changes</dt><dd>{pr.changedFiles} files, +{pr.additions ?? 0} −{pr.deletions ?? 0}{pr.commits !== null ? `, ${pr.commits} commits` : ""}</dd></div>}
            {(pr.state === "open" || pr.state === "draft") && <div><dt className="text-text-muted">Merge</dt><dd>{MERGE_HINT[pr.mergeableState] ?? MERGE_HINT.unknown}</dd></div>}
            {pr.mergedAt && <div><dt className="text-text-muted">Merged</dt><dd>{formatDateTime(pr.mergedAt)}{pr.mergedBy ? ` by ${pr.mergedBy.login}` : ""}</dd></div>}
          </dl>
          <p className="flex flex-wrap items-center gap-3">
            <GitHubLink href={pr.htmlUrl}>View on GitHub ↗</GitHubLink>
            {canManage && <Button size="sm" variant="ghost" onClick={onHide} disabled={hidePending}>Hide pull request…</Button>}
          </p>
        </div>
      )}
    </li>
  );
}

/** Both check families were read completely, so an empty list means none. */
function checksReadFully(pr: BoardPullRequest): boolean {
  return pr.freshness.checks?.coverage === "complete" && pr.freshness.statuses?.coverage === "complete";
}

/** A family GitHub didn't let us read, or only partly. */
function FamilyNotice({ pr }: { pr: BoardPullRequest }) {
  const notes: string[] = [];
  for (const [name, label] of [["reviews", "Reviews"], ["checks", "Check runs"], ["statuses", "Commit statuses"]] as const) {
    const family = pr.freshness[name];
    if (family?.coverage === "denied") notes.push(`${label} couldn't be read: the GitHub App lacks permission.`);
    else if (family?.coverage === "partial") notes.push(`${label} were only partly read.`);
  }
  if (notes.length === 0) return null;
  return <ul className="flex flex-col gap-1 text-meta text-text-muted">{notes.map((note) => <li key={note}>{note}</li>)}</ul>;
}
