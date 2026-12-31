import { countDistinct, eq } from "drizzle-orm";
import type { AdminUserCountsPort } from "../../services/admin-user-counts.service";
import { member, user } from "../auth-schema";
import type { DbExecutor } from "../executor";

export class DrizzleAdminUserCountsRepository implements AdminUserCountsPort {
  constructor(private readonly db: DbExecutor) {}

  async countUsers() {
    // Both counts see one snapshot. The left join preserves accounts without a membership.
    const [counts] = await this.db
      .select({ total: countDistinct(user.id), withWorkspace: countDistinct(member.userId) })
      .from(user)
      .leftJoin(member, eq(member.userId, user.id));
    return counts;
  }
}
