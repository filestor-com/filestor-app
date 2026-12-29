import { API_TOKEN_RETENTION_COUNT_CAP } from "../utils/platform-action-kinds";
import type {
  ApiTokenAccountDisplayFacts, ApiTokenActionDisplayFacts, ApiTokenActionDisplayFactsRecord, ApiTokenPlatformRetentionDisplayFacts,
  ApiTokenPlatformRetentionFactsRecord,
} from "./api-token-action-proof-ports";
import { customDomainIsRoutable } from "../utils/publish-domain";

class InvalidDisplayFacts extends Error {}
const nullableText = (value: unknown): value is string | null => value === null || typeof value === "string";
const validDate = (value: unknown): value is Date | null => value === null || (value instanceof Date && Number.isFinite(value.getTime()));

/** J/4.6 display-facts evaluation (docs/design/api-token-account-action-descriptors.md
 *  §4.3, decision 45). The repository returns raw rows only; routability is a
 *  policy over those rows and the configured provider, so it is decided here,
 *  with the CNAME target the composition supplies. The output is frozen and
 *  display-only: it never reaches a fingerprint, a CHECK, a refusal or a
 *  redemption. It is the only caller of `customDomainIsRoutable` on this path. */
export class ApiTokenActionDisplayFactsEvaluator {
  constructor(private readonly cnameTarget: string | null) {}

  evaluate(input: unknown): ApiTokenActionDisplayFacts {
    if (!!input && typeof input === "object" && (input as { kind?: unknown }).kind === "platform-retention") return this.retention(input);
    return this.account(input);
  }

  /** K/1b `platform-retention` (decision 20): the capped counts and the
   *  observed raw value, evaluated here, never in the repository. It needs no
   *  configuration. A count above the cap renders as "more than 10,000". */
  private retention(input: unknown): ApiTokenPlatformRetentionDisplayFacts {
    const record = input as ApiTokenPlatformRetentionFactsRecord;
    const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= API_TOKEN_RETENTION_COUNT_CAP + 1;
    if (Object.keys(record).length !== 4 || !nullableText(record.observedRaw) || !count(record.auditLog) || !count(record.securityAudit)) throw new InvalidDisplayFacts();
    return Object.freeze({ kind: "platform-retention" as const, observedRaw: record.observedRaw,
      auditLog: Math.min(record.auditLog, API_TOKEN_RETENTION_COUNT_CAP), auditLogCapped: record.auditLog > API_TOKEN_RETENTION_COUNT_CAP,
      securityAudit: Math.min(record.securityAudit, API_TOKEN_RETENTION_COUNT_CAP), securityAuditCapped: record.securityAudit > API_TOKEN_RETENTION_COUNT_CAP });
  }

  private account(input: unknown): ApiTokenAccountDisplayFacts {
    const record = input as ApiTokenActionDisplayFactsRecord;
    if (!record || typeof record !== "object" || !Number.isSafeInteger(record.aliasPages) || record.aliasPages < 0) throw new InvalidDisplayFacts();
    const profile = record.profile;
    if (profile !== null && (typeof profile !== "object" || !nullableText(profile.customDomain) || !validDate(profile.verifiedAt)
      || !nullableText(profile.cloudflareHostnameId) || !nullableText(profile.cloudflareStatus) || !nullableText(profile.cloudflareSslStatus)
      || !nullableText(profile.cloudflareError))) throw new InvalidDisplayFacts();
    const observedHostname = profile?.customDomain ?? null;
    const domainRoutable = profile !== null && observedHostname !== null && customDomainIsRoutable({
      customDomainVerifiedAt: profile.verifiedAt,
      customDomainCloudflareHostnameId: profile.cloudflareHostnameId,
      customDomainCloudflareStatus: profile.cloudflareStatus,
      customDomainCloudflareSslStatus: profile.cloudflareSslStatus,
      customDomainCloudflareError: profile.cloudflareError,
    }, this.cnameTarget);
    return Object.freeze({ aliasPages: record.aliasPages, profileExists: profile !== null, observedHostname, domainRoutable });
  }
}
