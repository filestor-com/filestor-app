import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { publishProfile } from "../app-schema";
import type { DbExecutor } from "../executor";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { DrizzleUnitOfWork } from "../unit-of-work";
import { runWithinDeadline } from "../deadline-transaction";
import type { TransactionDeadline } from "../../utils/custom-hostname-lifecycle";
import type {
  CustomDomainColumns,
  CustomDomainEpoch,
  CustomDomainRoutingState,
  PublishProfileRecord,
  PublishProfileRepositoryPort,
  PublishProfileTransactionPort,
  PublishProfileUnitOfWork,
} from "../../services/share-ports";

const unarmed = async (): Promise<void> => {};

/** Drizzle implementation of PublishProfileRepositoryPort — sole
 *  accessor for `publish_profile`. Slug/domain uniqueness races surface
 *  as 23505 violations for the service to map. `arm` runs before every
 *  statement: a no-op on the pooled executor, the remaining-deadline
 *  `SET LOCAL` inside a deadlined transaction. */
export class DrizzlePublishProfileRepository implements PublishProfileRepositoryPort {
  constructor(private db: DbExecutor, protected readonly arm: () => Promise<void> = unarmed) {}

  async getProfile(userId: string): Promise<PublishProfileRecord | null> {
    await this.arm();
    const [row] = await this.db
      .select()
      .from(publishProfile)
      .where(eq(publishProfile.userId, userId))
      .limit(1);
    return row ?? null;
  }

  async findOwnerBySlug(slug: string): Promise<{ userId: string } | null> {
    await this.arm();
    const [row] = await this.db
      .select({ userId: publishProfile.userId })
      .from(publishProfile)
      .where(eq(publishProfile.slug, slug))
      .limit(1);
    return row ?? null;
  }

  async upsertSlug(userId: string, slug: string, now: Date): Promise<void> {
    await this.arm();
    await this.db
      .insert(publishProfile)
      .values({ userId, slug, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: publishProfile.userId, set: { slug, updatedAt: now } });
  }

  /** ON CONFLICT DO NOTHING without a target absorbs both the user_id primary
   *  key (a concurrent bootstrap or explicit handle already exists) and the
   *  slug unique index (another user holds it). The caller re-reads.
   *  RETURNING reports whether this statement inserted the row. */
  async insertProfileIfAbsent(userId: string, slug: string, now: Date): Promise<boolean> {
    await this.arm();
    const inserted = await this.db
      .insert(publishProfile)
      .values({ userId, slug, createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning({ userId: publishProfile.userId });
    return inserted.length > 0;
  }

  async updateTemplate(
    userId: string,
    template: {
      siteTitle: string | null;
      theme: string;
      accent: string | null;
      font: string;
      colorScheme: string;
      showFooter: boolean;
    },
    now: Date,
  ): Promise<void> {
    await this.arm();
    await this.db
      .update(publishProfile)
      .set({ ...template, updatedAt: now })
      .where(eq(publishProfile.userId, userId));
  }

  async findVerifiedDomainOwner(domain: string): Promise<{ userId: string } | null> {
    await this.arm();
    const [row] = await this.db
      .select({ userId: publishProfile.userId })
      .from(publishProfile)
      .where(and(
        eq(publishProfile.customDomain, domain),
        isNotNull(publishProfile.customDomainVerifiedAt),
      ))
      .limit(1);
    return row ?? null;
  }

  async listOccupiedSlugs(slugs: string[]): Promise<string[]> {
    await this.arm();
    const rows = await this.db
      .select({ slug: publishProfile.slug })
      .from(publishProfile)
      .where(inArray(publishProfile.slug, slugs));
    return rows.map((row) => row.slug);
  }
}

/** Transaction-bound adapter (PublishProfileTransactionPort): the shared
 *  statements above, the row lock, J/4.6's two compare-and-set writes, and
 *  every writer of the custom-domain claim columns
 *  (docs/design/publishing-custom-hostname-reconciliation.md section 5.1).
 *  Mechanical only; the service decides, compares and refuses. */
export class DrizzlePublishProfileTransactionRepository extends DrizzlePublishProfileRepository implements PublishProfileTransactionPort {
  constructor(private readonly tx: DbExecutor, arm: () => Promise<void> = unarmed) { super(tx, arm); }

  async lockProfile(userId: string): Promise<PublishProfileRecord | null> {
    await this.arm();
    const [row] = await this.tx.select().from(publishProfile).where(eq(publishProfile.userId, userId)).for("update");
    return row ?? null;
  }

  async updateSlugIfCurrent(userId: string, expected: string, slug: string, now: Date): Promise<boolean> {
    await this.arm();
    const rows = await this.tx.update(publishProfile).set({ slug, updatedAt: now })
      .where(and(eq(publishProfile.userId, userId), eq(publishProfile.slug, expected)))
      .returning({ userId: publishProfile.userId });
    return rows.length === 1;
  }

  async insertSlugIfNoProfile(userId: string, slug: string, now: Date): Promise<boolean> {
    await this.arm();
    // Conflict target user_id only: a concurrent profile insert wins silently
    // (an impact change for the service), while a slug held by another user
    // still raises 23505 (handle taken).
    const rows = await this.tx.insert(publishProfile).values({ userId, slug, createdAt: now, updatedAt: now })
      .onConflictDoNothing({ target: publishProfile.userId })
      .returning({ userId: publishProfile.userId });
    return rows.length === 1;
  }

  /** Different-domain save or clear (claim-free columns from the service). */
  async updateCustomDomain(userId: string, cols: CustomDomainColumns, now: Date): Promise<void> {
    await this.arm();
    await this.tx
      .update(publishProfile)
      .set({ ...cols, updatedAt: now })
      .where(eq(publishProfile.userId, userId));
  }

  /** Same-domain save: no claim column is written. */
  async touchProfile(userId: string, now: Date): Promise<void> {
    await this.arm();
    await this.tx
      .update(publishProfile)
      .set({ updatedAt: now })
      .where(eq(publishProfile.userId, userId));
  }

  /** Conditional verified mark (the hostname lock is the unit of work's). */
  async markDomainVerified(userId: string, domain: string, token: string, now: Date): Promise<boolean> {
    await this.arm();
    const [updated] = await this.tx
      .update(publishProfile)
      .set({ customDomainVerifiedAt: now, updatedAt: now })
      .where(and(
        eq(publishProfile.userId, userId),
        eq(publishProfile.customDomain, domain),
        eq(publishProfile.customDomainVerificationToken, token),
      ))
      .returning({ userId: publishProfile.userId });
    return updated !== undefined;
  }

  async persistRoutingState(userId: string, epoch: CustomDomainEpoch, state: CustomDomainRoutingState, now: Date): Promise<boolean> {
    await this.arm();
    const rows = await this.tx
      .update(publishProfile)
      .set({ ...state, customDomainCloudflareLastCheckedAt: now, updatedAt: now })
      .where(epochPredicate(userId, epoch))
      .returning({ userId: publishProfile.userId });
    return rows.length > 0;
  }

  async persistRoutingError(userId: string, epoch: CustomDomainEpoch, message: string, now: Date): Promise<boolean> {
    await this.arm();
    const rows = await this.tx
      .update(publishProfile)
      .set({ customDomainCloudflareError: message, customDomainCloudflareLastCheckedAt: now, updatedAt: now })
      .where(epochPredicate(userId, epoch))
      .returning({ userId: publishProfile.userId });
    return rows.length > 0;
  }

  async clearTeardownRouting(userId: string, epoch: CustomDomainEpoch, hostnameId: string, message: string, now: Date): Promise<boolean> {
    await this.arm();
    const rows = await this.tx
      .update(publishProfile)
      .set({
        customDomainCloudflareHostnameId: null,
        customDomainCloudflareStatus: null,
        customDomainCloudflareSslStatus: null,
        customDomainCloudflareOwnershipRecordName: null,
        customDomainCloudflareOwnershipRecordValue: null,
        customDomainCloudflareError: message,
        customDomainCloudflareLastCheckedAt: now,
        updatedAt: now,
      })
      .where(and(epochPredicate(userId, epoch), eq(publishProfile.customDomainCloudflareHostnameId, hostnameId)))
      .returning({ userId: publishProfile.userId });
    return rows.length > 0;
  }
}

/** `user_id, custom_domain, token` and the verified time (compared at the
 *  millisecond precision a JavaScript Date carries). */
function epochPredicate(userId: string, epoch: CustomDomainEpoch) {
  return and(
    eq(publishProfile.userId, userId),
    eq(publishProfile.customDomain, epoch.domain),
    eq(publishProfile.customDomainVerificationToken, epoch.token),
    sql`date_trunc('milliseconds', ${publishProfile.customDomainVerifiedAt}) = ${epoch.verifiedAt.toISOString()}::timestamptz`,
  );
}

/** The custom-hostname lock: a transaction-level advisory lock on a
 *  domain-separated 64-bit hash of the normalized hostname. A collision only
 *  serializes two unrelated hostnames. */
export async function lockCustomHostname(tx: DbExecutor, hostname: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"filestor.custom-hostname.v1:" + hostname}, 0))`);
}

class DrizzlePublishProfileUnitOfWork implements PublishProfileUnitOfWork {
  private readonly plain: DrizzleUnitOfWork<{ readonly profiles: PublishProfileTransactionPort }>;

  constructor(private readonly db: NodePgDatabase<typeof schema>) {
    this.plain = new DrizzleUnitOfWork(db, (tx) => ({ profiles: new DrizzlePublishProfileTransactionRepository(tx) }));
  }

  run<T>(fn: (repos: { readonly profiles: PublishProfileTransactionPort }) => Promise<T>): Promise<T> {
    return this.plain.run(fn);
  }

  runWithin<T>(
    deadline: TransactionDeadline,
    fn: (repos: { readonly profiles: PublishProfileTransactionPort }) => Promise<T>,
    options: { hostnameLock?: string } = {},
  ): Promise<T> {
    return runWithinDeadline(this.db, deadline, async (tx, arm) => {
      // At most one hostname lock per transaction, always first (lock order).
      if (options.hostnameLock !== undefined) {
        await arm();
        await lockCustomHostname(tx, options.hostnameLock);
      }
      return fn({ profiles: new DrizzlePublishProfileTransactionRepository(tx, arm) });
    });
  }
}

/** The profile unit of work: J/4.6's bound saves and every claim-column
 *  writer (READ COMMITTED). */
export function createPublishProfileUnitOfWork(db: NodePgDatabase<typeof schema>): PublishProfileUnitOfWork {
  return new DrizzlePublishProfileUnitOfWork(db);
}
