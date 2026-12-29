import { and, desc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { account, verification } from "../auth-schema";
import { apiTokenSecurityState } from "../app-schema";
import type {
  ConsumedResetVerification, PasswordResetRecoveryTransactionPort, PasswordResetRecoveryUnitOfWork, PasswordResetVerificationReadPort,
} from "../../services/password-reset-recovery-ports";
import { DrizzleApiTokenTransactionRepository } from "./api-token.repository";
import { lockAuthSecurityOwners } from "./auth-security-mutation.repository";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

/** J/5 provisional owner read (docs/design/api-token-password-reset-recovery.md
 *  §3): the newest verification row for the identifier, as Better Auth's
 *  `consumeVerificationValue` selects it. No lock, no cleanup delete. */
export class DrizzlePasswordResetVerificationRepository implements PasswordResetVerificationReadPort {
  constructor(private readonly db: AppDb) {}

  async findResetOwner(identifier: string): Promise<string | null> {
    const [row] = await this.db.select({ value: verification.value }).from(verification)
      .where(eq(verification.identifier, identifier)).orderBy(desc(verification.createdAt)).limit(1);
    return row?.value ?? null;
  }
}

/** One J/5 recovery transaction in the D/2 order: owner → security state →
 *  auth child rows (verification, credential account) → owned token rows.
 *  Every write requires the owner lock this transaction took first. */
class DrizzlePasswordResetRecoveryTransactionRepository implements PasswordResetRecoveryTransactionPort {
  #ownerId: string | null = null;
  readonly #tokens: DrizzleApiTokenTransactionRepository;
  constructor(private readonly db: Transaction) { this.#tokens = new DrizzleApiTokenTransactionRepository(db); }

  async lockOwner(userId: string): Promise<boolean> {
    if (this.#ownerId !== null) throw new Error("Password reset owner already locked");
    if (!await lockAuthSecurityOwners(this.db, [userId])) return false;
    this.#ownerId = userId;
    return true;
  }

  async securityEpoch(userId: string): Promise<string> {
    this.requireOwner(userId);
    const [row] = await this.db.select({ epoch: apiTokenSecurityState.epoch }).from(apiTokenSecurityState)
      .where(eq(apiTokenSecurityState.userId, userId));
    if (!row) throw new Error("Authentication security state unavailable");
    return String(row.epoch);
  }

  async consumeVerification(userId: string, identifier: string): Promise<ConsumedResetVerification | null> {
    this.requireOwner(userId);
    // Better Auth deletes the newest row and then every row with the same
    // identifier; one DELETE does both, and its row locks make a concurrent
    // redemption of the same link wait for this transaction and then find none.
    const rows = await this.db.delete(verification).where(eq(verification.identifier, identifier))
      .returning({ value: verification.value, expiresAt: verification.expiresAt, createdAt: verification.createdAt, id: verification.id });
    if (rows.length === 0) return null;
    const newest = rows.reduce((latest, row) => row.createdAt.getTime() > latest.createdAt.getTime()
      || (row.createdAt.getTime() === latest.createdAt.getTime() && row.id > latest.id) ? row : latest);
    return { userId: newest.value, expiresAt: newest.expiresAt };
  }

  async setCredentialPassword(userId: string, passwordHash: string, now: Date, newAccountId: () => string): Promise<void> {
    this.requireOwner(userId);
    const credential = and(eq(account.userId, userId), eq(account.providerId, "credential"));
    const updated = await this.db.update(account).set({ password: passwordHash, updatedAt: now }).where(credential).returning({ id: account.id });
    if (updated.length > 0) return;
    // Better Auth `/reset-password` creates the credential account when the
    // user has none (e.g. a Google-only account), with Better Auth's own id.
    const id = newAccountId();
    if (typeof id !== "string" || id.length === 0) throw new Error("Account id unavailable");
    await this.db.insert(account).values({
      id, accountId: userId, providerId: "credential", userId, password: passwordHash, createdAt: now, updatedAt: now,
    });
  }

  async revokeAllOwnedTokens(userId: string, now: Date): Promise<number> {
    this.requireOwner(userId);
    // B/2's primitive with its own owner tracking: this re-reads the owner
    // row the transaction already holds, which takes no new lock.
    if (!await this.#tokens.lockOwner(userId)) throw new Error("Password reset owner vanished");
    return this.#tokens.revokeAllOwned(userId, now);
  }

  private requireOwner(userId: string): void {
    if (this.#ownerId !== userId) throw new Error("Password reset owner lock required");
  }
}

/** The primary READ COMMITTED boundary of one J/5 recovery. The owner row is
 *  its first lock; never nest it in a transaction that already holds locks. */
export class DrizzlePasswordResetRecoveryUnitOfWork implements PasswordResetRecoveryUnitOfWork {
  constructor(private readonly db: AppDb) {}

  run<T>(work: (repos: { recovery: PasswordResetRecoveryTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work({ recovery: new DrizzlePasswordResetRecoveryTransactionRepository(tx) }), {
      isolationLevel: "read committed", accessMode: "read write",
    });
  }
}
