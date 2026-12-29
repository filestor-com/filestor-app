import { createHmac, timingSafeEqual } from "node:crypto";
import type { ApiTokenFlowState } from "../services/api-token-management-ports";
import type { ApiTokenListCursor } from "../services/api-token-lifecycle-ports";
import type { ApiTokenListCursorCodecPort } from "../services/api-token-self-ports";
import type { ApiTokenBudgetDigestPort } from "../services/api-token-rate-budget.service";
import { ApiTokenIntentError, isIntentId, isIntentHash } from "../services/api-token-intent.service";
const identifier = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 256;
/** Domain-separated signatures are only transport integrity. No signature can
 * establish persisted/live proof or grant. PAT entropy is never derived here. */
export class ApiTokenManagementCrypto implements ApiTokenBudgetDigestPort {
  constructor(private readonly secret: string) { if (secret.length < 32) throw new Error("Auth signing secret required"); }
  digest(kind: string, value: string) { return createHmac("sha256", this.secret).update(JSON.stringify(["filestor:api-token-management:v1", kind, value])).digest("hex"); }
  private seal(kind: string, value: unknown) {
    const body = Buffer.from(JSON.stringify(value)).toString("base64url"); return `${body}.${this.digest(kind, body)}`;
  }
  private open(kind: string, raw: string) {
    if (raw.length > 4096 || !/^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/.test(raw)) throw new ApiTokenIntentError();
    const [body, signature] = raw.split(".") as [string, string];
    if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(this.digest(kind, body), "hex"))) throw new ApiTokenIntentError();
    const bytes = Buffer.from(body, "base64url");
    if (bytes.toString("base64url") !== body) throw new ApiTokenIntentError();
    try { return JSON.parse(bytes.toString("utf8")) as unknown; } catch { throw new ApiTokenIntentError(); }
  }
  signFlow(state: ApiTokenFlowState) { return this.seal("flow", state); }
  readFlow(raw: string, now: Date): ApiTokenFlowState {
    const s = this.open("flow", raw) as ApiTokenFlowState, e = s?.expected;
    if (!s || !e || !["intent", "oauth", "mfa", "verified"].includes(s.phase) || !Number.isSafeInteger(s.expiresAt)
      || s.expiresAt <= now.getTime() || s.expiresAt > now.getTime() + 900_000
      || ![e.userId, e.organizationId, e.memberId, e.initialSessionId].every(identifier)
      || !isIntentId(e.intentId) || !isIntentHash(e.requestHash) || !Number.isSafeInteger(e.intentVersion) || e.intentVersion < 0
      // J/4.3: an approval flow names exactly one canonical action request.
      || ("actionRequestId" in e && !isIntentId(e.actionRequestId))) throw new ApiTokenIntentError();
    if (s.phase === "intent") { if ("attemptId" in e || s.finalSessionId !== undefined) throw new ApiTokenIntentError(); }
    else {
      if (!("attemptId" in e) || !isIntentId(e.attemptId) || !Number.isSafeInteger(e.attemptVersion) || e.attemptVersion < 0
        || e.state !== (s.phase === "oauth" ? "pending" : s.phase === "mfa" ? "challenge_bound" : "verified")
        || (s.phase === "verified" ? !identifier(s.finalSessionId) || s.finalSessionId === e.initialSessionId : s.finalSessionId !== undefined)) throw new ApiTokenIntentError();
    }
    if (s.phase === "oauth" ? !isIntentHash(s.oauthStateHash) : s.oauthStateHash !== undefined) throw new ApiTokenIntentError();
    return s;
  }
  /** A signed association may only classify a callback for fail-closed routing;
   * it is not proof, does not waive expiry and cannot authorize dispatch. */
  identifyOAuthCallback(raw: string, hash: string): string | null {
    const s = this.open("flow", raw) as ApiTokenFlowState;
    return s?.phase === "oauth" && s.oauthStateHash === hash && s.expected && "attemptId" in s.expected
      && isIntentId(s.expected.attemptId) ? s.expected.attemptId : null;
  }
  signCursor(userId: string, cursor: ApiTokenListCursor) { return this.seal("cursor", { userId, organizationId: cursor.organizationId, createdAt: cursor.createdAt.toISOString(), id: cursor.id }); }
  readCursor(userId: string, raw?: string): ApiTokenListCursor | undefined {
    if (raw === undefined) return;
    if (raw.length > 1024) throw new ApiTokenIntentError();
    const row = this.open("cursor", raw) as { userId: string; organizationId: string; createdAt: string; id: string };
    const date = new Date(row?.createdAt);
    if (row?.userId !== userId || !identifier(row.organizationId) || !isIntentId(row.id) || !Number.isFinite(date.getTime())
      || date.toISOString() !== row.createdAt) throw new ApiTokenIntentError();
    return { organizationId: row.organizationId, createdAt: date, id: row.id };
  }
}

/** J/3 list cursor adapter over the same owner-bound signed cursor format as
 * the D/5 session list. The Better Auth signing secret resolves lazily so
 * composition stays synchronous; no new persistent secret is introduced. */
export class ApiTokenListCursorCodec implements ApiTokenListCursorCodecPort {
  #signer: Promise<ApiTokenManagementCrypto> | undefined;
  constructor(private readonly secret: () => Promise<string>) {}
  private signer() {
    // A failed resolution is not memoized: the next request retries it.
    return this.#signer ??= this.secret().then(secret => new ApiTokenManagementCrypto(secret))
      .catch(error => { this.#signer = undefined; throw error; });
  }
  async encode(userId: string, cursor: ApiTokenListCursor) { return (await this.signer()).signCursor(userId, cursor); }
  async decode(userId: string, raw: string | undefined) { return raw === undefined ? undefined : (await this.signer()).readCursor(userId, raw); }
}
