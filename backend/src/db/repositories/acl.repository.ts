import { and, eq } from "drizzle-orm";
import { groupAcl, groupMember } from "../app-schema";
import type { DbExecutor } from "../executor";
import type { AclRepository } from "../../services/acl-ports";

export class DrizzleAclRepository implements AclRepository {
  constructor(private readonly db: DbExecutor) {}

  async listGrantsForUserOnRoot(
    userId: string,
    rootId: string,
  ): Promise<Array<{ path: string; permission: string }>> {
    return this.db
      .select({ path: groupAcl.path, permission: groupAcl.permission })
      .from(groupAcl)
      .innerJoin(groupMember, eq(groupMember.groupId, groupAcl.groupId))
      .where(and(eq(groupMember.userId, userId), eq(groupAcl.rootId, rootId)));
  }

  async listGroupGrantsOnRoot(rootId: string): Promise<Array<{ groupId: string; path: string }>> {
    return this.db.select({ groupId: groupAcl.groupId, path: groupAcl.path }).from(groupAcl).where(eq(groupAcl.rootId, rootId));
  }

  async listGrantPathsForUser(userId: string): Promise<Array<{ rootId: string; path: string }>> {
    return this.db
      .select({ rootId: groupAcl.rootId, path: groupAcl.path })
      .from(groupAcl)
      .innerJoin(groupMember, eq(groupMember.groupId, groupAcl.groupId))
      .where(eq(groupMember.userId, userId));
  }
}
