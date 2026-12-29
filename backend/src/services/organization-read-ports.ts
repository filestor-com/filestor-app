import type { OrganizationMemberField, OrganizationMemberFilterOperator } from "@filestor/shared/organization-reads";
import type { OrganizationRole } from "@filestor/shared/contracts";
import type { ActorMembershipLookup, ActorMembershipRecord } from "./principal-read-ports";
import type { OrganizationInvitationRecord } from "./organization-invitation-ports";

export interface OrganizationSummaryRecord {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  createdAt: Date;
  metadata: string | null;
}

export interface OrganizationMemberRecord {
  id: string;
  organizationId: string;
  userId: string;
  role: string;
  createdAt: Date;
  user: { id: string; name: string; email: string; image: string | null };
}

export interface OrganizationMemberResult extends OrganizationMemberRecord {
  recognizedRole: OrganizationRole | null;
}

export interface OrganizationRoleResult {
  organizationId: string;
  userId: string;
  role: string;
  recognizedRole: OrganizationRole | null;
}

export interface OrganizationPermissionResult {
  organizationId: string;
  userId: string;
  success: boolean;
}

export type OrganizationMemberFilter =
  | { readonly field: Exclude<OrganizationMemberField, 'createdAt'>; readonly operator: Exclude<OrganizationMemberFilterOperator, 'in' | 'not_in'>; readonly value: string }
  | { readonly field: Exclude<OrganizationMemberField, 'createdAt'>; readonly operator: 'in' | 'not_in'; readonly value: readonly string[] }
  | { readonly field: 'createdAt'; readonly operator: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte'; readonly value: Date }
  | { readonly field: 'createdAt'; readonly operator: 'in' | 'not_in'; readonly value: readonly Date[] };
export interface OrganizationMemberQuery {
  readonly limit: number;
  readonly offset: number;
  readonly sortBy: OrganizationMemberField;
  readonly sortDirection: 'asc' | 'desc';
  readonly filter?: OrganizationMemberFilter;
}
export interface OrganizationMembersPage {
  members: OrganizationMemberRecord[];
  total: number;
}
export interface OrganizationMembersResult {
  organizationId: string;
  members: OrganizationMemberResult[];
  total: number;
  limit: number;
  offset: number;
}

/** G/1 invitation list (docs/design/api-token-invitations-membership.md §3). */
export interface OrganizationInvitationQuery { readonly limit: number; readonly offset: number }
export interface OrganizationInvitationsPage { invitations: OrganizationInvitationRecord[]; total: number }
export interface OrganizationInvitationReadResult extends OrganizationInvitationRecord {
  /** Null unless the actor's live role may cancel invitations (the ID is the public accept capability). */
  readonly visibleId: string | null;
  readonly expired: boolean;
}
export interface OrganizationInvitationsResult {
  organizationId: string;
  invitations: OrganizationInvitationReadResult[];
  idsWithheld: boolean;
  total: number;
  limit: number;
  offset: number;
}

export interface OrganizationReadRepositoryPort {
  readActorMembership(input: ActorMembershipLookup): Promise<ActorMembershipRecord | null>;
  readOrganizationSummary(organizationId: string): Promise<OrganizationSummaryRecord | null>;
  readMemberByUser(input: { organizationId: string; userId: string }): Promise<OrganizationMemberRecord | null>;
  /** One primary statement snapshot, including a total for out-of-range pages. */
  listMembersPage(input: { organizationId: string; query: OrganizationMemberQuery }): Promise<OrganizationMembersPage>;
}

/** G/1 §3: the invitation page, owned by the invitation repository. */
export interface OrganizationInvitationReadPort {
  /** One primary statement snapshot: newest first, with the total. */
  listInvitationsPage(input: { organizationId: string; query: OrganizationInvitationQuery }): Promise<OrganizationInvitationsPage>;
}
