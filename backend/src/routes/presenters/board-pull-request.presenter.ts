// Linked pull request DTOs (docs/design/board-work-tracking.md § 3.10).
// Pure domain → DTO mapping.
import type { BoardIssuePullRequestList, BoardPullRequest, BoardPullRequestHideResult } from "@filestor/shared/board-github";
import type { PullRequestReadRecord } from "../../services/board-github-ports";
import type { IssuePullRequestsResult, PullRequestHideResult } from "../../services/board-pull-request.service";

const iso = (d: Date | null) => (d === null ? null : d.toISOString());

function toPullRequestDto(p: PullRequestReadRecord): BoardPullRequest {
  const freshness: BoardPullRequest["freshness"] = {};
  for (const name of ["pr", "reviews", "checks", "statuses"] as const) {
    const family = p.family[name];
    if (family) freshness[name] = { coverage: family.coverage, verifiedAt: family.verifiedAt };
  }
  return {
    id: p.id, number: p.number, title: p.title, htmlUrl: p.htmlUrl, state: p.state, headLabel: p.headLabel, baseRef: p.baseRef, headSha: p.headSha,
    author: p.authorLogin === null ? null : { id: p.authorId, login: p.authorLogin },
    mergedBy: p.mergedByLogin === null ? null : { id: p.mergedById, login: p.mergedByLogin },
    createdAt: p.sourceCreatedAt.toISOString(), updatedAt: p.sourceUpdatedAt.toISOString(), mergedAt: iso(p.mergedAt), closedAt: iso(p.closedAt),
    commits: p.commits, additions: p.additions, deletions: p.deletions, changedFiles: p.changedFiles, mergeableState: p.mergeableState,
    closes: p.closes, mentions: p.mentions,
    reviews: {
      approvals: p.approvals, changesRequested: p.changesRequested, pendingRequests: p.pendingRequests, truncated: p.reviewersTruncated,
      reviewers: p.reviewers.map((r) => ({ key: r.key, login: r.login, state: r.state, previousState: r.previousState, submittedAt: iso(r.submittedAt) })),
    },
    checks: {
      rollup: p.checksRollup, total: p.checksTotal, failing: p.checksFailing, truncated: p.checksTruncated,
      items: p.checks.map((c) => ({ key: c.key, name: c.name, appSlug: c.appSlug, status: c.status, conclusion: c.conclusion, detailsUrl: c.detailsUrl, completedAt: iso(c.completedAt) })),
    },
    truncatedFields: [...p.truncatedFields],
    freshness,
  };
}

export function toIssuePullRequestListDto(result: IssuePullRequestsResult): BoardIssuePullRequestList {
  return {
    items: result.items.map(toPullRequestDto),
    linksTruncated: result.facts.linksTruncated,
    linkedOutsideScope: result.facts.outsideScope,
    linkedNotLoaded: result.facts.notLoaded,
    someUnavailable: result.facts.someUnavailable,
    coverage: result.facts.coverage,
  };
}

export function toPullRequestHideDto(result: PullRequestHideResult): BoardPullRequestHideResult {
  return {
    repositoryId: result.repositoryId, nodeId: result.nodeId, hiddenAt: result.hiddenAt.toISOString(),
    affectedIssueIds: [...result.affectedIssueIds], hiddenNow: result.hiddenNow,
  };
}
