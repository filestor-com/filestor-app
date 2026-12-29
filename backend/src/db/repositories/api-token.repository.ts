import { and, asc, count, eq, gt, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import type { DbExecutor } from "../executor";
import { userApiToken as token } from "../app-schema";
import { member, user } from "../auth-schema";
import type { ApiTokenMetadataRecord, ApiTokenVerifierRecord, ApiTokenVerifierRepositoryPort } from "../../services/api-token-ports";
import type {
  ApiTokenBinding, ApiTokenLifecycleUnitOfWork, ApiTokenListCursor,
  ApiTokenMetadataRepositoryPort, ApiTokenTransactionPort,
} from "../../services/api-token-lifecycle-ports";
import type { ApiTokenSelfReadPort, ApiTokenSelfTransactionPort, ApiTokenSelfUnitOfWork } from "../../services/api-token-self-ports";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

// Explicit projection: management never selects a secret_hash. No spreading
// of table rows into a metadata result, even when adding future columns.
const metadataColumns = {
  id: token.id, formatVersion: token.formatVersion, name: token.name,
  userId: token.userId, organizationId: token.organizationId, memberId: token.memberId,
  scopes: token.scopes, createdAt: token.createdAt, expiresAt: token.expiresAt,
  revokedAt: token.revokedAt, revokedByUserId: token.revokedByUserId, lastUsedAt: token.lastUsedAt,
};

function metadata(row: Omit<ApiTokenMetadataRecord, "formatVersion"> & { formatVersion: number }): ApiTokenMetadataRecord {
  if (row.formatVersion !== 1) throw new Error("Unsupported API token storage format");
  return { ...row, formatVersion: 1 };
}

function owned(id: string, userId: string) {
  return and(eq(token.id, id), eq(token.userId, userId));
}

function newRevocationTime(now: Date) {
  // A different instance (or a clock step) can supply a time earlier than
  // creation. Clamp per row so emergency cleanup still satisfies B/1's
  // invariant; never overwrite a prior revocation with this expression.
  return sql<Date>`greatest(${token.createdAt}, ${now.toISOString()}::timestamptz)`;
}

async function findOwned(db: DbExecutor, id: string, userId: string) {
  const [row] = await db.select(metadataColumns).from(token).where(owned(id, userId)).limit(1);
  return row ? metadata(row) : null;
}

/** Construct against the primary database at the composition root. Reads are
 *  independent statements, never a cached or request-reused transaction. */
export class DrizzleApiTokenRepository implements ApiTokenMetadataRepositoryPort, ApiTokenVerifierRepositoryPort, ApiTokenSelfReadPort {
  constructor(private readonly db: AppDb) {}

  /** J/3 exact owned metadata read; never selects the verifier digest. */
  findOwned(id: string, userId: string): Promise<ApiTokenMetadataRecord | null> {
    return findOwned(this.db, id, userId);
  }

  async findVerifierById(id: string): Promise<ApiTokenVerifierRecord | null> {
    const [row] = await this.db.select({ metadata: metadataColumns, secretHash: token.secretHash })
      .from(token).where(eq(token.id, id)).limit(1);
    return row ? { metadata: metadata(row.metadata), secretHash: row.secretHash } : null;
  }

  async listOwned(userId: string, limit: number, after?: ApiTokenListCursor): Promise<ApiTokenMetadataRecord[]> {
    const later = after ? or(
      gt(token.organizationId, after.organizationId),
      and(eq(token.organizationId, after.organizationId), gt(token.createdAt, after.createdAt)),
      and(eq(token.organizationId, after.organizationId), eq(token.createdAt, after.createdAt), gt(token.id, after.id)),
    ) : undefined;
    const rows = await this.db.select(metadataColumns).from(token)
      .where(and(eq(token.userId, userId), later))
      .orderBy(asc(token.organizationId), asc(token.createdAt), asc(token.id)).limit(limit);
    return rows.map(metadata);
  }

  async touchAuthenticatedUse(id: string, userId: string, now: Date, staleBefore: Date): Promise<void> {
    await this.db.update(token).set({ lastUsedAt: now }).where(and(
      owned(id, userId), isNull(token.revokedAt), gt(token.expiresAt, now),
      or(isNull(token.lastUsedAt), and(lt(token.lastUsedAt, now), lte(token.lastUsedAt, staleBefore))),
    ));
  }
}

/** Transaction-bound adapter, also reusable by D/J5 in their larger UoW.
 *  Lock tracking enforces mechanical transaction usage, not authorization.
 *  No production caller for creation/recovery is wired in this slice. */
export class DrizzleApiTokenTransactionRepository implements ApiTokenTransactionPort, ApiTokenSelfTransactionPort {
  #ownerId: string | null = null;
  #binding: ApiTokenBinding | null = null;
  constructor(private readonly db: Transaction) {}

  async lockOwner(userId: string): Promise<boolean> {
    if (this.#ownerId !== null && this.#ownerId !== userId) throw new Error("API token lock order violation");
    const [row] = await this.db.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    if (row) this.#ownerId = userId;
    return !!row;
  }

  /** The same owner row lock (same lock-order tracking), additionally
   *  returning the locked user's live ban facts so J/3 decides on the state
   *  its lock now serializes. B/2's `lockOwner` SQL is left unchanged. */
  async lockLiveOwner(userId: string): Promise<{ id: string; banned: boolean | null; banExpires: Date | null } | null> {
    if (this.#ownerId !== null && this.#ownerId !== userId) throw new Error("API token lock order violation");
    const [row] = await this.db.select({ id: user.id, banned: user.banned, banExpires: user.banExpires })
      .from(user).where(eq(user.id, userId)).for("update");
    if (row) this.#ownerId = userId;
    return row ?? null;
  }

  async lockMembership(binding: ApiTokenBinding): Promise<boolean> {
    this.requireOwner(binding.userId);
    if (this.#binding && !this.sameBinding(this.#binding, binding)) throw new Error("API token lock order violation");
    const [row] = await this.db.select({ id: member.id }).from(member).where(and(
      eq(member.id, binding.memberId), eq(member.userId, binding.userId), eq(member.organizationId, binding.organizationId),
    )).for("update");
    if (row) this.#binding = { ...binding };
    return !!row;
  }

  async countActive(binding: ApiTokenBinding, now: Date): Promise<number> {
    this.requireBinding(binding);
    const [row] = await this.db.select({ count: count() }).from(token).where(and(
      eq(token.memberId, binding.memberId), eq(token.userId, binding.userId),
      eq(token.organizationId, binding.organizationId), isNull(token.revokedAt), gt(token.expiresAt, now),
    ));
    return row.count;
  }

  async insertVerifier(row: ApiTokenVerifierRecord): Promise<ApiTokenMetadataRecord> {
    this.requireBinding(row.metadata);
    const value = row.metadata;
    const [inserted] = await this.db.insert(token).values({
      id: value.id, formatVersion: value.formatVersion, secretHash: row.secretHash,
      name: value.name, userId: value.userId, organizationId: value.organizationId,
      memberId: value.memberId, scopes: [...value.scopes], createdAt: value.createdAt,
      expiresAt: value.expiresAt, revokedAt: value.revokedAt,
      revokedByUserId: value.revokedByUserId, lastUsedAt: value.lastUsedAt,
    }).returning(metadataColumns);
    return metadata(inserted);
  }

  /** Owner-locked exact metadata read inside the caller's transaction. */
  async findOwned(id: string, userId: string): Promise<ApiTokenMetadataRecord | null> {
    this.requireOwner(userId);
    return findOwned(this.db, id, userId);
  }

  async renameOwned(id: string, userId: string, name: string): Promise<ApiTokenMetadataRecord | null> {
    this.requireOwner(userId);
    const [row] = await this.db.update(token).set({ name }).where(owned(id, userId)).returning(metadataColumns);
    return row ? metadata(row) : null;
  }

  async revokeOwned(id: string, userId: string, now: Date): Promise<ApiTokenMetadataRecord | null> {
    this.requireOwner(userId);
    const [row] = await this.db.update(token).set({ revokedAt: newRevocationTime(now), revokedByUserId: userId })
      .where(and(owned(id, userId), isNull(token.revokedAt))).returning(metadataColumns);
    // An already-revoked owned row succeeds without rewriting the original
    // time/actor. Unknown and another owner's row both return null.
    return row ? metadata(row) : findOwned(this.db, id, userId);
  }

  async revokeAllOwned(userId: string, now: Date): Promise<number> {
    this.requireOwner(userId);
    const rows = await this.db.update(token).set({ revokedAt: newRevocationTime(now), revokedByUserId: userId })
      .where(and(eq(token.userId, userId), isNull(token.revokedAt))).returning({ id: token.id });
    return rows.length;
  }

  private requireOwner(userId: string): void {
    if (this.#ownerId !== userId) throw new Error("API token owner lock required");
  }

  private requireBinding(binding: ApiTokenBinding): void {
    this.requireOwner(binding.userId);
    if (!this.#binding || !this.sameBinding(this.#binding, binding)) throw new Error("API token membership lock required");
  }

  private sameBinding(left: ApiTokenBinding, right: ApiTokenBinding): boolean {
    return left.userId === right.userId && left.organizationId === right.organizationId && left.memberId === right.memberId;
  }
}

/** Management UoW only. D/J5 must bind their other repositories to the same
 *  transaction; calling this as a nested independent transaction is unsafe. */
export class DrizzleApiTokenUnitOfWork implements ApiTokenLifecycleUnitOfWork {
  constructor(private readonly db: AppDb) {}

  run<T>(work: (repos: { tokens: ApiTokenTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work({ tokens: new DrizzleApiTokenTransactionRepository(tx) }), {
      isolationLevel: "read committed", accessMode: "read write",
    });
  }
}

/** J/3 token-native management transaction: the same primary READ COMMITTED
 *  boundary and B/2 transaction adapter, typed to the narrower J/3 port. */
export class DrizzleApiTokenSelfUnitOfWork implements ApiTokenSelfUnitOfWork {
  constructor(private readonly db: AppDb) {}

  run<T>(work: (repos: { tokens: ApiTokenSelfTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work({ tokens: new DrizzleApiTokenTransactionRepository(tx) }), {
      isolationLevel: "read committed", accessMode: "read write",
    });
  }
}
