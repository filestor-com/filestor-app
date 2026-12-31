import { teamContext } from "../agent-context-schema";
import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { member, organization, session, user, verification } from "../auth-schema";
import { apiTokenAuthProvenance } from "../app-schema";
import { DrizzleAuthProvenanceRepository } from "./api-token-auth-provenance.repository";
import type { ApiTokenBinding } from "../../services/api-token-lifecycle-ports";
import type { ApiTokenAdmissionTransactionPort, ApiTokenAdmissionUnitOfWork, ApiTokenManagementReadPort } from "../../services/api-token-management-ports";
type AppDb = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<AppDb["transaction"]>[0]>[0];
export class DrizzleApiTokenManagementRepository implements ApiTokenManagementReadPort {
  constructor(private readonly db: AppDb) {}
  async contextFacts(userId: string, organizationId: string) {
    const [row] = await this.db.select({ metadata: organization.metadata, mode: teamContext.mode })
      .from(member).innerJoin(organization, eq(member.organizationId, organization.id))
      .leftJoin(teamContext, eq(teamContext.organizationId, organization.id))
      .where(and(eq(member.userId, userId), eq(member.organizationId, organizationId))).limit(1);
    return row ?? null;
  }
  async memberId(userId: string, organizationId: string) {
    return (await this.db.select({ id: member.id }).from(member).where(and(eq(member.userId, userId), eq(member.organizationId, organizationId))).limit(1))[0]?.id ?? null;
  }
  async boundOAuthAttempt(hash: string) {
    return (await this.db.select({ id: apiTokenAuthProvenance.attemptId }).from(apiTokenAuthProvenance)
      .where(eq(apiTokenAuthProvenance.oauthStateHash, hash)).limit(1))[0]?.id ?? null;
  }
}
/** Same owner/security/org/member/session ordering as D/4, before children. */
export class DrizzleApiTokenAdmissionRepository extends DrizzleAuthProvenanceRepository implements ApiTokenAdmissionTransactionPort {
  #binding: (ApiTokenBinding & { initialSessionId: string }) | null = null;
  constructor(private readonly tx: Tx) { super(tx, "issuance"); }
  override async lockBinding(binding: ApiTokenBinding & { initialSessionId: string; finalSessionId?: string }, now: Date) {
    if (binding.finalSessionId !== undefined || !await super.lockBinding(binding, now)) return false;
    this.#binding = { ...binding }; return true;
  }
  async admissionFacts() {
    const b = this.#binding; if (!b) throw new Error("Admission reservation required");
    const [row] = await this.tx.select({
      user: { id: user.id, banned: user.banned, banExpires: user.banExpires, mfaRequired: user.twoFactorEnabled,
        role: user.role, appRole: user.appRole, emailVerified: user.emailVerified },
      member: { id: member.id, userId: member.userId, organizationId: member.organizationId, role: member.role },
      context: { databaseId: teamContext.databaseId, mode: teamContext.mode, policyRevision: teamContext.policyRevision },
      organization: { metadata: organization.metadata, id: organization.id, stripeCustomerId: organization.stripeCustomerId, subscriptionStatus: organization.subscriptionStatus },
      session: { id: session.id, userId: session.userId, token: session.token, createdAt: session.createdAt,
        expiresAt: session.expiresAt, impersonatedBy: session.impersonatedBy, activeOrganizationId: session.activeOrganizationId },
    }).from(user).innerJoin(member, and(eq(member.id, b.memberId), eq(member.userId, user.id), eq(member.organizationId, b.organizationId)))
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .leftJoin(teamContext, eq(teamContext.organizationId, organization.id)).innerJoin(session, and(eq(session.id, b.initialSessionId), eq(session.userId, user.id)))
      .where(eq(user.id, b.userId)).limit(1);
    return row ?? null;
  }
  async pendingMfaChallenge(identifier: string) {
    if (!this.#binding) throw new Error("Admission reservation required");
    const rows = await this.tx.select({ userId: verification.value, expiresAt: verification.expiresAt }).from(verification)
      .where(eq(verification.identifier, identifier)).limit(2).for("share");
    return rows.length === 1 ? rows[0]! : null;
  }
}
export class DrizzleApiTokenAdmissionUnitOfWork implements ApiTokenAdmissionUnitOfWork {
  constructor(private readonly db: AppDb) {}
  run<T>(work: (repos: { intents: ApiTokenAdmissionTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => work({ intents: new DrizzleApiTokenAdmissionRepository(tx) }),
      { isolationLevel: "read committed", accessMode: "read write" });
  }
}
