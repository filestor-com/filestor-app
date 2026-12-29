// FIX-17 (docs/design/fix-17-pr-activity-rows.md): the issue activity a
// linked pull request writes, on transitions only (board-work-tracking.md
// § 4.5), with origin `github_sync` and no actor. Every write here runs in
// the caller's transaction under the board lock, after the change it
// describes, and compares stored facts before and after it, so a re-run or
// an overlapping refresh that changes nothing writes nothing.
import { GITHUB_SYNC, type BoardTransaction } from "./board-ports";
import type { BoardPullRequestRepository, PullRequestWrite } from "./board-github-ports";

/** The ports the activity reads and writes, in the caller's transaction. */
export type PullRequestActivityTransaction = Pick<BoardTransaction, "issues"> & {
  pulls: Pick<BoardPullRequestRepository, "linkedIssueIds" | "checksAnnouncement" | "setChecksAnnounced">;
};

/** One issue ↔ pull request link. */
export interface PrLinkPair {
  issueId: string;
  prId: string;
}

const pairKey = (p: PrLinkPair) => `${p.issueId}\u0000${p.prId}`;
const byPair = (a: PrLinkPair, b: PrLinkPair) => (pairKey(a) < pairKey(b) ? -1 : pairKey(a) > pairKey(b) ? 1 : 0);

export class PullRequestActivity {
  /**
   * `pr_unlinked` for each link that went and `pr_linked` for each that
   * appeared, one row on the link's issue. A pull request newly linked then
   * announces its failing checks there if nothing has yet.
   */
  async recordLinkChanges(tx: PullRequestActivityTransaction, organizationId: string, boardId: string,
    before: readonly PrLinkPair[], after: readonly PrLinkPair[]): Promise<void> {
    const had = new Set(before.map(pairKey));
    const has = new Set(after.map(pairKey));
    const removed = before.filter((p) => !has.has(pairKey(p))).sort(byPair);
    const added = after.filter((p) => !had.has(pairKey(p))).sort(byPair);
    for (const p of removed) await tx.issues.insertActivity(organizationId, boardId, p.issueId, null, "pr_unlinked", [], GITHUB_SYNC);
    for (const p of added) await tx.issues.insertActivity(organizationId, boardId, p.issueId, null, "pr_linked", [], GITHUB_SYNC);
    for (const prId of new Set(added.map((p) => p.prId))) await this.announceChecks(tx, organizationId, boardId, prId);
  }

  /** `pr_state_changed` on every issue the pull request links, when its stored state changed. */
  async recordStateChange(tx: PullRequestActivityTransaction, organizationId: string, boardId: string, prId: string,
    before: PullRequestWrite["state"], after: PullRequestWrite["state"]): Promise<void> {
    if (before === after) return;
    for (const issueId of await tx.pulls.linkedIssueIds(organizationId, boardId, prId)) {
      await tx.issues.insertActivity(organizationId, boardId, issueId, null, "pr_state_changed", [], GITHUB_SYNC);
    }
  }

  /**
   * `pr_checks_failing` when the stored rollup is `failing` and the last
   * announcement wasn't; `pr_checks_recovered` only when it is `passing`
   * after an announced failure. Pending and unknown announce nothing. An
   * announcement needs an issue to tell: with none linked it waits, so a
   * recovery is never claimed for a failure no issue was shown.
   */
  async announceChecks(tx: PullRequestActivityTransaction, organizationId: string, boardId: string, prId: string): Promise<void> {
    const facts = await tx.pulls.checksAnnouncement(organizationId, boardId, prId);
    if (!facts) return;
    const next = facts.rollup === "failing" && facts.announced !== "failing" ? "failing"
      : facts.rollup === "passing" && facts.announced === "failing" ? "passing" : null;
    if (!next) return;
    const issues = await tx.pulls.linkedIssueIds(organizationId, boardId, prId);
    if (issues.length === 0) return;
    const action = next === "failing" ? "pr_checks_failing" : "pr_checks_recovered";
    for (const issueId of issues) await tx.issues.insertActivity(organizationId, boardId, issueId, null, action, [], GITHUB_SYNC);
    await tx.pulls.setChecksAnnounced(organizationId, boardId, prId, next);
  }
}
