import { and, eq, lt } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { account, user } from "../auth-schema";
import { apiTokenAuthProvenance as provenance, apiTokenMintAttempt as attempt } from "../app-schema";
import { DrizzleApiTokenIntentTransactionRepository } from "./api-token-intent.repository";
import type { ApiTokenBinding } from "../../services/api-token-lifecycle-ports";
import type { AuthProvenanceIdentity, AuthProvenanceRecord, AuthProvenanceTransactionPort, AuthProvenanceUnitOfWork } from "../../services/api-token-auth-provenance-ports";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];
export class DrizzleAuthProvenanceRepository extends DrizzleApiTokenIntentTransactionRepository implements AuthProvenanceTransactionPort {
  #userId: string | null = null;
  #sessionId: string | undefined;
  constructor(private readonly database: Transaction, reservation: "provenance" | "issuance" = "provenance") { super(database, reservation); }
  override async lockBinding(binding: ApiTokenBinding & { initialSessionId: string; finalSessionId?: string }, now: Date) {
    if (!await super.lockBinding(binding, now)) return false;
    this.#userId = binding.userId; this.#sessionId = binding.finalSessionId; return true;
  }
  async authIdentity(userId: string, googleAccountRowId?: string): Promise<AuthProvenanceIdentity | null> {
    if (userId !== this.#userId) throw new Error("Auth provenance binding lock required");
    const [owner] = await this.database.select({ mfaRequired: user.twoFactorEnabled }).from(user).where(eq(user.id, userId));
    if (!owner) return null;
    const accounts = await this.database.select({ id: account.id, providerId: account.providerId, accountId: account.accountId }).from(account).where(eq(account.userId, userId));
    const google = accounts.filter(row => row.providerId === "google" && (googleAccountRowId === undefined || row.id === googleAccountRowId));
    return { mfaRequired: owner.mfaRequired === true, hasCredential: accounts.some(row => row.providerId === "credential"),
      googleAccountId: google.length === 1 ? google[0]!.accountId : null };
  }
  private async requireAttempt(attemptId: string) {
    if (!this.#userId || !(await this.database.select({ id: attempt.id }).from(attempt)
      .where(and(eq(attempt.id, attemptId), eq(attempt.userId, this.#userId))).limit(1))[0]) throw new Error("Auth provenance attempt binding required");
  }
  async insertProvenance(row: AuthProvenanceRecord) {
    await this.requireAttempt(row.attemptId);
    if (row.phase !== "first_claimed" || row.version !== 0 || row.candidateSessionId !== null) throw new Error("Initial auth provenance required");
    await this.database.insert(provenance).values(row);
  }
  async findProvenance(attemptId: string): Promise<AuthProvenanceRecord | null> {
    await this.requireAttempt(attemptId);
    return (await this.database.select().from(provenance).where(eq(provenance.attemptId, attemptId)).limit(1))[0] ?? null;
  }
  async saveProvenance(previous: AuthProvenanceRecord, next: AuthProvenanceRecord) {
    await this.requireAttempt(previous.attemptId);
    if (next.attemptId !== previous.attemptId || next.version !== previous.version + 1
      || (next.candidateSessionId !== null && next.candidateSessionId !== this.#sessionId)) throw new Error("Auth provenance reservation required");
    for (const key of ["googleIdentityHash", "oauthStateHash", "oauthNonceHash", "oauthPkceHash", "mfaInvocationId", "candidateSessionId", "factorMethod"] as const) {
      if (previous[key] !== null && next[key] !== previous[key]) throw new Error("Immutable auth provenance changed");
    }
    if (previous.challengeConsumedAt && next.challengeConsumedAt?.getTime() !== previous.challengeConsumedAt.getTime()) throw new Error("Immutable factor consumption changed");
    const [saved] = await this.database.update(provenance).set(next).where(and(eq(provenance.attemptId, previous.attemptId),
      eq(provenance.phase, previous.phase), eq(provenance.version, previous.version), lt(provenance.version, 2_147_483_647))).returning({ id: provenance.attemptId });
    return !!saved;
  }
}
export class DrizzleAuthProvenanceUnitOfWork implements AuthProvenanceUnitOfWork {
  constructor(private readonly db: AppDb) {}
  run<T>(work: (repos: { intents: AuthProvenanceTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => work({ intents: new DrizzleAuthProvenanceRepository(tx) }), { isolationLevel: "read committed", accessMode: "read write" });
  }
}
