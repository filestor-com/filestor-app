// Ports owned by the groups/ACL slice. GroupService depends on these
// interfaces; the Drizzle implementations live in db/repositories/ and
// import them via `import type` (the only service→repository edge the
// layer rules allow, and it points the other way).
//
// The repository encapsulates every table the groups domain touches —
// `group`, `group_member`, `group_acl`, plus read-only joins into
// `user` (member display names/emails), `member` (org-tenancy check for
// addMember), and `root` (root names on listed ACL rows). The root
// TENANCY check for setAcl is separate: it goes through RootRepository
// since that port already exists.

export interface Group {
  id: string;
  organizationId: string;
  name: string;
  createdAt: number;
}

export interface GroupMemberRow {
  userId: string;
  userName: string | null;
  userEmail: string | null;
  createdAt: number;
}

export interface GroupAclRow {
  rootId: string;
  rootName: string | null;
  /** Folder path within the root the ACL applies to. "" = whole root. */
  path: string;
  /** Grants are read-scope only (migration 0034's CHECK). */
  permission: "viewer";
  createdAt: number;
}

export interface GroupWithDetails extends Group {
  memberCount: number;
  aclCount: number;
}

export interface GroupRepository {
  findGroupById(id: string, organizationId?: string): Promise<Group | null>;
  /** Groups with member/acl counts — batched so a large org doesn't
   *  issue N+1 queries. */
  listGroupsWithCounts(organizationId: string): Promise<GroupWithDetails[]>;
  insertGroup(row: { id: string; organizationId: string; name: string; createdAt: Date }): Promise<void>;
  deleteGroup(id: string, organizationId: string): Promise<void>;

  /** True when userId is a member of organizationId — the addMember
   *  tenancy gate that keeps cross-org users out of groups. */
  isOrgMember(userId: string, organizationId: string): Promise<boolean>;
  insertGroupMember(groupId: string, userId: string): Promise<void>;
  deleteGroupMember(groupId: string, userId: string): Promise<void>;
  /** Members joined to user rows, scoped to the group's organization. */
  listMembersWithUser(groupId: string, organizationId: string): Promise<GroupMemberRow[]>;

  /** Same (group, root, path) replaces the existing permission; a
   *  different path creates a new row. */
  upsertAcl(row: { groupId: string; rootId: string; path: string; permission: string }): Promise<void>;
  deleteAcl(groupId: string, rootId: string, path: string): Promise<void>;
  /** ACL rows joined to root names, scoped to the group's organization. */
  listAclsWithRootName(groupId: string, organizationId: string): Promise<GroupAclRow[]>;
}
