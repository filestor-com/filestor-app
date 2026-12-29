import { roles } from "@filestor/shared/permissions";
import { API_TOKEN_SCOPES } from "./api-token-ports";
import type { ApiTokenCryptoPort, ApiTokenScope } from "./api-token-ports";
import type { ApiTokenClockPort } from "./api-token-lifecycle-ports";
import type { ApiTokenAuthorityRepositoryPort, ApiTokenIdentityContext, ApiTokenMemberRole } from "./api-token-principal-ports";
import { isActiveBan } from "./identity-policy";

export type ApiTokenAuthenticationErrorCode = "INVALID_API_TOKEN" | "AUTH_CHECK_UNAVAILABLE";

/** Transport-neutral, bounded diagnostics. Never retain raw credentials,
 *  persistence exceptions/causes, verifier hashes or identity detail. */
export class ApiTokenAuthenticationError extends Error {
  constructor(readonly code: ApiTokenAuthenticationErrorCode) {
    super(code === "INVALID_API_TOKEN" ? "Invalid API token" : "Authentication check is temporarily unavailable");
    this.name = "ApiTokenAuthenticationError";
  }
}

const KNOWN_SCOPES = new Set<string>(API_TOKEN_SCOPES);
function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

/** Unwired per-request identity resolver. This is not route authorization,
 *  issuance authority or an HTTP auth integration. It has no positive cache,
 *  session fallback, billing bypass option or persisted request credential. */
export class ApiTokenPrincipalService {
  constructor(
    private readonly repo: ApiTokenAuthorityRepositoryPort,
    private readonly crypto: ApiTokenCryptoPort,
    private readonly clock: ApiTokenClockPort,
  ) {}

  async resolve(raw: unknown): Promise<ApiTokenIdentityContext> {
    try {
      const identifier = this.crypto.parse(raw);
      const row = identifier ? await this.repo.findAuthorityById(identifier.id) : null;
      // Always execute B/1's fixed 32-byte comparison, also when a valid ID
      // has no joined record (or parsing fails). Lookup timing is not hidden.
      const matches = this.crypto.verify(raw, row?.token.secretHash);
      // Observe expiry AFTER the primary read, never before a slow lookup.
      const now = this.clock.now();
      if (!validDate(now)) throw new ApiTokenAuthenticationError("AUTH_CHECK_UNAVAILABLE");
      if (!identifier || !matches || !row) throw new ApiTokenAuthenticationError("INVALID_API_TOKEN");
      const { token, user, member, organization } = row;
      if (token.id !== identifier.id || token.formatVersion !== identifier.formatVersion
        || token.revokedAt !== null || !validDate(token.expiresAt) || token.expiresAt <= now
        || !user.id || user.id !== token.userId || !organization.id || organization.id !== token.organizationId
        || !member.id || member.id !== token.memberId || member.userId !== token.userId
        || member.organizationId !== token.organizationId || !Object.hasOwn(roles, member.role)
        || (user.banExpires !== null && !validDate(user.banExpires)) || isActiveBan(user, now)
        || !Array.isArray(token.scopes) || token.scopes.length > API_TOKEN_SCOPES.length
        || [...token.scopes].some((scope) => typeof scope !== "string" || !KNOWN_SCOPES.has(scope))
        || new Set(token.scopes).size !== token.scopes.length) {
        throw new ApiTokenAuthenticationError("INVALID_API_TOKEN");
      }
      return Object.freeze({
        principal: Object.freeze({
          kind: "apiToken" as const, tokenId: token.id, memberId: member.id,
          scopes: Object.freeze([...token.scopes]) as readonly ApiTokenScope[],
          expiresAt: new Date(token.expiresAt.getTime()),
        }),
        organizationId: organization.id,
        user: Object.freeze({
          id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified,
          role: user.role, appRole: user.appRole,
        }),
        member: Object.freeze({
          id: member.id, userId: member.userId, organizationId: member.organizationId,
          role: member.role as ApiTokenMemberRole,
        }),
        billingAuthorized: false as const,
      });
    } catch (error) {
      if (error instanceof ApiTokenAuthenticationError) throw new ApiTokenAuthenticationError(error.code);
      throw new ApiTokenAuthenticationError("AUTH_CHECK_UNAVAILABLE");
    }
  }
}
