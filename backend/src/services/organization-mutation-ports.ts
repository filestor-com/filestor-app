import type { UnitOfWork } from "./unit-of-work";
import type { ApiTokenBudgetTransactionPort } from "./api-token-rate-budget.service";
import type {
  AccountOrganizationActorPort, AccountOrganizationCallerToken, AccountOrganizationIdentity, AccountOrganizationRecord, LockedAccountMembership,
} from "./account-organization-ports";

/** F/2 bound-organization mutations (docs/design/api-token-organization-mutations.md).
 *  The same credential-free facts of the presented, boundary-resolved PAT as
 *  F/3: no raw token, digest, session, request or scope list. */
export type OrganizationMutationIdentity = AccountOrganizationIdentity;
export type OrganizationMutationActorPort = AccountOrganizationActorPort;

/** The closed, validated update: at least one member. */
export interface OrganizationSettingsChange { readonly name?: string; readonly slug?: string }

/** One primary READ COMMITTED transaction, in canonical order: owner row
 *  (FOR UPDATE) → bound organization (FOR UPDATE) → bound member (FOR SHARE)
 *  → caller token read → budget rows (leaf) → the UPDATE in a savepoint. */
export interface OrganizationSettingsTransactionPort {
  lockLiveOwner(userId: string): Promise<{ id: string; banned: boolean | null; banExpires: Date | null } | null>;
  lockOrganization(organizationId: string): Promise<AccountOrganizationRecord | null>;
  /** Exactly the binding's member row (ID, user and organization), FOR SHARE. */
  lockBoundMember(binding: { memberId: string; userId: string; organizationId: string }): Promise<LockedAccountMembership | null>;
  readCallerToken(tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null>;
  /** The UPDATE in a savepoint: `slug-taken` when the unique slug index
   *  refuses it (the savepoint is rolled back; the transaction continues). */
  updateOrganization(organizationId: string, change: OrganizationSettingsChange): Promise<AccountOrganizationRecord | "slug-taken">;
}
export type OrganizationSettingsUnitOfWork = UnitOfWork<{
  organizations: OrganizationSettingsTransactionPort; budget: ApiTokenBudgetTransactionPort;
}>;

/** F/2b workspace-deletion billing evidence (docs/design/api-token-organization-mutations.md
 *  §7.4): local-database evidence only, read on the deletion transaction's
 *  executor after the organization lock (or, for the pre-gate snapshot, on a
 *  plain read). `ended` only with authoritative evidence that every relevant
 *  current and displaced subscription and its paid period have ended;
 *  anything else is `unverified` and fails closed. */
export type OrganizationDeletionBillingEvidence = "ended" | "unverified";

/** Unlocked pre-gate snapshot (§7.2): no lock, no write. */
export interface OrganizationDeletionPrecheckPort {
  /** Roots, agents, groups and share links that still belong to the org. */
  countBlockingDependents(organizationId: string): Promise<number>;
  billingEvidence(organizationId: string): Promise<OrganizationDeletionBillingEvidence>;
}

/** Reads inside MED-597's ordered organization deletion, after its owner,
 *  organization FOR UPDATE, member and session-parent locks (§7.3). */
export interface OrganizationDeletionTransactionPort {
  /** Member rows the deletion locked (every member of the organization). */
  lockedMembers(): readonly LockedAccountMembership[];
  /** A member's user row (already locked FOR UPDATE by the deletion). */
  readOwner(userId: string): Promise<{ id: string; banned: boolean | null; banExpires: Date | null } | null>;
  readCallerToken(tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null>;
  /** Frozen by the organization lock: an invitation insert needs KEY SHARE on it. */
  invitationIds(): Promise<string[]>;
  countBlockingDependents(): Promise<number>;
  billingEvidence(): Promise<OrganizationDeletionBillingEvidence>;
}
export interface OrganizationDeletionUnitOfWork {
  /** MED-597's ordered deletion with `decide` as its verification hook: a
   *  throw rolls everything back and deletes nothing. May run `decide` again
   *  after a concurrent join (bounded retry); `decide` must be side-effect free. */
  deleteOrganization(organizationId: string, decide: (port: OrganizationDeletionTransactionPort) => Promise<void>): Promise<boolean>;
}
