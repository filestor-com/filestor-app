import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { session } from "../auth-schema";
import type { ApiTokenBinding } from "../../services/api-token-lifecycle-ports";
import type {
  AccountSessionReadPort, AccountSessionRecord, AccountSessionTransactionPort, AccountSessionUnitOfWork,
} from "../../services/account-session-ports";
import { DrizzleApiTokenTransactionRepository } from "./api-token.repository";
import { deleteUserSessionsExceptOrdered, deleteUserSessionsOrdered, deleteVisibleUserSessionOrdered } from "./auth-security-mutation.repository";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

// Explicit projection: the session token (the cookie credential), IP
// address, active organization and impersonator are never selected.
const listColumns = {
  id: session.id, userId: session.userId, createdAt: session.createdAt, updatedAt: session.updatedAt,
  expiresAt: session.expiresAt, userAgent: session.userAgent,
};

/** J/2 primary reads (docs/design/api-token-own-sessions.md §5). */
export class DrizzleAccountSessionRepository implements AccountSessionReadPort {
  constructor(private readonly db: AppDb) {}

  async listVisible(userId: string, now: Date): Promise<AccountSessionRecord[]> {
    return this.db.select(listColumns).from(session)
      .where(and(eq(session.userId, userId), isNull(session.impersonatedBy), gt(session.expiresAt, now)))
      .orderBy(desc(session.createdAt), asc(session.id));
  }
}

/** One J/2 mutation transaction. The owner and membership locks reuse B/2's
 *  transaction adapter (the same SQL and lock-order tracking as J/3); every
 *  session DELETE goes through the MED-484-ordered helpers. */
class DrizzleAccountSessionTransactionRepository implements AccountSessionTransactionPort {
  #ownerId: string | null = null;
  #memberLocked = false;
  readonly #tokens: DrizzleApiTokenTransactionRepository;
  constructor(private readonly db: Transaction) { this.#tokens = new DrizzleApiTokenTransactionRepository(db); }

  async lockLiveOwner(userId: string) {
    const owner = await this.#tokens.lockLiveOwner(userId);
    if (owner) this.#ownerId = userId;
    return owner;
  }
  async lockMembership(binding: ApiTokenBinding): Promise<boolean> {
    this.requireOwner(binding.userId);
    const locked = await this.#tokens.lockMembership(binding);
    if (locked) this.#memberLocked = true;
    return locked;
  }
  findOwnedToken(id: string, userId: string) { return this.#tokens.findOwned(id, userId); }

  revokeSession(userId: string, sessionId: string, now: Date): Promise<boolean> {
    this.requireBinding(userId);
    return deleteVisibleUserSessionOrdered(this.db, userId, sessionId, now);
  }
  revokeAllSessions(userId: string): Promise<number> {
    this.requireBinding(userId);
    return deleteUserSessionsOrdered(this.db, userId);
  }
  revokeOtherSessions(userId: string, keepId: string, now: Date): Promise<number | null> {
    this.requireBinding(userId);
    return deleteUserSessionsExceptOrdered(this.db, userId, keepId, now);
  }

  private requireOwner(userId: string): void {
    if (this.#ownerId !== userId) throw new Error("Account session owner lock required");
  }

  /** Owner → exact membership → sessions, enforced here rather than only by
   *  the service's call order. */
  private requireBinding(userId: string): void {
    this.requireOwner(userId);
    if (!this.#memberLocked) throw new Error("Account session membership lock required");
  }
}

/** The primary READ COMMITTED boundary of one J/2 mutation. The owner row
 *  lock is its first lock (the MED-484 precondition); never nest it in
 *  another transaction that already holds locks. */
export class DrizzleAccountSessionUnitOfWork implements AccountSessionUnitOfWork {
  constructor(private readonly db: AppDb) {}

  run<T>(work: (repos: { sessions: AccountSessionTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work({ sessions: new DrizzleAccountSessionTransactionRepository(tx) }), {
      isolationLevel: "read committed", accessMode: "read write",
    });
  }
}
