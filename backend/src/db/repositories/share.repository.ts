import { and, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { publishProfile, root as rootTable, shareToken } from "../app-schema";
import type { Root } from "../../types";
import type { DbExecutor } from "../executor";
import type {
  ProfileAliasHit,
  ShareRecord,
  ShareRepositoryPort,
} from "../../services/share-ports";

function toShareRecord(row: typeof shareToken.$inferSelect): ShareRecord {
  return {
    ...row,
    // The column predates Drizzle's enum typing. The database constraint
    // admits only these values; legacy/nullish values retain download
    // semantics at the service boundary.
    kind: row.kind === "page" ? "page" : "download",
  };
}

/** Drizzle implementation of ShareRepositoryPort — sole accessor for
 *  `share_token`. Live-page predicates (unrevoked, unexpired, kind-scoped)
 *  live here verbatim; validity/error collapsing stays in the service. */
export class DrizzleShareRepository implements ShareRepositoryPort {
  constructor(private db: DbExecutor) {}

  async insert(row: ShareRecord): Promise<void> {
    await this.db.insert(shareToken).values(row);
  }

  async listForUser(organizationId: string, userId: string): Promise<ShareRecord[]> {
    const rows = await this.db
      .select()
      .from(shareToken)
      .where(and(
        eq(shareToken.organizationId, organizationId),
        eq(shareToken.createdByUserId, userId),
      ))
      .orderBy(desc(shareToken.createdAt));
    return rows.map(toShareRecord);
  }

  async listForOrganization(organizationId: string): Promise<ShareRecord[]> {
    const rows = await this.db
      .select()
      .from(shareToken)
      .where(eq(shareToken.organizationId, organizationId))
      .orderBy(desc(shareToken.createdAt));
    return rows.map(toShareRecord);
  }

  async listActiveForPath(organizationId: string, filePath: string, now: Date): Promise<ShareRecord[]> {
    const rows = await this.db
      .select()
      .from(shareToken)
      .where(and(
        eq(shareToken.organizationId, organizationId),
        eq(shareToken.filePath, filePath),
        isNull(shareToken.revokedAt),
        or(isNull(shareToken.expiresAt), gt(shareToken.expiresAt, now)),
      ))
      .orderBy(desc(shareToken.createdAt));
    return rows.map(toShareRecord);
  }

  async findByIdForOrg(id: string, organizationId: string): Promise<ShareRecord | null> {
    const [row] = await this.db
      .select()
      .from(shareToken)
      .where(and(
        eq(shareToken.id, id),
        eq(shareToken.organizationId, organizationId),
      ))
      .limit(1);
    return row ? toShareRecord(row) : null;
  }

  async setRevoked(id: string, now: Date): Promise<boolean> {
    const rows = await this.db
      .update(shareToken)
      .set({ revokedAt: now })
      .where(and(eq(shareToken.id, id), isNull(shareToken.revokedAt)))
      .returning({ id: shareToken.id });
    return rows.length > 0;
  }

  async revokeLiveAtOrUnder(organizationId: string, path: string, descendants: boolean, now: Date): Promise<ShareRecord[]> {
    // One conditional statement, like setRevoked, so a link revoked by hand
    // at the same moment is revoked (and audited) by exactly one writer.
    const rows = await this.db
      .update(shareToken)
      .set({ revokedAt: now })
      .where(and(
        eq(shareToken.organizationId, organizationId),
        isNull(shareToken.revokedAt),
        or(isNull(shareToken.expiresAt), gt(shareToken.expiresAt, now)),
        descendants
          ? or(eq(shareToken.filePath, path), sql`starts_with(${shareToken.filePath}, ${`${path}/`})`)
          : eq(shareToken.filePath, path),
      ))
      .returning();
    return rows.map(toShareRecord);
  }

  async restoreRevoked(ids: string[], revokedAt: Date): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .update(shareToken)
      .set({ revokedAt: null })
      .where(and(inArray(shareToken.id, ids), eq(shareToken.revokedAt, revokedAt)));
  }

  async findByTokenWithRoot(
    tokenHash: string,
  ): Promise<{ share: ShareRecord; root: Root } | null> {
    // Hash-only lookup — the plaintext fallback was removed in
    // migration 0033 once the phase-1 rollout window closed (the
    // physical column is dropped by a follow-up migration).
    const [hit] = await this.db
      .select({ share: shareToken, root: rootTable })
      .from(shareToken)
      .innerJoin(rootTable, eq(rootTable.id, shareToken.rootId))
      .where(eq(shareToken.tokenHash, tokenHash))
      .limit(1);
    if (!hit) return null;
    return {
      share: toShareRecord(hit.share),
      root: hit.root as unknown as Root,
    };
  }

  async incrementAccess(id: string, now: Date): Promise<void> {
    await this.db
      .update(shareToken)
      .set({
        accessCount: sql`${shareToken.accessCount} + 1`,
        lastAccessedAt: now,
      })
      .where(eq(shareToken.id, id));
  }

  async listOccupiedPageSlugs(userId: string, slugs: string[]): Promise<string[]> {
    const rows = await this.db
      .select({ pageSlug: shareToken.pageSlug })
      .from(shareToken)
      .where(and(
        eq(shareToken.createdByUserId, userId),
        eq(shareToken.kind, "page"),
        inArray(shareToken.pageSlug, slugs),
        isNull(shareToken.revokedAt),
      ));
    return rows.map((row) => row.pageSlug).filter((s): s is string => s !== null);
  }

  async listPages(organizationId: string, userId: string): Promise<ShareRecord[]> {
    const rows = await this.db
      .select()
      .from(shareToken)
      .where(and(
        eq(shareToken.organizationId, organizationId),
        eq(shareToken.createdByUserId, userId),
        eq(shareToken.kind, "page"),
      ))
      .orderBy(desc(shareToken.createdAt));
    return rows.map(toShareRecord);
  }

  /** Shared public-alias join: profile row × live page share × pinned
   *  root. Slug and domain resolution must apply the same live-page,
   *  expiry, and tenant predicates. */
  private async findPageByProfileAlias(
    pageSlug: string,
    profilePredicate: ReturnType<typeof eq> | ReturnType<typeof and>,
  ): Promise<ProfileAliasHit | null> {
    const [hit] = await this.db
      .select({
        share: shareToken,
        root: rootTable,
        customDomainVerifiedAt: publishProfile.customDomainVerifiedAt,
        customDomainCloudflareHostnameId: publishProfile.customDomainCloudflareHostnameId,
        customDomainCloudflareStatus: publishProfile.customDomainCloudflareStatus,
        customDomainCloudflareSslStatus: publishProfile.customDomainCloudflareSslStatus,
        customDomainCloudflareError: publishProfile.customDomainCloudflareError,
      })
      .from(publishProfile)
      .innerJoin(shareToken, and(
        eq(shareToken.createdByUserId, publishProfile.userId),
        eq(shareToken.kind, "page"),
        eq(shareToken.pageSlug, pageSlug),
        isNull(shareToken.revokedAt),
        or(isNull(shareToken.expiresAt), gt(shareToken.expiresAt, new Date())),
      ))
      .innerJoin(rootTable, eq(rootTable.id, shareToken.rootId))
      .where(profilePredicate)
      .limit(1);
    if (!hit) return null;
    return {
      share: toShareRecord(hit.share),
      root: hit.root as unknown as Root,
      customDomainVerifiedAt: hit.customDomainVerifiedAt,
      customDomainCloudflareHostnameId: hit.customDomainCloudflareHostnameId,
      customDomainCloudflareStatus: hit.customDomainCloudflareStatus,
      customDomainCloudflareSslStatus: hit.customDomainCloudflareSslStatus,
      customDomainCloudflareError: hit.customDomainCloudflareError,
    };
  }

  async findPageByProfileSlug(userSlug: string, pageSlug: string): Promise<ProfileAliasHit | null> {
    return this.findPageByProfileAlias(pageSlug, eq(publishProfile.slug, userSlug));
  }

  async findPageByVerifiedDomain(domain: string, pageSlug: string): Promise<ProfileAliasHit | null> {
    return this.findPageByProfileAlias(
      pageSlug,
      and(
        eq(publishProfile.customDomain, domain),
        isNotNull(publishProfile.customDomainVerifiedAt),
      )!,
    );
  }
}
