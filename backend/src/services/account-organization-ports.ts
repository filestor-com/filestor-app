import type { UnitOfWork } from "./unit-of-work";
import type { PrincipalReadRepositoryPort } from "./principal-read-ports";
import type { ApiTokenBudgetTransactionPort } from "./api-token-rate-budget.service";

/** Credential-free facts of the presented, boundary-resolved PAT. No raw
 *  token, digest, session, request or scope list enters the F/3 service. */
export interface AccountOrganizationIdentity {
  readonly userId: string;
  readonly organizationId: string;
  readonly memberId: string;
  readonly tokenId: string;
  readonly expiresAt: Date;
}

/** The explicit organization projection (no Stripe columns, roles or counts). */
export interface AccountOrganizationRecord {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  createdAt: Date;
  metadata: string | null;
}

export interface AccountOrganizationMembershipRecord { id: string; role: "owner"; createdAt: Date }
export interface AccountOrganizationCreated { organization: AccountOrganizationRecord; membership: AccountOrganizationMembershipRecord }

/** Primary reads. Never selects billing columns. */
export interface AccountOrganizationReadPort {
  /** Every organization joined through a `member` row of exactly this user,
   *  `createdAt, id` ascending. */
  listForUser(userId: string): Promise<AccountOrganizationRecord[]>;
  /** One parameterized exact `slug = $1` lookup. */
  isSlugOccupied(slug: string): Promise<boolean>;
}

/** Live identity and exact issuing-membership revalidation reuse F/1's
 *  narrow principal reads, exactly as J/1 and J/3 do. */
export type AccountOrganizationActorPort = Pick<PrincipalReadRepositoryPort, "readPrincipalUser" | "readActorMembership">;

export interface LockedAccountMembership { id: string; organizationId: string; userId: string; role: string }
export interface AccountOrganizationCallerToken {
  id: string; userId: string; organizationId: string; memberId: string; revokedAt: Date | null; expiresAt: Date;
}

/** One primary transaction. Lock order: owner row (FOR UPDATE) → every
 *  membership of the owner (FOR SHARE, id order) → caller token read → budget
 *  rows (leaf) → the new organization and member rows. */
export interface AccountOrganizationTransactionPort {
  /** The owner row lock, returning the locked row's ban facts. */
  lockLiveOwner(userId: string): Promise<{ id: string; banned: boolean | null; banExpires: Date | null } | null>;
  /** Every membership of the user, locked FOR SHARE in one statement. */
  lockMemberships(userId: string): Promise<LockedAccountMembership[]>;
  /** The presented token row (id AND owning user), or null. */
  readCallerToken(tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null>;
  /** `INSERT … ON CONFLICT (slug) DO NOTHING RETURNING`: null when the slug is
   *  taken, including by a concurrent creator that committed first. */
  insertOrganizationIfSlugFree(row: { id: string; name: string; slug: string; createdAt: Date }): Promise<AccountOrganizationRecord | null>;
  insertOwnerMember(row: { id: string; organizationId: string; userId: string; createdAt: Date }): Promise<AccountOrganizationMembershipRecord>;
}
export type AccountOrganizationUnitOfWork = UnitOfWork<{
  organizations: AccountOrganizationTransactionPort; budget: ApiTokenBudgetTransactionPort;
}>;

/** F/2a leave (docs/design/api-token-organization-mutations.md §5): one
 *  primary READ COMMITTED transaction on the root executor, in canonical
 *  order: owner row (FOR UPDATE) → binding, caller token and own-membership
 *  reads (frozen by the owner lock) → target organization (FOR SHARE) → the target org's
 *  member rows that are the actor's or carry `owner` (id order, FOR UPDATE)
 *  → the actor member's token-child session parents (KEY SHARE, MED-597) →
 *  budget rows (leaf) → DELETE of exactly the actor's member row. */
export interface AccountMembershipLeaveTransactionPort {
  lockLiveOwner(userId: string): Promise<{ id: string; banned: boolean | null; banExpires: Date | null } | null>;
  /** The token's exact issuing membership; unlocked, frozen by the owner lock
   *  that every membership deleter holds. */
  readBoundMembership(binding: { memberId: string; userId: string; organizationId: string }): Promise<LockedAccountMembership | null>;
  readCallerToken(tokenId: string, userId: string): Promise<AccountOrganizationCallerToken | null>;
  /** The actor's own member rows in the target organization, unlocked. Their
   *  deletion is frozen by the owner lock every membership deleter holds; a
   *  concurrent join is a benign race. Read BEFORE any lock of the target
   *  organization, so a foreign or unknown organization is never locked. */
  readOwnMemberships(organizationId: string, userId: string): Promise<LockedAccountMembership[]>;
  /** FOR SHARE: false when the organization does not exist. */
  lockOrganization(organizationId: string): Promise<boolean>;
  /** The actor's rows and every row whose role list includes `owner`, in one
   *  statement, `ORDER BY id FOR UPDATE`. */
  lockLeaveCandidates(organizationId: string, userId: string): Promise<LockedAccountMembership[]>;
  lockChildSessionParents(memberId: string): Promise<void>;
  /** Deletes exactly the locked actor row; returns the deleted count. */
  deleteMember(memberId: string): Promise<number>;
}
export type AccountMembershipLeaveUnitOfWork = UnitOfWork<{
  memberships: AccountMembershipLeaveTransactionPort; budget: ApiTokenBudgetTransactionPort;
}>;
