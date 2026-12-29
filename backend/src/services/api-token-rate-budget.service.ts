export type ApiTokenBudgetAction = "intent" | "auth" | "mint";
/** J/4 token-keyed classes: creation (decision 22) and redemption (decision
 *  28), plus K/1b's per-operation platform execution classes (K/1 decision 15). */
export type ApiTokenPlatformBudgetAction = "platform_release_publish" | "platform_release_delete" | "platform_audit_settings";
/** F/3 own-account organization classes (docs/design/api-token-account-organizations.md §6). */
export type ApiTokenAccountOrganizationBudgetAction = "account_organization_create" | "account_organization_slug_check";
/** F/2a organization mutation classes (docs/design/api-token-organization-mutations.md §9). */
export type ApiTokenOrganizationMutationBudgetAction = "organization_update" | "account_membership_leave"
  /** G/1 (docs/design/api-token-invitations-membership.md §9). */
  | "organization_invitation_cancel";
export type ApiTokenActionBudgetAction = "action_proof" | "action_proof_redeem" | ApiTokenPlatformBudgetAction | ApiTokenAccountOrganizationBudgetAction
  | ApiTokenOrganizationMutationBudgetAction;
export interface ApiTokenBudgetBucket { key: string; maximum: number; }
export type ApiTokenBudgetChargeResult = { allowed: true } | { allowed: false; retryAfter: number };
export interface ApiTokenBudgetRepositoryPort {
  /** Atomic all-or-none charge; primary database clock and cross-replica locks. */
  charge(buckets: readonly ApiTokenBudgetBucket[], windowSeconds: number): Promise<{ allowed: true } | { allowed: false; retryAfter: number }>;
}
/** The same all-or-none charge on the CALLER's transaction (A.6). Budget rows
 *  are leaf locks, taken after every other lock. A denied charge refunds only
 *  its own keys; a later rollback of the caller refunds everything. */
export interface ApiTokenBudgetTransactionPort {
  chargeWithin(buckets: readonly ApiTokenBudgetBucket[], windowSeconds: number): Promise<ApiTokenBudgetChargeResult>;
}
export interface ApiTokenBudgetDigestPort { digest(kind: string, value: string): string; }
export class ApiTokenBudgetError extends Error {
  constructor(readonly code: "API_TOKEN_RATE_LIMITED" | "API_TOKEN_BUDGET_UNAVAILABLE", readonly retryAfter?: number) {
    super(code === "API_TOKEN_RATE_LIMITED" ? "Too many API token attempts" : "API token attempt budget unavailable");
  }
}
export const API_TOKEN_BUDGETS = Object.freeze({
  intent: { user: 10, session: 5, address: 30 }, auth: { user: 30, session: 15, address: 100 }, mint: { user: 10, session: 5, address: 30 },
});
/** Per token and per user (§4.9, decision 28); the trusted-address key only
 *  when D/5's proxy trust supplies an address. Every maximum stays within the
 *  budget table's 1..100 CHECK. */
export const API_TOKEN_ACTION_BUDGETS: Readonly<Record<ApiTokenActionBudgetAction, Readonly<{ token: number; user: number; address?: number }>>> = Object.freeze({
  action_proof: Object.freeze({ token: 10, user: 20, address: 60 }),
  action_proof_redeem: Object.freeze({ token: 20, user: 40, address: 100 }),
  // K/1 decision 15: per token and per user only, on the same 300-second
  // window, charged inside the redemption transaction. No address key.
  platform_release_publish: Object.freeze({ token: 3, user: 6 }),
  platform_release_delete: Object.freeze({ token: 3, user: 6 }),
  platform_audit_settings: Object.freeze({ token: 1, user: 2 }),
  // F/3 §6: per token and per user only, on the same 300-second window. The
  // create charge runs inside the create transaction (budget rows last); the
  // slug check charges in its own short transaction. Together they bound the
  // global exact-slug oracle per user.
  account_organization_create: Object.freeze({ token: 5, user: 10 }),
  account_organization_slug_check: Object.freeze({ token: 30, user: 60 }),
  // F/2a §9: per token and per user only, charged inside the mutation
  // transaction after every authority check (budget rows last). An update
  // whose slug turns out taken stays charged, bounding the rename oracle.
  organization_update: Object.freeze({ token: 10, user: 20 }),
  account_membership_leave: Object.freeze({ token: 5, user: 10 }),
  // G/1 §9: cancel narrows access; the class bounds write churn only.
  organization_invitation_cancel: Object.freeze({ token: 20, user: 40 }),
});
const ACTION_WINDOW_SECONDS = 300;
const actionRetryAfter = (value: number) => Math.max(1, Math.min(ACTION_WINDOW_SECONDS, Math.ceil(value)));
/** Never uses process memory or caller-supplied limits as authority. Address is
 * resolved by trusted HTTP configuration, not by this domain service. */
export class ApiTokenRateBudgetService {
  constructor(private readonly repo: ApiTokenBudgetRepositoryPort, private readonly crypto: ApiTokenBudgetDigestPort) {}
  async require(action: ApiTokenBudgetAction, actor: { userId: string; sessionId: string }, address: string | null): Promise<void> {
    try {
      if (!actor.userId || !actor.sessionId) throw new Error("Actor required");
      const limits = API_TOKEN_BUDGETS[action];
      const buckets: ApiTokenBudgetBucket[] = [
        { key: this.crypto.digest(`${action}:user`, actor.userId), maximum: limits.user },
        { key: this.crypto.digest(`${action}:session`, `${actor.userId}\0${actor.sessionId}`), maximum: limits.session },
        ...(address ? [{ key: this.crypto.digest(`${action}:address`, address), maximum: limits.address }] : []),
      ];
      const result = await this.repo.charge(buckets.sort((a, b) => a.key.localeCompare(b.key)), 300);
      if (!result.allowed) throw new ApiTokenBudgetError("API_TOKEN_RATE_LIMITED", Math.max(1, Math.min(300, Math.ceil(result.retryAfter))));
    } catch (error) {
      if (error instanceof ApiTokenBudgetError) throw error;
      throw new ApiTokenBudgetError("API_TOKEN_BUDGET_UNAVAILABLE");
    }
  }

  /** Pure, sorted bucket set for a token-keyed J/4 class. The token key also
   *  binds the user, so a token ID can never charge another user's bucket.
   *  `require()` and the three D/5 classes above are deliberately unchanged. */
  buckets(action: ApiTokenActionBudgetAction, actor: { userId: string; tokenId: string }, address: string | null): ApiTokenBudgetBucket[] {
    if (!Object.hasOwn(API_TOKEN_ACTION_BUDGETS, action) || !actor || typeof actor.userId !== "string" || !actor.userId
      || typeof actor.tokenId !== "string" || !actor.tokenId || (address !== null && (typeof address !== "string" || !address))) {
      throw new Error("Invalid budget actor");
    }
    const limits = API_TOKEN_ACTION_BUDGETS[action];
    return [
      { key: this.crypto.digest(`${action}:user`, actor.userId), maximum: limits.user },
      { key: this.crypto.digest(`${action}:token`, `${actor.userId}\0${actor.tokenId}`), maximum: limits.token },
      ...(address && limits.address !== undefined ? [{ key: this.crypto.digest(`${action}:address`, address), maximum: limits.address }] : []),
    ].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  /** Standalone all-or-none charge for a headed redemption attempt (decision
   *  28): its own short transaction, before any owner lock, never refunded. */
  async requireTokenAction(action: "action_proof_redeem" | "account_organization_slug_check", actor: { userId: string; tokenId: string }, address: string | null): Promise<void> {
    try {
      const result = await this.repo.charge(this.buckets(action, actor, address), ACTION_WINDOW_SECONDS);
      if (!result.allowed) throw new ApiTokenBudgetError("API_TOKEN_RATE_LIMITED", actionRetryAfter(result.retryAfter));
    } catch (error) {
      if (error instanceof ApiTokenBudgetError) throw error;
      throw new ApiTokenBudgetError("API_TOKEN_BUDGET_UNAVAILABLE");
    }
  }

  /** Transaction-bound charge: the creation charge (decision 22) commits or
   *  rolls back together with the request insert, and a K/1b platform
   *  execution charge together with the redemption CAS, in the caller's
   *  transaction (budget rows last). */
  async chargeWithin(tx: ApiTokenBudgetTransactionPort, action: "action_proof" | ApiTokenPlatformBudgetAction | "account_organization_create" | ApiTokenOrganizationMutationBudgetAction, actor: { userId: string; tokenId: string },
    address: string | null): Promise<void> {
    let result: ApiTokenBudgetChargeResult;
    try { result = await tx.chargeWithin(this.buckets(action, actor, address), ACTION_WINDOW_SECONDS); }
    catch { throw new ApiTokenBudgetError("API_TOKEN_BUDGET_UNAVAILABLE"); }
    if (!result.allowed) throw new ApiTokenBudgetError("API_TOKEN_RATE_LIMITED", actionRetryAfter(result.retryAfter));
  }
}
