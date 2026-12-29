import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { userApiToken as token } from "../app-schema";
import { member, organization, user } from "../auth-schema";
import type { ApiTokenAuthorityRecord, ApiTokenAuthorityRepositoryPort } from "../../services/api-token-principal-ports";

/** Primary pooled handle only, not DbExecutor/transaction. Composition must
 *  use the writer DB and normal statement-level committed snapshots. No
 *  caching or retry/fallback path; one fresh joined read per invocation. */
export class DrizzleApiTokenPrincipalRepository implements ApiTokenAuthorityRepositoryPort {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

  async findAuthorityById(id: string): Promise<ApiTokenAuthorityRecord | null> {
    const [row] = await this.db.select({
      token: {
        id: token.id, formatVersion: token.formatVersion, secretHash: token.secretHash,
        userId: token.userId, organizationId: token.organizationId, memberId: token.memberId,
        scopes: token.scopes, expiresAt: token.expiresAt, revokedAt: token.revokedAt,
      },
      user: {
        id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified,
        role: user.role, appRole: user.appRole, banned: user.banned, banExpires: user.banExpires,
      },
      member: { id: member.id, userId: member.userId, organizationId: member.organizationId, role: member.role },
      organization: { id: organization.id },
    }).from(token)
      .innerJoin(user, eq(user.id, token.userId))
      .innerJoin(organization, eq(organization.id, token.organizationId))
      .innerJoin(member, and(
        eq(member.id, token.memberId), eq(member.userId, token.userId), eq(member.organizationId, token.organizationId),
      ))
      .where(eq(token.id, id)).limit(1);
    return row ?? null;
  }
}
