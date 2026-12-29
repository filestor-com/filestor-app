import type {
  AccountSessionActorPort, AccountSessionCallerPort, AccountSessionIdentity, AccountSessionReadPort,
  AccountSessionRecord, AccountSessionTransactionPort, AccountSessionUnitOfWork,
} from "./account-session-ports";
import type { ApiTokenMetadataRecord } from "./api-token-ports";
import type { AccountSessionAuditAction, AccountSecurityAuditEvent, SecurityAuditFailure } from "./security-audit-ports";
import type { SecurityAuditService } from "./security-audit.service";
import { matchesReadActor, validReadIdentity } from "./principal-read.service";

export type AccountSessionErrorCode = "INVALID_API_TOKEN" | "ACCOUNT_SESSION_INVALID_INPUT" | "ACCOUNT_SESSION_NOT_FOUND" | "ACCOUNT_SESSION_UNAVAILABLE";
export class AccountSessionError extends Error {
  constructor(readonly code: AccountSessionErrorCode) {
    super({ INVALID_API_TOKEN: "Invalid API token", ACCOUNT_SESSION_INVALID_INPUT: "Invalid session request",
      ACCOUNT_SESSION_NOT_FOUND: "Session not found", ACCOUNT_SESSION_UNAVAILABLE: "Session operation could not be confirmed" }[code]);
    this.name = "AccountSessionError";
  }
}

/** Session IDs are `crypto.randomUUID()` today; any other shape is concealed
 *  as not found, never echoed. */
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const isAccountSessionId = (value: unknown): value is string => typeof value === "string" && SESSION_ID.test(value);
const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());

/** J/2 token-native own browser-session list and sign-out
 * (docs/design/api-token-own-sessions.md).
 *
 * Every operation first revalidates the live user, the token's exact issuing
 * membership and the presented token row, BEFORE any session read or write.
 * Mutations repeat those checks in one transaction under MED-484's canonical
 * order (owner → membership → sorted sessions → DELETE), so a ban, a caller
 * revocation or a membership removal that commits first refuses the request.
 *
 * Only sanitized metadata leaves; the session token, IP address, active
 * organization and impersonation sessions never do. Revocation never
 * touches an API token. Security events go only to the owning account's
 * audience, after commit, best effort. */
export class AccountSessionService {
  constructor(
    private readonly reads: AccountSessionReadPort,
    private readonly caller: AccountSessionCallerPort,
    private readonly transactions: AccountSessionUnitOfWork,
    private readonly actors: AccountSessionActorPort,
    private readonly audit: Pick<SecurityAuditService, "bindAccount">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The user's visible sessions: own, not impersonation, unexpired. */
  list(identity: AccountSessionIdentity): Promise<AccountSessionRecord[]> {
    return this.safe(async () => {
      await this.requireLiveActor(identity);
      this.requireActiveCaller(identity, await this.caller.findOwned(identity.tokenId, identity.userId));
      const now = this.clock();
      // Repository predicates are not authority on their own: recheck them.
      return (await this.reads.listVisible(identity.userId, now))
        .filter(row => row.userId === identity.userId && validDate(row.expiresAt) && row.expiresAt > now);
    });
  }

  /** Sign out one visible session by ID. Unknown, malformed, foreign,
   * expired and impersonation IDs are one 404, with nothing deleted. */
  async revoke(identity: AccountSessionIdentity, id: string, options: { unexpectedInput?: boolean } = {}): Promise<void> {
    if (options.unexpectedInput) throw this.deny(identity, "account.session.revoke", "ACCOUNT_SESSION_INVALID_INPUT");
    if (!isAccountSessionId(id)) throw this.deny(identity, "account.session.revoke", "ACCOUNT_SESSION_NOT_FOUND");
    await this.mutate(identity, "account.session.revoke", async sessions => {
      if (!await sessions.revokeSession(identity.userId, id, this.clock())) throw new AccountSessionError("ACCOUNT_SESSION_NOT_FOUND");
    });
  }

  /** Sign out every session of the user, or every session except the one
   * `except` names, which must be visible (else 404, nothing deleted).
   * `except` is undefined when absent and `null` when the query was
   * malformed (an audited invalid input). */
  async revokeAll(identity: AccountSessionIdentity, input: { except?: string | null; unexpectedInput?: boolean } = {}): Promise<void> {
    if (input.unexpectedInput || input.except === null) throw this.deny(identity, "account.session.revoke_all", "ACCOUNT_SESSION_INVALID_INPUT");
    const except = input.except;
    if (except !== undefined && !isAccountSessionId(except)) throw this.deny(identity, "account.session.revoke_all", "ACCOUNT_SESSION_NOT_FOUND");
    await this.mutate(identity, "account.session.revoke_all", async sessions => {
      if (except === undefined) { await sessions.revokeAllSessions(identity.userId); return; }
      if (await sessions.revokeOtherSessions(identity.userId, except, this.clock()) === null) throw new AccountSessionError("ACCOUNT_SESSION_NOT_FOUND");
    });
  }

  private async mutate(identity: AccountSessionIdentity, action: AccountSessionAuditAction,
    work: (sessions: AccountSessionTransactionPort) => Promise<void>): Promise<void> {
    try {
      await this.safe(async () => {
        await this.requireLiveActor(identity);
        await this.transactions.run(async ({ sessions }) => {
          // Owner first (MED-484); the ban is decided on the locked row, so a
          // ban that committed after requireLiveActor() refuses the request.
          const owner = await sessions.lockLiveOwner(identity.userId);
          if (!owner || owner.id !== identity.userId || !validReadIdentity(owner, this.clock())) throw new AccountSessionError("INVALID_API_TOKEN");
          if (!await sessions.lockMembership({ userId: identity.userId, organizationId: identity.organizationId, memberId: identity.memberId })) {
            throw new AccountSessionError("INVALID_API_TOKEN");
          }
          // Every revocation of the caller token takes the owner lock first, so
          // none can commit between this check and the DELETE.
          this.requireActiveCaller(identity, await sessions.findOwnedToken(identity.tokenId, identity.userId));
          await work(sessions);
        });
      });
    } catch (error) {
      const code = error instanceof AccountSessionError ? error.code : "ACCOUNT_SESSION_UNAVAILABLE";
      // A vanished caller authority is an authentication failure, not an
      // attributable session action by this credential.
      if (code !== "INVALID_API_TOKEN") this.emit(identity, { action, outcome: code === "ACCOUNT_SESSION_UNAVAILABLE" ? "failed" : "denied", reason: reason(code) });
      throw error;
    }
    // Only after the transaction promise resolved, i.e. after COMMIT.
    this.emit(identity, { action, outcome: "success" });
  }

  /** J/1/J/3 predicates: live non-banned user, then the token's exact
   * original membership with a recognized role. */
  private async requireLiveActor(identity: AccountSessionIdentity): Promise<void> {
    const now = this.clock();
    const user = await this.actors.readPrincipalUser(identity.userId);
    if (!user || user.id !== identity.userId || !validReadIdentity(user, now)) throw new AccountSessionError("INVALID_API_TOKEN");
    const membership = await this.actors.readActorMembership({
      userId: identity.userId, organizationId: identity.organizationId, memberId: identity.memberId,
    });
    if (!membership || !matchesReadActor({ kind: "apiToken", userId: identity.userId, organizationId: identity.organizationId,
      memberId: identity.memberId, tokenId: identity.tokenId, scopes: [], expiresAt: identity.expiresAt }, membership, identity.organizationId, now)) {
      throw new AccountSessionError("INVALID_API_TOKEN");
    }
  }

  /** The presented token row: still this exact binding, unrevoked, unexpired. */
  private requireActiveCaller(identity: AccountSessionIdentity, row: ApiTokenMetadataRecord | null): void {
    const now = this.clock();
    if (!row || row.id !== identity.tokenId || row.userId !== identity.userId || row.organizationId !== identity.organizationId
      || row.memberId !== identity.memberId || row.revokedAt !== null || !validDate(row.expiresAt) || row.expiresAt <= now) {
      throw new AccountSessionError("INVALID_API_TOKEN");
    }
  }

  private clock(): Date {
    const now = this.now();
    if (!validDate(now)) throw new AccountSessionError("ACCOUNT_SESSION_UNAVAILABLE");
    return new Date(now.getTime());
  }

  private deny(identity: AccountSessionIdentity, action: AccountSessionAuditAction, code: "ACCOUNT_SESSION_NOT_FOUND" | "ACCOUNT_SESSION_INVALID_INPUT") {
    this.emit(identity, { action, outcome: "denied", reason: reason(code) });
    return new AccountSessionError(code);
  }

  private emit(identity: AccountSessionIdentity, event: AccountSecurityAuditEvent): void {
    try {
      void this.audit.bindAccount({ userId: identity.userId, principal: { kind: "apiToken", tokenId: identity.tokenId } })(event).catch(() => {});
    } catch { /* Best effort: audit never changes the committed outcome. */ }
  }

  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      // Fresh error objects: no driver message, cause or parameters escape.
      if (error instanceof AccountSessionError) throw new AccountSessionError(error.code);
      throw new AccountSessionError("ACCOUNT_SESSION_UNAVAILABLE");
    }
  }
}

function reason(code: AccountSessionErrorCode): SecurityAuditFailure {
  return code === "ACCOUNT_SESSION_INVALID_INPUT" ? "invalid_input" : code === "ACCOUNT_SESSION_NOT_FOUND" ? "not_found" : "unavailable";
}
