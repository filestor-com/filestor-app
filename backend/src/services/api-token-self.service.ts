import type { ApiTokenMetadataRecord } from "./api-token-ports";
import type { ApiTokenListCursor } from "./api-token-lifecycle-ports";
import type {
  ApiTokenListCursorCodecPort, ApiTokenSelfActorPort, ApiTokenSelfIdentity,
  ApiTokenSelfReadPort, ApiTokenSelfTransactionPort, ApiTokenSelfUnitOfWork,
} from "./api-token-self-ports";
import type { AccountSecurityAuditEvent, SecurityAuditFailure } from "./security-audit-ports";
import type { SecurityAuditService } from "./security-audit.service";
import { isApiTokenPublicId, normalizeName } from "./api-token.service";
import { matchesReadActor, validReadIdentity } from "./principal-read.service";

export type ApiTokenSelfErrorCode = "INVALID_API_TOKEN" | "API_TOKEN_INVALID_INPUT" | "API_TOKEN_NOT_FOUND" | "API_TOKEN_STORAGE_UNAVAILABLE";
export class ApiTokenSelfError extends Error {
  constructor(readonly code: ApiTokenSelfErrorCode) {
    super({ INVALID_API_TOKEN: "Invalid API token", API_TOKEN_INVALID_INPUT: "Invalid API token input",
      API_TOKEN_NOT_FOUND: "API token not found", API_TOKEN_STORAGE_UNAVAILABLE: "API token operation could not be confirmed" }[code]);
    this.name = "ApiTokenSelfError";
  }
}

const DEFAULT_LIMIT = 50, MAX_LIMIT = 100;
const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());

/** J/3 token-native lifecycle adapters for the presented PAT's own user.
 *
 * Every operation first revalidates the live user and the token's exact
 * issuing membership, then requires the presented token row itself to be
 * unrevoked and unexpired, BEFORE any token metadata read or mutation. Mutations
 * repeat the membership and caller-token checks under B/2's owner → membership
 * lock order in the same transaction as the conditional UPDATE, so a revoked
 * caller or removed membership that commits first cannot be acted through.
 *
 * Only metadata is returned; no verifier digest, secret, mint, rotation,
 * reactivation, scope or expiry change exists here. Other users' tokens are
 * indistinguishable from unknown IDs. Security events go only to the owning
 * account's audience, after commit, best effort. */
export class ApiTokenSelfService {
  constructor(
    private readonly reads: ApiTokenSelfReadPort,
    private readonly transactions: ApiTokenSelfUnitOfWork,
    private readonly actors: ApiTokenSelfActorPort,
    private readonly cursors: ApiTokenListCursorCodecPort,
    private readonly audit: Pick<SecurityAuditService, "bindAccount">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The presented token's own metadata. No scope: it reveals nothing beyond
   * the credential the caller already holds. */
  self(identity: ApiTokenSelfIdentity): Promise<ApiTokenMetadataRecord> {
    return this.safe(async () => {
      await this.requireLiveActor(identity);
      return this.requireActiveCaller(identity, await this.reads.findOwned(identity.tokenId, identity.userId));
    });
  }

  /** Revoke the presented token. The current request completes; any later
   * request with it fails authentication, so a retry is 401, not 204.
   * `unexpectedInput` reports any query or request content, which this
   * operation does not accept (an audited invalid-input denial). */
  async revokeSelf(identity: ApiTokenSelfIdentity, options: { unexpectedInput?: boolean } = {}): Promise<ApiTokenMetadataRecord> {
    if (options.unexpectedInput) throw this.deny(identity, "api_token.revoke", "API_TOKEN_INVALID_INPUT");
    return this.mutate(identity, "api_token.revoke", identity.tokenId, tokens => tokens.revokeOwned(identity.tokenId, identity.userId, this.clock()));
  }

  /** Owned metadata across every issuing membership of this user, the same
   * ordering, bounds and no-secret projection as the session list. */
  async list(identity: ApiTokenSelfIdentity, options: { limit?: number; cursor?: string } = {}): Promise<{
    items: ApiTokenMetadataRecord[]; nextCursor: string | null;
  }> {
    const limit = options.limit ?? DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new ApiTokenSelfError("API_TOKEN_INVALID_INPUT");
    if (options.cursor !== undefined && (typeof options.cursor !== "string" || options.cursor.length > 1024)) {
      throw new ApiTokenSelfError("API_TOKEN_INVALID_INPUT");
    }
    return this.safe(async () => {
      // Revalidate before any read, including cursor verification.
      await this.requireLiveActor(identity);
      this.requireActiveCaller(identity, await this.reads.findOwned(identity.tokenId, identity.userId));
      let after: ApiTokenListCursor | undefined;
      try { after = await this.cursors.decode(identity.userId, options.cursor); }
      catch { throw new ApiTokenSelfError("API_TOKEN_INVALID_INPUT"); }
      const rows = await this.reads.listOwned(identity.userId, limit + 1, after);
      // Repository predicates are not authority on their own: recheck ownership.
      const owned = rows.filter(row => row.userId === identity.userId);
      const items = owned.slice(0, limit), last = items.at(-1);
      return {
        items,
        nextCursor: owned.length > limit && last
          ? await this.cursors.encode(identity.userId, { organizationId: last.organizationId, createdAt: last.createdAt, id: last.id }) : null,
      };
    });
  }

  /** Name only. A single owner-locked conditional UPDATE of one column:
   * concurrent renames serialize and never overwrite any other field.
   * `input` is the untrusted decoded request body (or an opaque marker for an
   * unreadable one); only exactly `{name}` with a valid label is accepted. Any
   * other ID shape, including overlong, is concealed as not found. */
  async rename(identity: ApiTokenSelfIdentity, id: string, input: unknown): Promise<ApiTokenMetadataRecord> {
    if (!isApiTokenPublicId(id)) throw this.deny(identity, "api_token.rename", "API_TOKEN_NOT_FOUND");
    let normalized: string;
    try {
      if (input === null || typeof input !== "object" || Array.isArray(input)
        || Object.keys(input).length !== 1 || !Object.hasOwn(input, "name")) throw new ApiTokenSelfError("API_TOKEN_INVALID_INPUT");
      normalized = normalizeName((input as { name: unknown }).name);
    } catch { throw this.deny(identity, "api_token.rename", "API_TOKEN_INVALID_INPUT"); }
    return this.mutate(identity, "api_token.rename", id, tokens => tokens.renameOwned(id, identity.userId, normalized));
  }

  /** Irreversible. An already-revoked owned row succeeds without changing its
   * original revocation time or actor; unknown and foreign IDs are 404. */
  async revoke(identity: ApiTokenSelfIdentity, id: string, options: { unexpectedInput?: boolean } = {}): Promise<ApiTokenMetadataRecord> {
    if (!isApiTokenPublicId(id)) throw this.deny(identity, "api_token.revoke", "API_TOKEN_NOT_FOUND");
    if (options.unexpectedInput) throw this.deny(identity, "api_token.revoke", "API_TOKEN_INVALID_INPUT");
    return this.mutate(identity, "api_token.revoke", id, tokens => tokens.revokeOwned(id, identity.userId, this.clock()));
  }

  private async mutate(identity: ApiTokenSelfIdentity, action: "api_token.rename" | "api_token.revoke", target: string,
    work: (tokens: ApiTokenSelfTransactionPort) => Promise<ApiTokenMetadataRecord | null>): Promise<ApiTokenMetadataRecord> {
    let row: ApiTokenMetadataRecord;
    try {
      row = await this.safe(async () => {
        await this.requireLiveActor(identity);
        return this.transactions.run(async ({ tokens }) => {
          const binding = { userId: identity.userId, organizationId: identity.organizationId, memberId: identity.memberId };
          // The ban state is decided on the row this lock now holds: a ban that
          // committed after requireLiveActor() refuses the mutation here.
          const owner = await tokens.lockLiveOwner(identity.userId);
          if (!owner || owner.id !== identity.userId || !validReadIdentity(owner, this.clock())) throw new ApiTokenSelfError("INVALID_API_TOKEN");
          if (!await tokens.lockMembership(binding)) throw new ApiTokenSelfError("INVALID_API_TOKEN");
          // Under the owner lock every management revocation is serialized:
          // the caller cannot have been revoked between this check and commit.
          this.requireActiveCaller(identity, await tokens.findOwned(identity.tokenId, identity.userId));
          const result = await work(tokens);
          if (!result || result.id !== target || result.userId !== identity.userId) throw new ApiTokenSelfError("API_TOKEN_NOT_FOUND");
          return result;
        });
      });
    } catch (error) {
      const code = error instanceof ApiTokenSelfError ? error.code : "API_TOKEN_STORAGE_UNAVAILABLE";
      // A vanished caller authority is an authentication failure, not an
      // attributable management attempt by this credential.
      if (code !== "INVALID_API_TOKEN") this.emit(identity, { action, outcome: code === "API_TOKEN_STORAGE_UNAVAILABLE" ? "failed" : "denied", reason: reason(code) });
      throw error;
    }
    // Only after the transaction promise resolved, i.e. after COMMIT.
    this.emit(identity, { action, outcome: "success", tokenId: row.id });
    return row;
  }

  /** Same predicates as J/1: live non-banned user, then the token's exact
   * original membership with a recognized role. A replacement membership
   * after removal/reinvitation never satisfies this. */
  private async requireLiveActor(identity: ApiTokenSelfIdentity): Promise<void> {
    const now = this.clock();
    const user = await this.actors.readPrincipalUser(identity.userId);
    if (!user || user.id !== identity.userId || !validReadIdentity(user, now)) throw new ApiTokenSelfError("INVALID_API_TOKEN");
    const membership = await this.actors.readActorMembership({
      userId: identity.userId, organizationId: identity.organizationId, memberId: identity.memberId,
    });
    if (!membership || !matchesReadActor({ kind: "apiToken", userId: identity.userId, organizationId: identity.organizationId,
      memberId: identity.memberId, tokenId: identity.tokenId, scopes: [], expiresAt: identity.expiresAt }, membership, identity.organizationId, now)) {
      throw new ApiTokenSelfError("INVALID_API_TOKEN");
    }
  }

  /** The presented row itself: still owned by this exact binding, unrevoked
   * and unexpired at this decision point. */
  private requireActiveCaller(identity: ApiTokenSelfIdentity, row: ApiTokenMetadataRecord | null): ApiTokenMetadataRecord {
    const now = this.clock();
    if (!row || row.id !== identity.tokenId || row.userId !== identity.userId || row.organizationId !== identity.organizationId
      || row.memberId !== identity.memberId || row.revokedAt !== null || !validDate(row.expiresAt) || row.expiresAt <= now) {
      throw new ApiTokenSelfError("INVALID_API_TOKEN");
    }
    return row;
  }

  private clock(): Date {
    const now = this.now();
    if (!validDate(now)) throw new ApiTokenSelfError("API_TOKEN_STORAGE_UNAVAILABLE");
    return new Date(now.getTime());
  }

  private deny(identity: ApiTokenSelfIdentity, action: "api_token.rename" | "api_token.revoke", code: "API_TOKEN_NOT_FOUND" | "API_TOKEN_INVALID_INPUT") {
    this.emit(identity, { action, outcome: "denied", reason: reason(code) });
    return new ApiTokenSelfError(code);
  }

  private emit(identity: ApiTokenSelfIdentity, event: AccountSecurityAuditEvent): void {
    try {
      void this.audit.bindAccount({ userId: identity.userId, principal: { kind: "apiToken", tokenId: identity.tokenId } })(event).catch(() => {});
    } catch { /* Best effort: audit never changes the committed outcome. */ }
  }

  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      // Fresh error objects: no driver message, cause or parameters escape.
      if (error instanceof ApiTokenSelfError) throw new ApiTokenSelfError(error.code);
      throw new ApiTokenSelfError("API_TOKEN_STORAGE_UNAVAILABLE");
    }
  }
}

function reason(code: ApiTokenSelfErrorCode): SecurityAuditFailure {
  return code === "API_TOKEN_INVALID_INPUT" ? "invalid_input" : code === "API_TOKEN_NOT_FOUND" ? "not_found" : "unavailable";
}
