import { countDistinct, eq, gt } from "drizzle-orm";
import type { AdminUserListPort, AdminUserQuery } from "../../services/admin-user-list.service";
import { member, user } from "../auth-schema";
import type { DbExecutor } from "../executor";

export class DrizzleAdminUserListRepository implements AdminUserListPort {
  constructor(private readonly db: DbExecutor) {}

  async listUsers({ filter, offset, limit }: AdminUserQuery) {
    const workspaceCount = countDistinct(member.organizationId);
    const membership = {
      total: undefined,
      withWorkspace: gt(workspaceCount, 0),
      withoutWorkspace: eq(workspaceCount, 0),
    };
    return this.db
      .select({ name: user.name, email: user.email, workspaceCount })
      .from(user)
      .leftJoin(member, eq(member.userId, user.id))
      .groupBy(user.id)
      .having(membership[filter])
      .orderBy(user.name, user.email)
      .limit(limit)
      .offset(offset);
  }
}
