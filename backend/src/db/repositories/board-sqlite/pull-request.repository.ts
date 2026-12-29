// Linked pull requests over one board's SQLite database (S1j-2,
// docs/design/board-storage-sqlite-r2.md section 15.7). Implements
// BoardPullRequestRepository for one board: pull request rows, reviewers,
// checks, issue links and exclusions, keyed by
// GitHub's stable IDs as in Postgres. The binding rows stay in Postgres and
// arrive as facts: a pull request whose own binding lost access, or that
// Postgres no longer knows, is withheld (fails closed). The cross-board
// lookup (findForRefresh) answers for this board only;
// the routing index (S1j-3) decides which boards to ask.
import type { Database } from "bun:sqlite";
import type { BoardDatabase } from "../../../services/board-store-ports";
import type {
  BoardPullRequestRepository, ChecksAnnounced, GitHubPrRefreshTarget, IssueLinkFacts, IssueLinkWrite, PrFamilies,
  PullRequestCheckWrite, PullRequestChecksAnnouncement, PullRequestMove, PullRequestMoveFacts, PullRequestReadRecord, PullRequestRecheck, PullRequestReviewerWrite, PullRequestWrite, StoredPullRequest, StoredPullRequestRef,
} from "../../../services/board-github-ports";
import { isLive, visibleBindingsParam, type BoardGitHubFacts } from "./github-facts";

type Row = Record<string, unknown>;

const iso = (d: Date | null) => (d === null ? null : d.toISOString());
const flag = (v: boolean) => (v ? 1 : 0);
const json = (values: readonly unknown[]) => JSON.stringify(values);
const date = (v: unknown) => new Date(v as string);
const dateOrNull = (v: unknown) => (v == null ? null : new Date(v as string));
const num = (v: unknown) => (v == null ? null : Number(v));
const family = (v: unknown): PrFamilies => JSON.parse(v as string) as PrFamilies;

/** SQL: pull request `p`'s own binding may be shown. One parameter, `visibleBindingsParam`. */
const VISIBLE_PR = "p.binding_id IN (SELECT value FROM json_each(?))";

const STORED = `id, binding_id, repository_id, node_id, number, state, head_sha, family, source_updated_at, approvals, changes_requested,
  pending_requests, reviewers_truncated, checks_rollup, checks_total, checks_failing, checks_truncated, truncated_fields`;

function toStored(r: Row): StoredPullRequest {
  return {
    id: r.id as string,
    bindingId: r.binding_id as string,
    repositoryId: Number(r.repository_id),
    nodeId: r.node_id as string,
    number: Number(r.number),
    state: r.state as StoredPullRequest["state"],
    headSha: r.head_sha as string,
    sourceUpdatedAt: date(r.source_updated_at),
    family: family(r.family),
    approvals: Number(r.approvals),
    changesRequested: Number(r.changes_requested),
    pendingRequests: Number(r.pending_requests),
    reviewersTruncated: Number(r.reviewers_truncated) === 1,
    checksRollup: r.checks_rollup as StoredPullRequest["checksRollup"],
    checksTotal: Number(r.checks_total),
    checksFailing: Number(r.checks_failing),
    checksTruncated: Number(r.checks_truncated) === 1,
    truncatedFields: JSON.parse(r.truncated_fields as string) as string[],
  };
}

const reviewerOrder = (state: string) => (state === "requested" ? 0 : state === "changes_requested" ? 1 : 2);
const checkOrder = (c: { status: string; conclusion: string | null }) =>
  (c.conclusion !== null && ["failure", "timed_out", "cancelled", "action_required"].includes(c.conclusion)) || c.status === "failure" || c.status === "error"
    ? 0 : c.status !== "completed" && c.status !== "success" ? 1 : 2;
const stateOrder = (state: string) => ({ open: 0, draft: 1, merged: 2 } as Record<string, number>)[state] ?? 3;
const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class SqliteBoardPullRequestRepository implements BoardPullRequestRepository {
  private readonly db: Database;

  constructor(
    db: BoardDatabase,
    private readonly scope: { organizationId: string; boardId: string },
    private readonly facts: BoardGitHubFacts,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = db as unknown as Database;
  }

  private check(organizationId: string, boardId?: string): void {
    if (organizationId !== this.scope.organizationId || (boardId !== undefined && boardId !== this.scope.boardId)) {
      throw new Error("Board database opened for another board");
    }
  }

  private async visible(): Promise<string> {
    return visibleBindingsParam(await this.facts.bindings(this.scope.organizationId, this.scope.boardId));
  }

  async liveBindings(organizationId: string, boardId: string): Promise<Array<{ bindingId: string; repositoryId: number }>> {
    this.check(organizationId, boardId);
    const bindings = await this.facts.bindings(organizationId, boardId);
    return [...bindings].filter(([, b]) => isLive(b)).map(([bindingId, b]) => ({ bindingId, repositoryId: b.repositoryId }));
  }

  async isExcluded(organizationId: string, boardId: string, repositoryId: number, nodeId: string): Promise<boolean> {
    this.check(organizationId, boardId);
    return this.db.query("SELECT 1 FROM board_pr_exclusion WHERE repository_id = ? AND node_id = ?").get(repositoryId, nodeId) !== null;
  }

  async findPullRequest(organizationId: string, boardId: string, repositoryId: number, nodeId: string): Promise<StoredPullRequest | null> {
    this.check(organizationId, boardId);
    const r = this.db.query(`SELECT ${STORED} FROM board_pr WHERE repository_id = ? AND node_id = ?`).get(repositoryId, nodeId) as Row | null;
    return r ? toStored(r) : null;
  }

  async upsertPullRequest(organizationId: string, boardId: string, w: PullRequestWrite): Promise<string> {
    this.check(organizationId, boardId);
    const r = this.db.query(`INSERT INTO board_pr (id, binding_id, repository_id, node_id, number, title, html_url, state, head_label, base_ref, head_sha,
        author_github_id, author_login, merged_by_github_id, merged_by_login, commits, additions, deletions, changed_files, mergeable_state, approvals,
        changes_requested, pending_requests, reviewers_truncated, checks_rollup, checks_total, checks_failing, checks_truncated, truncated_fields, family,
        source_created_at, source_updated_at, merged_at, closed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (repository_id, node_id) DO UPDATE SET binding_id = excluded.binding_id, number = excluded.number, title = excluded.title,
        html_url = excluded.html_url, state = excluded.state, head_label = excluded.head_label, base_ref = excluded.base_ref, head_sha = excluded.head_sha,
        author_github_id = excluded.author_github_id, author_login = excluded.author_login, merged_by_github_id = excluded.merged_by_github_id,
        merged_by_login = excluded.merged_by_login, commits = excluded.commits, additions = excluded.additions, deletions = excluded.deletions,
        changed_files = excluded.changed_files, mergeable_state = excluded.mergeable_state, approvals = excluded.approvals,
        changes_requested = excluded.changes_requested, pending_requests = excluded.pending_requests, reviewers_truncated = excluded.reviewers_truncated,
        checks_rollup = excluded.checks_rollup, checks_total = excluded.checks_total, checks_failing = excluded.checks_failing,
        checks_truncated = excluded.checks_truncated, truncated_fields = excluded.truncated_fields, family = excluded.family,
        source_created_at = excluded.source_created_at, source_updated_at = excluded.source_updated_at, merged_at = excluded.merged_at,
        closed_at = excluded.closed_at
      RETURNING id`).get(
      crypto.randomUUID(), w.bindingId, w.repositoryId, w.nodeId, w.number, w.title, w.htmlUrl, w.state, w.headLabel, w.baseRef, w.headSha,
      w.authorId, w.authorLogin, w.mergedById, w.mergedByLogin, w.commits, w.additions, w.deletions, w.changedFiles, w.mergeableState, w.approvals,
      w.changesRequested, w.pendingRequests, flag(w.reviewersTruncated), w.checksRollup, w.checksTotal, w.checksFailing, flag(w.checksTruncated),
      json(w.truncatedFields), JSON.stringify(w.family), iso(w.sourceCreatedAt), iso(w.sourceUpdatedAt), iso(w.mergedAt), iso(w.closedAt)) as { id: string };
    return r.id;
  }

  async replaceReviewers(organizationId: string, boardId: string, prId: string, rows: readonly PullRequestReviewerWrite[]): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("DELETE FROM board_pr_reviewer WHERE pr_id = ?", [prId]);
    for (const r of rows) {
      this.db.run("INSERT INTO board_pr_reviewer (pr_id, reviewer_key, login, state, previous_state, submitted_at) VALUES (?, ?, ?, ?, ?, ?)",
        [prId, r.key, r.login, r.state, r.previousState, iso(r.submittedAt)]);
    }
  }

  async replaceChecks(organizationId: string, boardId: string, prId: string, headSha: string, rows: readonly PullRequestCheckWrite[]): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("DELETE FROM board_pr_check WHERE pr_id = ?", [prId]);
    for (const r of rows) {
      this.db.run(`INSERT INTO board_pr_check (pr_id, check_key, head_sha, name, app_slug, status, conclusion, details_url, completed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        [prId, r.key, headSha, r.name, r.appSlug, r.status, r.conclusion, r.detailsUrl, iso(r.completedAt)]);
    }
  }

  async replaceIssueLinks(organizationId: string, boardId: string, issueId: string, links: readonly IssueLinkWrite[]): Promise<string[]> {
    this.check(organizationId, boardId);
    const removed = this.db.query("DELETE FROM board_pr_link WHERE issue_id = ? AND pr_id NOT IN (SELECT value FROM json_each(?)) RETURNING pr_id")
      .all(issueId, json(links.map((l) => l.prId))) as Row[];
    for (const link of links) {
      this.db.run(`INSERT INTO board_pr_link (issue_id, pr_id, closes, mentions) VALUES (?, ?, ?, ?)
        ON CONFLICT (issue_id, pr_id) DO UPDATE SET closes = excluded.closes, mentions = excluded.mentions`,
        [issueId, link.prId, flag(link.closes), flag(link.mentions)]);
    }
    return removed.map((r) => r.pr_id as string);
  }

  async deleteOrphans(organizationId: string, boardId: string, prIds: readonly string[]): Promise<number> {
    this.check(organizationId, boardId);
    if (prIds.length === 0) return 0;
    return this.db.run(`DELETE FROM board_pr WHERE id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM board_pr_link l WHERE l.pr_id = board_pr.id)`, [json(prIds)]).changes;
  }

  async deleteBindingPullRequests(organizationId: string, boardId: string, bindingId: string): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("DELETE FROM board_pr WHERE binding_id = ?", [bindingId]);
  }

  async openForRecheck(organizationId: string, bindingId: string, after: string | null, limit: number): Promise<PullRequestRecheck[]> {
    this.check(organizationId);
    const rows = this.db.query(`SELECT id, repository_id, head_sha, family FROM board_pr
      WHERE binding_id = ? AND state IN ('open', 'draft') ${after === null ? "" : "AND id > ?"} ORDER BY id LIMIT ?`)
      .all(bindingId, ...(after === null ? [] : [after]), limit) as Row[];
    return rows.map((r) => ({ id: r.id as string, boardId: this.scope.boardId, repositoryId: Number(r.repository_id), headSha: r.head_sha as string, family: family(r.family) }));
  }

  async touchChecksVerified(organizationId: string, boardId: string, prId: string, headSha: string, verifiedAt: string): Promise<void> {
    this.check(organizationId, boardId);
    const r = this.db.query("SELECT family FROM board_pr WHERE id = ? AND head_sha = ?").get(prId, headSha) as Row | null;
    if (!r) return;
    // Only families still carrying a validator (a refresh in between may have replaced them).
    const f = family(r.family);
    for (const name of ["checks", "statuses"] as const) {
      const record = f[name];
      if (record && "pages" in record) f[name] = { ...record, verifiedAt };
    }
    this.db.run("UPDATE board_pr SET family = ? WHERE id = ? AND head_sha = ?", [JSON.stringify(f), prId, headSha]);
  }

  /** PRLINK L2: a board issue's own links, while the board links a
   *  repository's pull requests (keys are read on every refresh, so complete). */
  async issueLinkFacts(organizationId: string, boardId: string, issueId: string): Promise<IssueLinkFacts | null> {
    this.check(organizationId, boardId);
    const bindings = await this.facts.bindings(organizationId, boardId);
    if (![...bindings.values()].some((b) => b.mode === "pull_requests" && isLive(b))) return null;
    if (!this.db.query("SELECT 1 FROM board_issue WHERE id = ?").get(issueId)) return null;
    const r = this.db.query(`SELECT count(*) AS unavailable FROM board_pr_link l JOIN board_pr p ON p.id = l.pr_id
      WHERE l.issue_id = ? AND NOT ${VISIBLE_PR}`).get(issueId, visibleBindingsParam(bindings)) as Row;
    return { linksTruncated: false, outsideScope: false, notLoaded: false, coverage: "complete", someUnavailable: Number(r.unavailable) > 0 };
  }

  async listIssuePullRequests(organizationId: string, boardId: string, issueId: string): Promise<PullRequestReadRecord[]> {
    this.check(organizationId, boardId);
    const visible = await this.visible();
    const prs = this.db.query(`SELECT p.*, l.closes, l.mentions FROM board_pr_link l JOIN board_pr p ON p.id = l.pr_id
      WHERE l.issue_id = ? AND ${VISIBLE_PR}
      ORDER BY CASE p.state WHEN 'open' THEN 0 WHEN 'draft' THEN 1 WHEN 'merged' THEN 2 ELSE 3 END, p.source_updated_at DESC, p.id
      LIMIT 100`).all(issueId, visible) as Row[];
    if (prs.length === 0) return [];
    const ids = json(prs.map((p) => p.id));
    const reviewers = this.db.query("SELECT * FROM board_pr_reviewer WHERE pr_id IN (SELECT value FROM json_each(?))").all(ids) as Row[];
    const checks = this.db.query("SELECT * FROM board_pr_check WHERE pr_id IN (SELECT value FROM json_each(?))").all(ids) as Row[];
    return prs.map((r) => ({
      id: r.id as string, repositoryId: Number(r.repository_id), nodeId: r.node_id as string, number: Number(r.number), title: r.title as string,
      htmlUrl: r.html_url as string, state: r.state as PullRequestReadRecord["state"], headLabel: r.head_label as string, baseRef: r.base_ref as string,
      headSha: r.head_sha as string,
      authorId: num(r.author_github_id), authorLogin: (r.author_login as string | null) ?? null,
      mergedById: num(r.merged_by_github_id), mergedByLogin: (r.merged_by_login as string | null) ?? null,
      commits: num(r.commits), additions: num(r.additions), deletions: num(r.deletions), changedFiles: num(r.changed_files),
      mergeableState: r.mergeable_state as string, approvals: Number(r.approvals), changesRequested: Number(r.changes_requested),
      pendingRequests: Number(r.pending_requests), reviewersTruncated: Number(r.reviewers_truncated) === 1,
      checksRollup: r.checks_rollup as PullRequestReadRecord["checksRollup"], checksTotal: Number(r.checks_total), checksFailing: Number(r.checks_failing),
      checksTruncated: Number(r.checks_truncated) === 1, truncatedFields: JSON.parse(r.truncated_fields as string) as string[], family: family(r.family),
      sourceCreatedAt: date(r.source_created_at), sourceUpdatedAt: date(r.source_updated_at), mergedAt: dateOrNull(r.merged_at), closedAt: dateOrNull(r.closed_at),
      closes: Number(r.closes) === 1, mentions: Number(r.mentions) === 1,
      reviewers: reviewers.filter((v) => v.pr_id === r.id)
        .sort((a, b) => reviewerOrder(a.state as string) - reviewerOrder(b.state as string) || byKey(a.reviewer_key as string, b.reviewer_key as string))
        .map((v) => ({
          key: v.reviewer_key as string, login: v.login as string, state: v.state as PullRequestReviewerWrite["state"],
          previousState: (v.previous_state as PullRequestReviewerWrite["previousState"]) ?? null, submittedAt: dateOrNull(v.submitted_at),
        })),
      checks: checks.filter((c) => c.pr_id === r.id)
        .map((c) => ({
          key: c.check_key as string, name: c.name as string, appSlug: (c.app_slug as string | null) ?? null, status: c.status as string,
          conclusion: (c.conclusion as string | null) ?? null, detailsUrl: (c.details_url as string | null) ?? null, completedAt: dateOrNull(c.completed_at),
        }))
        .sort((a, b) => checkOrder(a) - checkOrder(b) || byKey(a.key, b.key)),
    }));
  }

  async lockPullRequestById(organizationId: string, boardId: string, prId: string): Promise<{ repositoryId: number; nodeId: string } | null> {
    this.check(organizationId, boardId);
    const r = this.db.query("SELECT repository_id, node_id FROM board_pr WHERE id = ?").get(prId) as Row | null;
    return r ? { repositoryId: Number(r.repository_id), nodeId: r.node_id as string } : null;
  }

  async linkedIssueIds(organizationId: string, boardId: string, prId: string): Promise<string[]> {
    this.check(organizationId, boardId);
    return (this.db.query("SELECT issue_id FROM board_pr_link WHERE pr_id = ? ORDER BY issue_id").all(prId) as Row[]).map((r) => r.issue_id as string);
  }

  async exclude(organizationId: string, boardId: string, repositoryId: number, nodeId: string, userId: string): Promise<Date> {
    this.check(organizationId, boardId);
    this.db.run("INSERT INTO board_pr_exclusion (repository_id, node_id, created_by_user_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
      [repositoryId, nodeId, userId, this.now().toISOString()]);
    return (await this.findExclusion(organizationId, boardId, repositoryId, nodeId))!;
  }

  async findExclusion(organizationId: string, boardId: string, repositoryId: number, nodeId: string): Promise<Date | null> {
    this.check(organizationId, boardId);
    const r = this.db.query("SELECT created_at FROM board_pr_exclusion WHERE repository_id = ? AND node_id = ?").get(repositoryId, nodeId) as Row | null;
    return r ? date(r.created_at) : null;
  }

  async existingIssueIds(organizationId: string, boardId: string, issueIds: readonly string[]): Promise<string[]> {
    this.check(organizationId, boardId);
    if (issueIds.length === 0) return [];
    const found = new Set((this.db.query("SELECT id FROM board_issue WHERE id IN (SELECT value FROM json_each(?))").all(json(issueIds)) as Row[])
      .map((r) => r.id as string));
    return issueIds.filter((id) => found.has(id));
  }

  async findForRefresh(organizationId: string, target: GitHubPrRefreshTarget, after: { boardId: string; prId: string } | null, limit: number): Promise<StoredPullRequestRef[]> {
    this.check(organizationId);
    // Keyset on (board, row): this file holds one board.
    if (after !== null && after.boardId > this.scope.boardId) return [];
    const afterId = after !== null && after.boardId === this.scope.boardId ? after.prId : null;
    const match = "number" in target ? "number = ?" : "head_sha = ?";
    const rows = this.db.query(`SELECT id, binding_id, repository_id, node_id, number, head_sha, source_updated_at, family FROM board_pr
      WHERE repository_id = ? AND ${match} ${afterId === null ? "" : "AND id > ?"} ORDER BY id LIMIT ?`)
      .all(target.repositoryId, "number" in target ? target.number : target.sha, ...(afterId === null ? [] : [afterId]), limit) as Row[];
    return rows.map((r) => ({
      boardId: this.scope.boardId, prId: r.id as string, bindingId: r.binding_id as string, repositoryId: Number(r.repository_id), nodeId: r.node_id as string,
      number: Number(r.number), validators: { headSha: r.head_sha as string, sourceUpdatedAt: date(r.source_updated_at), family: family(r.family) },
    }));
  }

  async deletePullRequest(organizationId: string, boardId: string, prId: string): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("DELETE FROM board_pr WHERE id = ?", [prId]);
  }

  async findIssueIdByNumber(organizationId: string, boardId: string, number: bigint): Promise<string | null> {
    this.check(organizationId, boardId);
    const r = this.db.query("SELECT id FROM board_issue WHERE number = ?").get(number) as Row | null;
    return r ? r.id as string : null;
  }

  async setPullRequestIssue(organizationId: string, boardId: string, prId: string, issueId: string | null): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("DELETE FROM board_pr_link WHERE pr_id = ? AND issue_id IS NOT ?", [prId, issueId]);
    if (issueId === null) return;
    this.db.run(`INSERT INTO board_pr_link (issue_id, pr_id, closes, mentions) VALUES (?, ?, 1, 0)
      ON CONFLICT (issue_id, pr_id) DO UPDATE SET closes = 1, mentions = 0`, [issueId, prId]);
  }

  async pullRequestMoveFacts(organizationId: string, boardId: string, issueId: string, prId: string): Promise<PullRequestMoveFacts | null> {
    this.check(organizationId, boardId);
    const r = this.db.query(`SELECT i.state, i.archived_at, i.human_state_changed_at, l.applied_move FROM board_pr_link l
      JOIN board_issue i ON i.id = l.issue_id WHERE l.issue_id = ? AND l.pr_id = ?`).get(issueId, prId) as Row | null;
    if (!r) return null;
    return {
      state: r.state as PullRequestMoveFacts["state"], archived: r.archived_at !== null,
      humanStateChangedAt: (r.human_state_changed_at as string | null) ?? null, applied: r.applied_move as PullRequestMoveFacts["applied"],
    };
  }

  async setAppliedMove(organizationId: string, boardId: string, issueId: string, prId: string, move: PullRequestMove): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("UPDATE board_pr_link SET applied_move = ? WHERE issue_id = ? AND pr_id = ?", [move, issueId, prId]);
  }

  async checksAnnouncement(organizationId: string, boardId: string, prId: string): Promise<PullRequestChecksAnnouncement | null> {
    this.check(organizationId, boardId);
    const r = this.db.query("SELECT checks_rollup, checks_announced FROM board_pr WHERE id = ?").get(prId) as Row | null;
    if (!r) return null;
    return { rollup: r.checks_rollup as PullRequestChecksAnnouncement["rollup"], announced: (r.checks_announced as ChecksAnnounced | null) ?? null };
  }

  async setChecksAnnounced(organizationId: string, boardId: string, prId: string, announced: ChecksAnnounced): Promise<void> {
    this.check(organizationId, boardId);
    this.db.run("UPDATE board_pr SET checks_announced = ? WHERE id = ?", [announced, prId]);
  }
}
