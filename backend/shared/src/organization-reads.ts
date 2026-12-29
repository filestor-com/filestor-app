import type { OrganizationSummary } from "./contracts";
import type { OrganizationRole } from "./contracts";
import type { statement } from "./permissions";

export interface OrganizationReadResponse extends OrganizationSummary {
  logo: string | null;
  /** Stored tenant-visible text, including historical or malformed JSON. */
  metadata: string | null;
}

export interface OrganizationMemberRead {
  id: string;
  organizationId: string;
  userId: string;
  role: string;
  recognizedRole: OrganizationRole | null;
  createdAt: string;
  user: { id: string; name: string; email: string; image: string | null };
}

export interface OrganizationMemberRoleResponse {
  organizationId: string;
  userId: string;
  role: string;
  recognizedRole: OrganizationRole | null;
}

/** SDK vocabulary. Unknown wire resource/action names yield success:false. */
export type OrganizationPermissions = {
  [Resource in keyof typeof statement]?: Array<(typeof statement)[Resource][number]>;
};

export interface OrganizationPermissionCheckRequest {
  permissions: OrganizationPermissions;
}

/** Role policy only: does not establish PAT scopes, billing, ACLs or action proof. */
export interface OrganizationPermissionCheckResponse {
  organizationId: string;
  userId: string;
  basis: "organization-role";
  success: boolean;
  error: null;
}

/** Closed member-column query vocabulary. filterValue on the HTTP wire is
 * one JSON string or string array, URL-encoded once by the client. */
export const ORGANIZATION_MEMBER_FIELDS = ['id', 'organizationId', 'userId', 'role', 'createdAt'] as const;
export type OrganizationMemberField = typeof ORGANIZATION_MEMBER_FIELDS[number];
export const ORGANIZATION_MEMBER_FILTER_OPERATORS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'in', 'not_in', 'contains', 'starts_with', 'ends_with'] as const;
export type OrganizationMemberFilterOperator = typeof ORGANIZATION_MEMBER_FILTER_OPERATORS[number];
type MemberListPagination = {
  limit?: number;
  offset?: number;
  sortBy?: OrganizationMemberField;
  sortDirection?: 'asc' | 'desc';
};
type MemberScalarOperator = Exclude<OrganizationMemberFilterOperator, 'in' | 'not_in'>;
/** All filter fields travel together. Dates remain timezone-qualified strings
 * on the wire; the server validates calendar fields before Date conversion. */
export type OrganizationMemberListQuery = MemberListPagination & (
  | { filterField?: never; filterOperator?: never; filterValue?: never }
  | { filterField: Exclude<OrganizationMemberField, 'createdAt'>; filterOperator: MemberScalarOperator; filterValue: string }
  | { filterField: 'createdAt'; filterOperator: Exclude<MemberScalarOperator, 'contains' | 'starts_with' | 'ends_with'>; filterValue: string }
  | { filterField: OrganizationMemberField; filterOperator: 'in' | 'not_in'; filterValue: string[] }
);
export interface OrganizationMemberListResponse {
  organizationId: string;
  members: OrganizationMemberRead[];
  total: number;
  limit: number;
  offset: number;
}
