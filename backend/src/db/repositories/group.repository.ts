import { and, eq, inArray } from "drizzle-orm";
import {
  group as groupTable,
  groupAcl as groupAclTable,
  groupMember as groupMemberTable,
  root as rootTable,
} from "../app-schema";
import { member as memberTable, user as userTable } from "../auth-schema";
import type { DbExecutor } from "../executor";
import type {
  Group,
  GroupAclRow,
  GroupMemberRow,
  GroupRepository,
  GroupWithDetails,
} from "../../services/group-ports";

export class DrizzleGroupRepository implements GroupRepository {
  constructor(private readonly db: DbExecutor) {}

  async findGroupById(id: string, organizationId?: string): Promise<Group | null> {
    const row = await this.db
      .select()
      .from(groupTable)
      .where(
        organizationId
          ? and(eq(groupTable.id, id), eq(groupTable.organizationId, organizationId))
          : eq(groupTable.id, id),
      )
      .limit(1)
      .then((rows) => rows[0]);
    return row ? { ...row, createdAt: row.createdAt.getTime() } : null;
  }

  async listGroupsWithCounts(organizationId: string): Promise<GroupWithDetails[]> {
    const groups = await this.db
      .select()
      .from(groupTable)
      .where(eq(groupTable.organizationId, organizationId));
    if (groups.length === 0) return [];

    const ids = groups.map((g) => g.id);
    const [members, acls] = await Promise.all([
      this.db.select().from(groupMemberTable).where(inArray(groupMemberTable.groupId, ids)),
      this.db.select().from(groupAclTable).where(inArray(groupAclTable.groupId, ids)),
    ]);

    const memberCount = new Map<string, number>();
    for (const m of members) memberCount.set(m.groupId, (memberCount.get(m.groupId) ?? 0) + 1);
    const aclCount = new Map<string, number>();
    for (const a of acls) aclCount.set(a.groupId, (aclCount.get(a.groupId) ?? 0) + 1);

    return groups.map((g) => ({
      id: g.id,
      organizationId: g.organizationId,
      name: g.name,
      createdAt: g.createdAt.getTime(),
      memberCount: memberCount.get(g.id) ?? 0,
      aclCount: aclCount.get(g.id) ?? 0,
    }));
  }

  async insertGroup(row: { id: string; organizationId: string; name: string; createdAt: Date }): Promise<void> {
    await this.db.insert(groupTable).values(row);
  }

  async deleteGroup(id: string, organizationId: string): Promise<void> {
    await this.db
      .delete(groupTable)
      .where(and(eq(groupTable.id, id), eq(groupTable.organizationId, organizationId)));
  }

  async isOrgMember(userId: string, organizationId: string): Promise<boolean> {
    const row = await this.db
      .select({ userId: memberTable.userId })
      .from(memberTable)
      .where(and(eq(memberTable.userId, userId), eq(memberTable.organizationId, organizationId)))
      .limit(1)
      .then((r) => r[0]);
    return row !== undefined;
  }

  async insertGroupMember(groupId: string, userId: string): Promise<void> {
    await this.db
      .insert(groupMemberTable)
      .values({ groupId, userId, createdAt: new Date() })
      .onConflictDoNothing();
  }

  async deleteGroupMember(groupId: string, userId: string): Promise<void> {
    await this.db
      .delete(groupMemberTable)
      .where(and(eq(groupMemberTable.groupId, groupId), eq(groupMemberTable.userId, userId)));
  }

  async listMembersWithUser(groupId: string, organizationId: string): Promise<GroupMemberRow[]> {
    const rows = await this.db
      .select({
        userId: groupMemberTable.userId,
        userName: userTable.name,
        userEmail: userTable.email,
        createdAt: groupMemberTable.createdAt,
      })
      .from(groupMemberTable)
      .innerJoin(groupTable, eq(groupTable.id, groupMemberTable.groupId))
      .innerJoin(userTable, eq(userTable.id, groupMemberTable.userId))
      .where(
        and(eq(groupMemberTable.groupId, groupId), eq(groupTable.organizationId, organizationId)),
      );
    return rows.map((r) => ({
      userId: r.userId,
      userName: r.userName ?? null,
      userEmail: r.userEmail ?? null,
      createdAt: r.createdAt.getTime(),
    }));
  }

  async upsertAcl(row: { groupId: string; rootId: string; path: string; permission: string }): Promise<void> {
    await this.db
      .insert(groupAclTable)
      .values({ ...row, createdAt: new Date() })
      .onConflictDoUpdate({
        target: [groupAclTable.groupId, groupAclTable.rootId, groupAclTable.path],
        set: { permission: row.permission },
      });
  }

  async deleteAcl(groupId: string, rootId: string, path: string): Promise<void> {
    await this.db
      .delete(groupAclTable)
      .where(
        and(
          eq(groupAclTable.groupId, groupId),
          eq(groupAclTable.rootId, rootId),
          eq(groupAclTable.path, path),
        ),
      );
  }

  async listAclsWithRootName(groupId: string, organizationId: string): Promise<GroupAclRow[]> {
    const rows = await this.db
      .select({
        rootId: groupAclTable.rootId,
        rootName: rootTable.name,
        path: groupAclTable.path,
        permission: groupAclTable.permission,
        createdAt: groupAclTable.createdAt,
      })
      .from(groupAclTable)
      .innerJoin(groupTable, eq(groupTable.id, groupAclTable.groupId))
      .innerJoin(rootTable, eq(rootTable.id, groupAclTable.rootId))
      .where(
        and(eq(groupAclTable.groupId, groupId), eq(groupTable.organizationId, organizationId)),
      );
    return rows.map((r) => ({
      rootId: r.rootId,
      rootName: r.rootName ?? null,
      path: r.path,
      // group_acl_permission_viewer_only (migration 0034) admits only "viewer".
      permission: r.permission as GroupAclRow["permission"],
      createdAt: r.createdAt.getTime(),
    }));
  }
}
