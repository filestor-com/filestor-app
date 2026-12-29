import { isReservedRelativePath } from "@filestor/shared/paths";
import type { GroupRepository } from "./group-ports";
import type { RootRepository } from "./root-ports";
import type { RequestContext } from "./request-context";
import { AUDIT_ACTIONS } from "./audit.service";
import { ForbiddenError, ValidationError } from "./errors";
import { hasPermission } from "../permissions";

// Group grants are read-scope only (see AclService): they decide what a
// viewer can see on a restricted root and never grant writes. "viewer" is
// the only level; migration 0034 converted older editor/admin grants and
// a CHECK constraint keeps it that way.
const ALLOWED_PERMISSIONS = new Set(["viewer"]);

export type {
  Group,
  GroupAclRow,
  GroupMemberRow,
  GroupWithDetails,
} from "./group-ports";
import type { Group, GroupAclRow, GroupMemberRow, GroupWithDetails } from "./group-ports";

/**
 * Normalize a user-supplied folder path for an ACL grant.
 *   - Empty / "/" / whitespace → "" (whole root).
 *   - Collapses repeated slashes, strips leading + trailing slashes.
 *   - Rejects `..` segments and NUL bytes.
 */
export function normalizeAclPath(input: string): string {
  if (!input) return "";
  const collapsed = input.trim().replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
  if (!collapsed) return "";
  if (/\0/.test(collapsed)) throw new ValidationError("path must not contain NUL bytes");
  for (const seg of collapsed.split("/")) {
    if (seg === "..") throw new ValidationError("path must not contain '..' segments");
  }
  return collapsed;
}

export interface GroupServiceDeps {
  groupRepository: GroupRepository;
  /** Root tenancy check for setAcl — a group in this org may only grant
   *  ACLs on roots the same org owns. */
  rootRepository: RootRepository;
}

export class GroupService {
  private readonly groupRepository: GroupRepository;
  private readonly rootRepository: RootRepository;

  constructor(deps: GroupServiceDeps) {
    this.groupRepository = deps.groupRepository;
    this.rootRepository = deps.rootRepository;
  }

  // ------------------------------------------------------------------
  // Use-cases (route-facing: take RequestContext, enforce permissions,
  // emit audit, return domain objects)
  // ------------------------------------------------------------------

  /** Caller must hold member:create. The routes ALSO pass this gate to
   *  authenticate({permission}) so a viewer gets 403 before the billing
   *  gate can answer 402 (the pre-refactor precedence); this assert is
   *  the service-level backstop for any caller that skips the route. */
  private assertCanManageGroups(ctx: RequestContext): void {
    if (!hasPermission(ctx.member.role, { member: ["create"] })) {
      throw new ForbiddenError();
    }
  }

  async listGroups(ctx: RequestContext): Promise<GroupWithDetails[]> {
    this.assertCanManageGroups(ctx);
    return this.listByOrganization(ctx.organizationId);
  }

  async createGroup(ctx: RequestContext, name: string): Promise<Group> {
    this.assertCanManageGroups(ctx);
    const created = await this.create(ctx.organizationId, name);
    void ctx.audit({
      action: AUDIT_ACTIONS.GroupCreate,
      targetType: "group",
      targetId: created.id,
      metadata: { name },
    });
    return created;
  }

  /** `boundDelete`: see RootService.deleteRoot (J/4.2 A.11). */
  async deleteGroup(ctx: RequestContext, id: string, boundDelete?: () => Promise<void>): Promise<void> {
    this.assertCanManageGroups(ctx);
    if (boundDelete) await boundDelete();
    else await this.delete(id, ctx.organizationId);
    void ctx.audit({
      action: AUDIT_ACTIONS.GroupDelete,
      targetType: "group",
      targetId: id,
    });
  }

  async listGroupMembers(ctx: RequestContext, groupId: string): Promise<GroupMemberRow[]> {
    this.assertCanManageGroups(ctx);
    return this.listMembers(groupId, ctx.organizationId);
  }

  async addGroupMember(ctx: RequestContext, groupId: string, userId: string): Promise<void> {
    this.assertCanManageGroups(ctx);
    await this.addMember(groupId, ctx.organizationId, userId);
    void ctx.audit({
      action: AUDIT_ACTIONS.GroupMemberAdd,
      targetType: "group",
      targetId: groupId,
      metadata: { addedUserId: userId },
    });
  }

  async removeGroupMember(ctx: RequestContext, groupId: string, userId: string): Promise<void> {
    this.assertCanManageGroups(ctx);
    await this.removeMember(groupId, ctx.organizationId, userId);
    void ctx.audit({
      action: AUDIT_ACTIONS.GroupMemberRemove,
      targetType: "group",
      targetId: groupId,
      metadata: { removedUserId: userId },
    });
  }

  async listGroupAcls(ctx: RequestContext, groupId: string): Promise<GroupAclRow[]> {
    this.assertCanManageGroups(ctx);
    return this.listAcls(groupId, ctx.organizationId);
  }

  async grantAcl(
    ctx: RequestContext,
    groupId: string,
    rootId: string,
    permission: string,
    path: string,
  ): Promise<void> {
    this.assertCanManageGroups(ctx);
    await this.setAcl(groupId, ctx.organizationId, rootId, permission, path);
    void ctx.audit({
      action: AUDIT_ACTIONS.AclGrant,
      targetType: "group",
      targetId: groupId,
      metadata: { rootId, path, permission },
    });
  }

  async revokeAcl(
    ctx: RequestContext,
    groupId: string,
    rootId: string,
    path: string,
  ): Promise<void> {
    this.assertCanManageGroups(ctx);
    await this.removeAcl(groupId, ctx.organizationId, rootId, path);
    void ctx.audit({
      action: AUDIT_ACTIONS.AclRevoke,
      targetType: "group",
      targetId: groupId,
      metadata: { rootId, path },
    });
  }

  // ------------------------------------------------------------------
  // Domain operations (persistence delegates to GroupRepository)
  // ------------------------------------------------------------------

  // Not-found cases throw ValidationError (400), not NotFoundError (404):
  // the groups API has always answered a missing group/root with 400 and
  // this message, and the frontend relies on that contract.
  private async requireGroupInOrganization(groupId: string, organizationId: string): Promise<Group> {
    const group = await this.findById(groupId, organizationId);
    if (!group) throw new ValidationError("Group not found in this organization");
    return group;
  }

  async create(organizationId: string, name: string): Promise<Group> {
    const trimmed = name.trim();
    if (!trimmed) throw new ValidationError("Group name is required");
    if (trimmed.length > 100) throw new ValidationError("Group name is too long (max 100 chars)");

    const id = crypto.randomUUID();
    const createdAt = new Date();
    await this.groupRepository.insertGroup({ id, organizationId, name: trimmed, createdAt });
    return { id, organizationId, name: trimmed, createdAt: createdAt.getTime() };
  }

  async findById(id: string, organizationId?: string): Promise<Group | null> {
    return this.groupRepository.findGroupById(id, organizationId);
  }

  async listByOrganization(organizationId: string): Promise<GroupWithDetails[]> {
    return this.groupRepository.listGroupsWithCounts(organizationId);
  }

  async delete(id: string, organizationId: string): Promise<void> {
    await this.groupRepository.deleteGroup(id, organizationId);
  }

  // --- Membership -----------------------------------------------------------

  async addMember(groupId: string, organizationId: string, userId: string): Promise<void> {
    // Tenancy gate: the group must belong to the calling org AND the user
    // must be a member of that same org. Without these checks, an admin in
    // one org could grant access to a user from another org.
    await this.requireGroupInOrganization(groupId, organizationId);

    if (!(await this.groupRepository.isOrgMember(userId, organizationId))) {
      throw new ValidationError("User is not a member of this organization");
    }

    await this.groupRepository.insertGroupMember(groupId, userId);
  }

  async removeMember(groupId: string, organizationId: string, userId: string): Promise<void> {
    await this.requireGroupInOrganization(groupId, organizationId);
    await this.groupRepository.deleteGroupMember(groupId, userId);
  }

  async listMembers(groupId: string, organizationId: string): Promise<GroupMemberRow[]> {
    return this.groupRepository.listMembersWithUser(groupId, organizationId);
  }

  // --- ACL ------------------------------------------------------------------

  async setAcl(
    groupId: string,
    organizationId: string,
    rootId: string,
    permission: string,
    path: string = "",
  ): Promise<void> {
    if (!ALLOWED_PERMISSIONS.has(permission)) {
      throw new ValidationError('permission must be "viewer" — group grants are read-only');
    }
    const normalizedPath = normalizeAclPath(path);
    // The reserved `.filestor/` directory is not a Files folder and cannot be
    // granted (docs/design/board-storage-sqlite-r2.md section 7). Revoking an
    // older grant on it still works: removal only normalizes.
    if (isReservedRelativePath(normalizedPath)) throw new ValidationError("path must not be inside the reserved '.filestor' folder");

    await this.requireGroupInOrganization(groupId, organizationId);

    const root = await this.rootRepository.findById(rootId, organizationId);
    if (!root) throw new ValidationError("Root not found in this organization");

    // Upsert: same (group, root, path) is idempotent; a different `path`
    // creates a new row so a group can be granted several folders.
    await this.groupRepository.upsertAcl({
      groupId,
      rootId,
      path: normalizedPath,
      permission,
    });
  }

  async removeAcl(
    groupId: string,
    organizationId: string,
    rootId: string,
    path: string = "",
  ): Promise<void> {
    const normalizedPath = normalizeAclPath(path);
    await this.requireGroupInOrganization(groupId, organizationId);
    await this.groupRepository.deleteAcl(groupId, rootId, normalizedPath);
  }

  async listAcls(groupId: string, organizationId: string): Promise<GroupAclRow[]> {
    return this.groupRepository.listAclsWithRootName(groupId, organizationId);
  }
}
