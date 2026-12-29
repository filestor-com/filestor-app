import type { ShareSummary, PublishedPage, PublishOwnPages, PublishPageContent, PublishProfileResponse } from "@filestor/shared/contracts";
// Response DTOs for the share/publish slice. Never emit `tokenHash` or
// the plaintext `token` column — the cleartext exists only in
// ShareCreated's `token` field at creation time.
import {
  DEFAULT_TEMPLATE,
  customDomainIsRoutable,
  customDomainVerificationRecord,
  customDomainVerificationValue,
} from "../../utils/publish-domain";
import type { PublishProfile, PublishService } from "../../services/publish.service";
import type { ShareRow } from "../../services/shares.service";
import { publicAppBaseUrl } from "../../utils/public-url";

/** Pretty payload shape returned to LIST endpoints. As of P2c, share
 *  tokens are hashed at rest — the cleartext token only exists in the
 *  share URL returned at create-time. So list responses can't surface
 *  the URL anymore. We return `tokenPrefix` (the first 6 chars of the
 *  hash) for identification, and `null` for the now-unavailable
 *  token/url fields. The frontend renders "URL only visible at
 *  creation; revoke and recreate to get a new URL" for these rows. */
export function toListedShare(row: ShareRow): ShareSummary {
  return {
    id: row.id,
    filePath: row.filePath,
    filename: row.downloadFilename,
    kind: row.kind,
    token: null as string | null,
    url: null as string | null,
    tokenPrefix: row.tokenHash.slice(0, 6),
    createdAt: row.createdAt.toISOString(),
    createdByUserId: row.createdByUserId,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    accessCount: row.accessCount,
    lastAccessedAt: row.lastAccessedAt?.toISOString() ?? null,
  };
}

/** Returned ONCE by POST /api/shares — carries the cleartext token +
 *  full URL. The frontend must capture/display this immediately; the
 *  values are gone the moment the response is acknowledged. */
export function toCreatedShare(row: ShareRow & { token: string }, baseUrl: string): ShareSummary & { token: string; url: string } {
  return {
    ...toListedShare(row),
    token: row.token,
    url: `${baseUrl}/share/${row.token}`,
  };
}

/** A published page as listed back to its owner. Tokens are hashed at rest,
 *  so the canonical /p/<token> URL is only available at creation; the pretty
 *  /publish/<slug>/<pageSlug> URL is durable (slug + pageSlug are stored) and
 *  is the link we surface in the list. */
export function toListedPage(row: ShareRow, profile: PublishProfile | null, cnameTarget: string | null = null): PublishedPage {
  const customDomain = customDomainIsRoutable(profile, cnameTarget) ? profile?.customDomain : null;
  const prettyUrl = row.pageSlug && row.revokedAt === null
    ? customDomain
      ? `https://${customDomain}/${row.pageSlug}`
      : profile?.slug
        ? `${publicAppBaseUrl()}/publish/${profile.slug}/${row.pageSlug}`
        : null
    : null;
  return {
    id: row.id,
    filePath: row.filePath,
    filename: row.downloadFilename,
    pageSlug: row.pageSlug,
    prettyUrl,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    accessCount: row.accessCount,
  };
}

export function toProfileResponse(profile: PublishProfile | null, cnameTarget: string | null = null): PublishProfileResponse {
  return {
    slug: profile?.slug ?? null,
    template: profile?.template ?? DEFAULT_TEMPLATE,
    customDomain: profile?.customDomain ?? null,
    customDomainVerifiedAt: profile?.customDomainVerifiedAt?.toISOString() ?? null,
    customDomainVerificationRecord: profile?.customDomain
      ? customDomainVerificationRecord(profile.customDomain)
      : null,
    customDomainVerificationValue: profile?.customDomainVerificationToken
      ? customDomainVerificationValue(profile.customDomainVerificationToken)
      : null,
    customDomainRoutable: customDomainIsRoutable(profile, cnameTarget),
    customDomainCnameTarget: profile?.customDomain ? cnameTarget : null,
    customDomainRoutingStatus: profile?.customDomainCloudflareStatus ?? null,
    customDomainSslStatus: profile?.customDomainCloudflareSslStatus ?? null,
    customDomainRoutingLastCheckedAt: profile?.customDomainCloudflareLastCheckedAt?.toISOString() ?? null,
    customDomainRoutingError: profile?.customDomainCloudflareError ?? null,
    customDomainProviderOwnershipRecord: profile?.customDomainCloudflareOwnershipRecordName &&
      profile.customDomainCloudflareOwnershipRecordValue
      ? {
          name: profile.customDomainCloudflareOwnershipRecordName,
          value: profile.customDomainCloudflareOwnershipRecordValue,
        }
      : null,
  };
}

export function toOwnPageListing({ rows, profile, cnameTarget }: Awaited<ReturnType<PublishService["listOwnPages"]>>): PublishOwnPages {
  return {
    ...toProfileResponse(profile, cnameTarget),
    pages: rows.map((row) => toListedPage(row, profile, cnameTarget)),
  };
}

export function toPublicPage(content: Awaited<ReturnType<PublishService["readPublicPage"]>>): PublishPageContent {
  return { ...content, expiresAt: content.expiresAt?.toISOString() ?? null };
}

export function toPublicShareInfo(result: { share: ShareRow; size: number | null }) {
  return {
    filename: result.share.downloadFilename,
    size: result.size,
    expiresAt: result.share.expiresAt?.toISOString() ?? null,
  };
}
