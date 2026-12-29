import { isAccountOrganizationName, isAccountOrganizationSlug } from "../../shared/src/account-organizations";
import type {
  AccountOrganizationActorPort, AccountOrganizationCreated, AccountOrganizationIdentity,
  AccountOrganizationReadPort, AccountOrganizationRecord, AccountOrganizationUnitOfWork, LockedAccountMembership,
} from "./account-organization-ports";
import { ApiTokenBudgetError, type ApiTokenRateBudgetService } from "./api-token-rate-budget.service";
import type { SecurityAuditService } from "./security-audit.service";
import { recognizedOrganizationRole, validReadIdentity } from "./principal-read.service";
import { isLiveCallerToken, isLiveTokenActor, validDate } from "./organization-token-actor";
import { mayCreateOrganization } from "./account-provisioning-policy.service";

export type AccountOrganizationErrorCode = "INVALID_API_TOKEN" | "INVALID_QUERY" | "INVALID_BODY" | "ORGANIZATION_CREATE_FORBIDDEN"
  | "ORGANIZATION_SLUG_TAKEN" | "MEMBERSHIP_NOT_FOUND" | "ORGANIZATION_LAST_OWNER" | "ACCOUNT_ORGANIZATIONS_UNAVAILABLE";
export class AccountOrganizationError extends Error {
  constructor(readonly code: AccountOrganizationErrorCode) {
    super({ INVALID_API_TOKEN: "Invalid API token", INVALID_QUERY: "Invalid query", INVALID_BODY: "Invalid body",
      ORGANIZATION_CREATE_FORBIDDEN: "You are not allowed to create an organization",
      ORGANIZATION_SLUG_TAKEN: "Organization slug is already taken",
      MEMBERSHIP_NOT_FOUND: "Membership not found",
      ORGANIZATION_LAST_OWNER: "You cannot leave the organization as its only owner",
      ACCOUNT_ORGANIZATIONS_UNAVAILABLE: "Organization operation is temporarily unavailable" }[code]);
    this.name = "AccountOrganizationError";
  }
}

/** Filestor's creation rule, the same as `canCreateOrganization` behind Better
 *  Auth's `allowUserToCreateOrganization` (auth.ts; parity is tested against
 *  the real legacy route). F/3 evaluates it over the locked rows. The setup
 *  flow's one-shot in-process allowance is not consulted. */
export { mayCreateOrganization };

/** F/3 token-native own-account organization directory, slug check and
 *  create (docs/design/api-token-account-organizations.md).
 *
 *  Every operation first revalidates the live user and the token's exact
 *  issuing membership. Create then decides authority again inside one primary
 *  transaction under the owner → memberships lock order, charges its budget
 *  as the leaf lock and inserts the organization and its sole `owner` member
 *  atomically. The actor is always the token's own user: there is no
 *  `userId` selector and no headerless system action. The new organization
 *  never joins the token's immutable binding, and no session is touched. */
export class AccountOrganizationService {
  constructor(
    private readonly reads: AccountOrganizationReadPort,
    private readonly actors: AccountOrganizationActorPort,
    private readonly transactions: AccountOrganizationUnitOfWork,
    private readonly budget: Pick<ApiTokenRateBudgetService, "chargeWithin" | "requireTokenAction">,
    private readonly audit: Pick<SecurityAuditService, "bindAccount">,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  list(identity: AccountOrganizationIdentity): Promise<AccountOrganizationRecord[]> {
    return this.safe(async () => {
      await this.requireLiveActor(identity);
      return this.reads.listForUser(identity.userId);
    });
  }

  /** Exact-slug availability for the create grammar only. Every admitted
   *  check is charged, whatever the answer. */
  checkSlug(identity: AccountOrganizationIdentity, slug: string): Promise<boolean> {
    if (!isAccountOrganizationSlug(slug)) throw new AccountOrganizationError("INVALID_BODY");
    return this.safe(async () => {
      await this.requireLiveActor(identity);
      await this.budget.requireTokenAction("account_organization_slug_check", { userId: identity.userId, tokenId: identity.tokenId }, null);
      return !await this.reads.isSlugOccupied(slug);
    });
  }

  async create(identity: AccountOrganizationIdentity, input: { name: string; slug: string }): Promise<AccountOrganizationCreated> {
    if (!isAccountOrganizationName(input.name) || !isAccountOrganizationSlug(input.slug)) throw new AccountOrganizationError("INVALID_BODY");
    const result = await this.safe(async () => {
      await this.requireLiveActor(identity);
      return this.transactions.run(async ({ organizations, budget }) => {
        // 1. Owner lock: a ban committed while this waits refuses the create.
        //    Every decision time is read after the lock it depends on, so a
        //    wait on a lock can never extend a ban's or the token's validity.
        const owner = await organizations.lockLiveOwner(identity.userId);
        if (!owner || owner.id !== identity.userId || !validReadIdentity(owner, this.clock())) throw new AccountOrganizationError("INVALID_API_TOKEN");
        // 2. Every membership FOR SHARE: the exact binding must still exist,
        //    and the creation predicate is decided on the locked roles, so a
        //    concurrent demotion/removal either is seen or waits for commit.
        const memberships = await organizations.lockMemberships(identity.userId);
        if (memberships.some(row => row.userId !== identity.userId)) throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
        const bound = memberships.find(row => row.id === identity.memberId);
        if (!bound || bound.organizationId !== identity.organizationId || recognizedOrganizationRole(bound.role) === null) {
          throw new AccountOrganizationError("INVALID_API_TOKEN");
        }
        // 3. The presented token row, serialized against revocation by the
        //    owner lock every management revocation takes.
        const caller = await organizations.readCallerToken(identity.tokenId, identity.userId);
        const now = this.clock();
        if (!isLiveCallerToken(caller, identity, now)) throw new AccountOrganizationError("INVALID_API_TOKEN");
        if (!mayCreateOrganization(memberships)) throw new AccountOrganizationError("ORGANIZATION_CREATE_FORBIDDEN");
        // 4. Budget rows last. Charged even if the slug turns out taken.
        await this.budget.chargeWithin(budget, "account_organization_create", { userId: identity.userId, tokenId: identity.tokenId }, null);
        // 5–6. Organization and its sole owner, atomically.
        const organization = await organizations.insertOrganizationIfSlugFree({ id: this.newId(), name: input.name, slug: input.slug, createdAt: now });
        if (!organization) return null;
        if (organization.slug !== input.slug || organization.name !== input.name) throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
        const membership = await organizations.insertOwnerMember({ id: this.newId(), organizationId: organization.id, userId: identity.userId, createdAt: now });
        if (membership.role !== "owner") throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
        return { organization, membership };
      });
    });
    // A taken slug commits only its budget charge and reports the conflict.
    if (!result) throw new AccountOrganizationError("ORGANIZATION_SLUG_TAKEN");
    // Only after the transaction promise resolved, i.e. after COMMIT.
    this.emitCreated(identity);
    return result;
  }

  /** Same predicates as J/1/J/3: live non-banned user, then the token's exact
   *  original membership with a recognized role. */
  private async requireLiveActor(identity: AccountOrganizationIdentity): Promise<void> {
    if (!await isLiveTokenActor(this.actors, identity, this.clock())) throw new AccountOrganizationError("INVALID_API_TOKEN");
  }

  private clock(): Date {
    const now = this.now();
    if (!validDate(now)) throw new AccountOrganizationError("ACCOUNT_ORGANIZATIONS_UNAVAILABLE");
    return new Date(now.getTime());
  }

  private emitCreated(identity: AccountOrganizationIdentity): void {
    try {
      void this.audit.bindAccount({ userId: identity.userId, principal: { kind: "apiToken", tokenId: identity.tokenId } })({
        action: "account.organization.create", outcome: "success",
      }).catch(() => {});
    } catch { /* Best effort: audit never changes the committed outcome. */ }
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
