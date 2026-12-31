import { teamContext } from "../agent-context-schema";
import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { member, organization, session, user } from "../auth-schema";
import { DrizzleAuthProvenanceRepository } from "./api-token-auth-provenance.repository";
import { DrizzleApiTokenTransactionRepository } from "./api-token.repository";
import type { ApiTokenBinding, ApiTokenTransactionPort } from "../../services/api-token-lifecycle-ports";
import type { ApiTokenIssuanceFacts, ApiTokenIssuanceTransactionPort, ApiTokenIssuanceUnitOfWork } from "../../services/api-token-issuance-ports";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];
type Binding = ApiTokenBinding & { initialSessionId: string; finalSessionId?: string };

/** D/4 only. Constructor-fixed reservations precede all child lookups/writes:
 * owner → security → exact org → exact member → sorted initial/final sessions.
 * Primary facts are read only after those locks and contain no MFA secrets. */
export class DrizzleApiTokenIssuanceRepository extends DrizzleAuthProvenanceRepository implements ApiTokenIssuanceTransactionPort {
  #binding: Binding | null = null;
  constructor(private readonly transaction: Transaction) { super(transaction, "issuance"); }
  override async lockBinding(binding: Binding, now: Date) {
    if (!binding.finalSessionId || !await super.lockBinding(binding, now)) return false;
    this.#binding = { ...binding }; return true;
  }
  async issuanceFacts(): Promise<ApiTokenIssuanceFacts | null> {
    const binding = this.#binding;
    if (!binding?.finalSessionId) throw new Error("Issuance session reservation required");
    const [facts] = await this.transaction.select({
      user: { id: user.id, banned: user.banned, banExpires: user.banExpires, mfaRequired: user.twoFactorEnabled,
        role: user.role, appRole: user.appRole, emailVerified: user.emailVerified },
      member: { id: member.id, userId: member.userId, organizationId: member.organizationId, role: member.role },
      context: { databaseId: teamContext.databaseId, mode: teamContext.mode, policyRevision: teamContext.policyRevision },
      organization: { metadata: organization.metadata, id: organization.id, stripeCustomerId: organization.stripeCustomerId, subscriptionStatus: organization.subscriptionStatus },
      session: { id: session.id, userId: session.userId, token: session.token, createdAt: session.createdAt, expiresAt: session.expiresAt,
        impersonatedBy: session.impersonatedBy, activeOrganizationId: session.activeOrganizationId },
    }).from(user).innerJoin(member, and(eq(member.userId, user.id), eq(member.id, binding.memberId), eq(member.organizationId, binding.organizationId)))
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .leftJoin(teamContext, eq(teamContext.organizationId, organization.id))
      .innerJoin(session, and(eq(session.userId, user.id), eq(session.id, binding.finalSessionId)))
      .where(eq(user.id, binding.userId)).limit(1);
    return facts ?? null;
  }
}

/** One READ COMMITTED primary transaction; work/result is awaited by Drizzle
 * through COMMIT. Never construct a standalone/nested lifecycle transaction. */
export class DrizzleApiTokenIssuanceUnitOfWork implements ApiTokenIssuanceUnitOfWork {
  constructor(private readonly db: AppDb) {}
  run<T>(work: (repos: { intents: ApiTokenIssuanceTransactionPort; tokens: ApiTokenTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => work({ intents: new DrizzleApiTokenIssuanceRepository(tx),
      tokens: new DrizzleApiTokenTransactionRepository(tx) }), { isolationLevel: "read committed", accessMode: "read write" });
  }
}
