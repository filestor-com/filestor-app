import { roles } from "@filestor/shared/permissions";
import { isAccountOrganizationName, isAccountOrganizationSlug } from "../../shared/src/account-organizations";
import type { AccountOrganizationRecord } from "./account-organization-ports";
import type {
  OrganizationDeletionPrecheckPort, OrganizationDeletionUnitOfWork,
  OrganizationMutationActorPort, OrganizationMutationIdentity, OrganizationSettingsChange, OrganizationSettingsUnitOfWork,
} from "./organization-mutation-ports";
import type { ApiTokenActionReviewedState } from "./api-token-action-proof-ports";
import { ApiTokenActionProofError } from "./api-token-action-proof.service";
import type { SecurityAuditService } from "./security-audit.service";
import { organizationCascadeIds } from "../utils/organization-prestate";
import { ApiTokenBudgetError, type ApiTokenRateBudgetService } from "./api-token-rate-budget.service";
import { AUDIT_ACTIONS } from "./audit.service";
import type { AuditEmit } from "./request-context";
import { recognizedOrganizationRole, validReadIdentity } from "./principal-read.service";
import { isLiveCallerToken, isLiveTokenActor, validDate } from "./organization-token-actor";

export type OrganizationMutationErrorCode = "INVALID_API_TOKEN" | "INVALID_QUERY" | "INVALID_BODY" | "FORBIDDEN"
  | "ORGANIZATION_SLUG_TAKEN" | "ORGANIZATION_NOT_EMPTY" | "ORGANIZATION_BILLING_UNVERIFIED" | "ACTION_REAUTH_REQUIRED"
  | "ORGANIZATION_MUTATION_UNAVAILABLE";
export class OrganizationMutationError extends Error {
  constructor(readonly code: OrganizationMutationErrorCode) {
    super({ INVALID_API_TOKEN: "Invalid API token", INVALID_QUERY: "Invalid query", INVALID_BODY: "Invalid body",
      FORBIDDEN: "You are not allowed to change this organization",
      ORGANIZATION_SLUG_TAKEN: "Organization slug is already taken",
      ORGANIZATION_NOT_EMPTY: "Remove every root, agent, group and share link before deleting the organization",
      ORGANIZATION_BILLING_UNVERIFIED: "Deletion needs verified evidence that every subscription and paid period has ended",
      ACTION_REAUTH_REQUIRED: "Fresh human authentication is required",
      ORGANIZATION_MUTATION_UNAVAILABLE: "Organization operation is temporarily unavailable" }[code]);
    this.name = "OrganizationMutationError";
  }
}

/** Exactly what the role grants: the static Better Auth permission the route
 *  policy names, re-evaluated on the row locked by the mutation itself. */
function authorizes(role: string, permission: { organization: string[] }): boolean {
  const known = recognizedOrganizationRole(role);
  return known !== null && roles[known].authorize(permission as never).success === true;
}

/** Validates the closed update before any database work (F/3 create grammar). */
export function validOrganizationSettingsChange(change: OrganizationSettingsChange): boolean {
  const keys = Object.keys(change);
  if (keys.length === 0 || keys.some(key => key !== "name" && key !== "slug")) return false;
  if (Object.hasOwn(change, "name") && !isAccountOrganizationName(change.name)) return false;
  if (Object.hasOwn(change, "slug") && !isAccountOrganizationSlug(change.slug)) return false;
  return true;
}

/** F/2 token-native bound-organization mutations
 *  (docs/design/api-token-organization-mutations.md). The target is always the
 *  token's bound organization: no organization, user or metadata selector is
 *  accepted, and no Better Auth endpoint or headerless system action runs.
 *  Every authority decision is taken again inside the mutation's own primary
 *  transaction, on rows it locked in canonical order, at a clock read after
 *  the lock it depends on. */
export class OrganizationMutationService {
  constructor(
    private readonly actors: OrganizationMutationActorPort,
    private readonly settings: OrganizationSettingsUnitOfWork,
    private readonly budget: Pick<ApiTokenRateBudgetService, "chargeWithin">,
    private readonly now: () => Date = () => new Date(),
    /** F/2b deletion collaborators; absent compositions refuse deletion. */
    private readonly deletion: {
      readonly precheck: OrganizationDeletionPrecheckPort;
      readonly unitOfWork: OrganizationDeletionUnitOfWork;
      readonly accountAudit: Pick<SecurityAuditService, "bindAccount">;
    } | null = null,
  ) {}

  /** §7.2: the unlocked pre-gate snapshot, so no human is asked to approve a
   *  deletion that cannot run. The execution transaction repeats both. */
  async precheckDelete(identity: OrganizationMutationIdentity): Promise<void> {
    const deletion = this.deletion;
    if (!deletion) throw new OrganizationMutationError("ORGANIZATION_MUTATION_UNAVAILABLE");
    await this.safe(async () => {
      // Evidence first: in production it is always `unverified`, so a refused
      // deletion never pays for the dependent counts or learns emptiness.
      if (await deletion.precheck.billingEvidence(identity.organizationId) !== "ended") throw new OrganizationMutationError("ORGANIZATION_BILLING_UNVERIFIED");
      if (await deletion.precheck.countBlockingDependents(identity.organizationId) !== 0) throw new OrganizationMutationError("ORGANIZATION_NOT_EMPTY");
    });
  }

  /** §7.3: the redeemed deletion of the bound organization, inside MED-597's
   *  ordered transaction. Every decision is taken on the rows it locked, at a
   *  clock read after its last lock wait, and the reviewed member/invitation
   *  set must still be exactly the approved one. Self-destructive: the
   *  cascade removes the presenting token. */
  async delete(identity: OrganizationMutationIdentity, reviewed: ApiTokenActionReviewedState | undefined): Promise<void> {
    const deletion = this.deletion;
    if (!deletion) throw new OrganizationMutationError("ORGANIZATION_MUTATION_UNAVAILABLE");
    // Defense in depth: only a redeemed proof supplies the verifier.
    if (!reviewed || reviewed.operationId !== "organization.bound.delete") throw new OrganizationMutationError("ACTION_REAUTH_REQUIRED");
    await this.safe(async () => {
      if (!await isLiveTokenActor(this.actors, identity, this.clock())) throw new OrganizationMutationError("INVALID_API_TOKEN");
      const deleted = await deletion.unitOfWork.deleteOrganization(identity.organizationId, async port => {
        const owner = await port.readOwner(identity.userId);
        if (!owner || owner.id !== identity.userId || !validReadIdentity(owner, this.clock())) throw new OrganizationMutationError("INVALID_API_TOKEN");
        const members = port.lockedMembers();
        const member = members.find(row => row.id === identity.memberId);
        if (!member || member.userId !== identity.userId || member.organizationId !== identity.organizationId
          || recognizedOrganizationRole(member.role) === null) throw new OrganizationMutationError("INVALID_API_TOKEN");
        if (!isLiveCallerToken(await port.readCallerToken(identity.tokenId, identity.userId), identity, this.clock())) {
          throw new OrganizationMutationError("INVALID_API_TOKEN");
        }
        if (!authorizes(member.role, { organization: ["delete"] })) throw new OrganizationMutationError("FORBIDDEN");
        if (await port.countBlockingDependents() !== 0) throw new OrganizationMutationError("ORGANIZATION_NOT_EMPTY");
        // The reviewed impact: exactly the approved member and invitation set.
        reviewed.verify(organizationCascadeIds(members.map(row => row.id), await port.invitationIds()));
        if (await port.billingEvidence() !== "ended") throw new OrganizationMutationError("ORGANIZATION_BILLING_UNVERIFIED");
      });
      if (!deleted) throw new OrganizationMutationError("INVALID_API_TOKEN");
    });
    // After COMMIT only; the organization and its own log are gone (§8).
    try {
      void deletion.accountAudit.bindAccount({ userId: identity.userId, principal: { kind: "apiToken", tokenId: identity.tokenId } })({
        action: "account.organization.delete", outcome: "success",
      }).catch(() => {});
    } catch { /* Best effort: audit never changes the committed outcome. */ }
  }

  /** §3: name and/or slug of the bound organization. */
  async update(identity: OrganizationMutationIdentity, change: OrganizationSettingsChange, audit: AuditEmit): Promise<AccountOrganizationRecord> {
    if (!validOrganizationSettingsChange(change)) throw new OrganizationMutationError("INVALID_BODY");
    const input: OrganizationSettingsChange = Object.freeze({
      ...(Object.hasOwn(change, "name") ? { name: change.name } : {}),
      ...(Object.hasOwn(change, "slug") ? { slug: change.slug } : {}),
    });
    const result = await this.safe(async () => {
      if (!await isLiveTokenActor(this.actors, identity, this.clock())) throw new OrganizationMutationError("INVALID_API_TOKEN");
      return this.settings.run(async ({ organizations, budget }) => {
        // 1. Owner row: a ban committed while this waits refuses the update.
        const owner = await organizations.lockLiveOwner(identity.userId);
        if (!owner || owner.id !== identity.userId || !validReadIdentity(owner, this.clock())) throw new OrganizationMutationError("INVALID_API_TOKEN");
        // 2. The bound organization, before any member row (canonical order).
        const organization = await organizations.lockOrganization(identity.organizationId);
        if (!organization || organization.id !== identity.organizationId) throw new OrganizationMutationError("INVALID_API_TOKEN");
        // 3. The exact bound member FOR SHARE: a demotion committed before the
        //    lock is seen here; one attempted after it waits for this commit.
        const member = await organizations.lockBoundMember({ memberId: identity.memberId, userId: identity.userId, organizationId: identity.organizationId });
        if (!member || member.id !== identity.memberId || member.userId !== identity.userId || member.organizationId !== identity.organizationId
          || recognizedOrganizationRole(member.role) === null) throw new OrganizationMutationError("INVALID_API_TOKEN");
        // 4. The presented token row, at a clock read after every lock wait.
        if (!isLiveCallerToken(await organizations.readCallerToken(identity.tokenId, identity.userId), identity, this.clock())) {
          throw new OrganizationMutationError("INVALID_API_TOKEN");
        }
        if (!authorizes(member.role, { organization: ["update"] })) throw new OrganizationMutationError("FORBIDDEN");
        // 5. Budget rows last; a slug conflict below stays charged.
        await this.budget.chargeWithin(budget, "organization_update", { userId: identity.userId, tokenId: identity.tokenId }, null);
        // 6. The UPDATE in a savepoint.
        const updated = await organizations.updateOrganization(identity.organizationId, input);
        if (updated === "slug-taken") return null;
        if (updated.id !== identity.organizationId || (input.name !== undefined && updated.name !== input.name)
          || (input.slug !== undefined && updated.slug !== input.slug)) throw new OrganizationMutationError("ORGANIZATION_MUTATION_UNAVAILABLE");
        return updated;
      });
    });
    // The taken slug committed only its budget charge.
    if (!result) throw new OrganizationMutationError("ORGANIZATION_SLUG_TAKEN");
    // After COMMIT; field names only, never the values (§8).
    this.emit(audit, { action: AUDIT_ACTIONS.OrganizationUpdate, targetType: "organization", targetId: identity.organizationId,
      metadata: { fields: Object.keys(input).sort() } });
    return result;
  }

  private emit(audit: AuditEmit, event: Parameters<AuditEmit>[0]): void {
    try { void Promise.resolve(audit(event)).catch(() => {}); }
    catch { /* Best effort: audit never changes the committed outcome. */ }
  }

  private clock(): Date {
    const now = this.now();
    if (!validDate(now)) throw new OrganizationMutationError("ORGANIZATION_MUTATION_UNAVAILABLE");
    return new Date(now.getTime());
  }

  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      // Fresh error objects: no driver message, cause or parameters escape.
      if (error instanceof OrganizationMutationError) throw new OrganizationMutationError(error.code);
      if (error instanceof ApiTokenBudgetError) throw new ApiTokenBudgetError(error.code, error.retryAfter);
      // The reviewed-state verifier's definite "not executed" (409).
      if (error instanceof ApiTokenActionProofError) throw new ApiTokenActionProofError(error.code);
      throw new OrganizationMutationError("ORGANIZATION_MUTATION_UNAVAILABLE");
    }
  }
}
