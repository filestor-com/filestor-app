import type {
  OrganizationMemberRead, OrganizationMemberRoleResponse,
  OrganizationPermissionCheckResponse, OrganizationReadResponse, OrganizationMemberListResponse,
} from "@filestor/shared/organization-reads";
import type {
  OrganizationMemberResult, OrganizationPermissionResult, OrganizationRoleResult, OrganizationSummaryRecord, OrganizationMembersResult,
} from "../../services/organization-read-ports";

export function presentOrganization(result: OrganizationSummaryRecord): OrganizationReadResponse {
  return { id: result.id, name: result.name, slug: result.slug, logo: result.logo,
    createdAt: result.createdAt.toISOString(), metadata: result.metadata };
}
export function presentOrganizationMember(result: OrganizationMemberResult): OrganizationMemberRead {
  return {
    id: result.id, organizationId: result.organizationId, userId: result.userId,
    role: result.role, recognizedRole: result.recognizedRole, createdAt: result.createdAt.toISOString(),
    user: { id: result.user.id, name: result.user.name, email: result.user.email, image: result.user.image },
  };
}
export function presentOrganizationRole(result: OrganizationRoleResult): OrganizationMemberRoleResponse {
  return { organizationId: result.organizationId, userId: result.userId,
    role: result.role, recognizedRole: result.recognizedRole };
}
export function presentOrganizationPermissions(result: OrganizationPermissionResult): OrganizationPermissionCheckResponse {
  return { organizationId: result.organizationId, userId: result.userId,
    basis: "organization-role", success: result.success, error: null };
}

export function presentOrganizationMembers(result: OrganizationMembersResult): OrganizationMemberListResponse {
  return { organizationId: result.organizationId, members: result.members.map(presentOrganizationMember),
    total: result.total, limit: result.limit, offset: result.offset };
}
