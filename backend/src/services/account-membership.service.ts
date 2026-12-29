import type {
  AccountMembershipLeaveUnitOfWork, AccountOrganizationActorPort, AccountOrganizationIdentity,
} from "./account-organization-ports";
import { AccountOrganizationError } from "./account-organization.service";
import { ApiTokenBudgetError, type ApiTokenRateBudgetService } from "./api-token-rate-budget.service";
import type { SecurityAuditService } from "./security-audit.service";
import { recognizedOrganizationRole, validReadIdentity } from "./principal-read.service";
import { isLiveCallerToken, isLiveTokenActor, validDate } from "./organization-token-actor";

/** Organization IDs are opaque; anything outside this bound is simply not a
 *  membership of the user (the same 404, never a distinct refusal). */
const MAX_ORGANIZATION_ID_LENGTH = 256;

/** Better Auth's creator-role test over a comma-separated role list. */
export const hasOwnerRole = (role: string): boolean => role.split(",").includes("owner");

export interface AccountMembershipLeaveResult {
  /** True when the left membership was the token's own issuing membership:
   *  its cascade removed the presenting token (approved §5). */
  readonly selfDestructive: boolean;
}

/** F/2a: leave one of the token user's own memberships
 *  (docs/design/api-token-organization-mutations.md §5). The actor is always
 *  the token's own user; the path names only which of its memberships. The
 *  last-owner rule is decided on member rows locked in one statement, so two
 *  owners leaving at once serialize and exactly one succeeds. The member
 *  DELETE keeps MED-597's canonical owner → organization → member → session
 *  order, so its token cascade cannot deadlock session revocation. */
export class AccountMembershipService {
  constructor(
    private readonly actors: AccountOrganizationActorPort,
    private readonly leaves: AccountMembershipLeaveUnitOfWork,
    private readonly budget: Pick<ApiTokenRateBudgetService, "chargeWithin">,
    private readonly audit: Pick<SecurityAuditService, "bindAccount">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async leave(identity: AccountOrganizationIdentity, organizationId: string): Promise<AccountMembershipLeaveResult> {
    if (typeof organizationId !== "string" || organizationId.length === 0 || organizationId.length > MAX_ORGANIZATION_ID_LENGTH) {
      throw new AccountOrganizationError("MEMBERSHIP_NOT_FOUND");
    }
    const result = await this.safe(async () => {
      if (!await isLiveTokenActor(this.actors, identity, this.clock())) throw new AccountOrganizationError("INVALID_API_TOKEN");
      return this.leaves.run(async ({ memberships, budget }) => {
        // 1. Owner row: a ban committed while this waits refuses the leave.
        const owner = await memberships.lockLiveOwner(identity.userId);
        if (!owner || owner.id !== identity.userId || !validReadIdentity(owner, this.clock())) throw new AccountOrganizationError("INVALID_API_TOKEN");
        // 2. The exact binding and the presented token, both frozen by the
        //    owner lock (every membership deleter and every revocation holds it).
        const bound = await memberships.readBoundMembership({ memberId: identity.memberId, userId: identity.userId, organizationId: identity.organizationId });
        if (!bound || bound.id !== identity.memberId || bound.userId !== identity.userId || bound.organizationId !== identity.organizationId
          || recognizedOrganizationRole(bound.role) === null) throw new AccountOrganizationError("INVALID_API_TOKEN");
        const caller = await memberships.readCallerToken(identity.tokenId, identity.userId);
        if (!isLiveCallerToken(caller, identity, this.clock())) throw new AccountOrganizationError("INVALID_API_TOKEN");
        // 3. The actor's own membership, unlocked, before touching the target
        //    organization: a foreign or unknown organization is never locked
        //    or waited on, so the reply is no existence or activity oracle.
        if ((await memberships.readOwnMemberships(organizationId, identity.userId)).length === 0) {
          throw new AccountOrganizationError("MEMBERSHIP_NOT_FOUND");
        }
        // Target organization FOR SHARE; deleted meanwhile is the same 404.
        if (!await memberships.lockOrganization(organizationId)) throw new AccountOrganizationError("MEMBERSHIP_NOT_FOUND");
        // 4. The actor's row and every owner row, id order, FOR UPDATE.
        const rows = await memberships.lockLeaveCandidates(organizationId, identity.userId);
        if (rows.some(row => row.organizationId !== organizationId)) throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
        const mine = rows.filter(row => row.userId === identity.userId);
        if (mine.length === 0) throw new AccountOrganizationError("MEMBERSHIP_NOT_FOUND");
        if (mine.length !== 1) throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
        const actor = mine[0]!;
        // 5. Last owner, on the locked rows.
        if (hasOwnerRole(actor.role) && rows.filter(row => hasOwnerRole(row.role)).length <= 1) {
          throw new AccountOrganizationError("ORGANIZATION_LAST_OWNER");
        }
        // 6. The actor member's token-child session parents (MED-597 step 4).
        await memberships.lockChildSessionParents(actor.id);
        // Every time-dependent decision is repeated at a clock read after the
        // last lock wait, so a wait cannot extend the token's life.
        if (!isLiveCallerToken(caller, identity, this.clock())) throw new AccountOrganizationError("INVALID_API_TOKEN");
        // 7. Budget rows last, after every authority decision.
        await this.budget.chargeWithin(budget, "account_membership_leave", { userId: identity.userId, tokenId: identity.tokenId }, null);
        // 8. Exactly the actor's row; its cascade removes that membership's tokens.
        if (await memberships.deleteMember(actor.id) !== 1) throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
        return { selfDestructive: actor.id === identity.memberId };
      });
    });
    // Only after the transaction promise resolved, i.e. after COMMIT.
    this.emitLeft(identity);
    return result;
  }

  private emitLeft(identity: AccountOrganizationIdentity): void {
    try {
      void this.audit.bindAccount({ userId: identity.userId, principal: { kind: "apiToken", tokenId: identity.tokenId } })({
        action: "account.membership.leave", outcome: "success",
      }).catch(() => {});
    } catch { /* Best effort: audit never changes the committed outcome. */ }
  }

  private clock(): Date {
    const now = this.now();
    if (!validDate(now)) throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
    return new Date(now.getTime());
  }

  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      // Fresh error objects: no driver message, cause or parameters escape.
      if (error instanceof AccountOrganizationError) throw new AccountOrganizationError(error.code);
      if (error instanceof ApiTokenBudgetError) throw new ApiTokenBudgetError(error.code, error.retryAfter);
      throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
    }
  }
}
