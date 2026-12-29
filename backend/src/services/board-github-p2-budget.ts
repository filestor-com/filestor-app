// The per-installation budget for continuous pull request work
// (docs/design/board-work-tracking.md § 3.9, P2b-5): at most 1,500 requests
// an hour, spent before each read at its estimated cost. Over budget, a
// pull request's checks wait before its state does; with nothing left, the
// work waits for the window to reset.
import type { GitHubAccountRepository } from "./board-github-ports";

export const P2_REQUESTS_PER_HOUR = 1_500;

/** Estimated requests per read (first pages; further pages are rare). */
export const P2_COST = {
  /** The pull request and its reviews. */
  state: 2,
  /** Its check runs and commit statuses. */
  checks: 2,
  /** One GraphQL document or one listing page. */
  page: 1,
} as const;

export type P2Spend = { allowed: true } | { allowed: false; resetsAt: Date };

export class P2Budget {
  constructor(private readonly accounts: Pick<GitHubAccountRepository, "spendP2Budget">, private readonly limit = P2_REQUESTS_PER_HOUR) {}

  async spend(organizationId: string, accountId: string, cost: number): Promise<P2Spend> {
    const result = await this.accounts.spendP2Budget(organizationId, accountId, cost, this.limit);
    return result.allowed ? { allowed: true } : { allowed: false, resetsAt: result.resetsAt };
  }

  /** Records requests already made (P2b-6: answers other than 304), fitting or not. */
  async charge(organizationId: string, accountId: string, requests: number): Promise<void> {
    // The largest limit the counter's integer column compares against.
    await this.accounts.spendP2Budget(organizationId, accountId, requests, 2_147_483_647 - requests);
  }

  /** A pull request refresh: in full, state only (checks deferred), or not now. */
  async refresh(organizationId: string, accountId: string): Promise<{ checks: boolean } | { resetsAt: Date }> {
    if ((await this.spend(organizationId, accountId, P2_COST.state + P2_COST.checks)).allowed) return { checks: true };
    const state = await this.spend(organizationId, accountId, P2_COST.state);
    return state.allowed ? { checks: false } : { resetsAt: state.resetsAt };
  }
}
