import { API_TOKEN_LIMITS, API_TOKEN_SCOPES } from "./api-token-ports";
import { API_TOKEN_PLATFORM_LIMITS, isApiTokenPlatformScope } from "../../shared/src/api-tokens";
import type { ApiTokenCryptoPort, ApiTokenMetadataRecord, ApiTokenScope, GeneratedApiToken } from "./api-token-ports";
import type {
  ApiTokenClockPort, ApiTokenLifecycleUnitOfWork, ApiTokenListCursor,
  ApiTokenMetadataRepositoryPort, ApiTokenMintRequest, ApiTokenMintSelection,
  ApiTokenVerifiedMintUnitOfWork,
} from "./api-token-lifecycle-ports";

export type ApiTokenErrorCode = "API_TOKEN_INVALID_INPUT" | "API_TOKEN_NOT_FOUND"
  | "API_TOKEN_LIMIT_REACHED" | "API_TOKEN_REAUTH_REQUIRED" | "API_TOKEN_STORAGE_UNAVAILABLE";

export class ApiTokenError extends Error {
  constructor(readonly code: ApiTokenErrorCode) {
    const messages: Record<ApiTokenErrorCode, string> = {
      API_TOKEN_INVALID_INPUT: "Invalid API token input",
      API_TOKEN_NOT_FOUND: "API token not found",
      API_TOKEN_LIMIT_REACHED: "API token limit reached",
      API_TOKEN_REAUTH_REQUIRED: "Verified API token issuance is unavailable or requires reauthentication",
      API_TOKEN_STORAGE_UNAVAILABLE: "API token operation could not be confirmed",
    };
    super(messages[code]);
    this.name = "ApiTokenError";
  }
}

/** FIX-2: `lastUsedAt` is rewritten at most once per minute per token. */
export const API_TOKEN_LAST_USE_INTERVAL_MS = 60_000;

const KNOWN_SCOPES = new Set<string>(API_TOKEN_SCOPES);
const PUBLIC_ID = /^[A-Za-z0-9_-]{21}[AQgw]$/;

function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

/** Shared by session (D/5) and token-native (J/3) rename: one label rule. */
export function normalizeName(name: unknown): string {
  if (typeof name !== "string" || /[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(name)) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
  const normalized = name.trim();
  const length = Array.from(normalized).length;
  if (length < 1 || length > API_TOKEN_LIMITS.maximumNameCharacters) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
  return normalized;
}

/** Pure preparation only: no actor, proof, grant, repository or credential.
 *  D must bind this exact normalized selection before fresh authentication. */
export function prepareApiTokenSelection(
  input: { name: unknown; scopes: unknown; expiresAt?: unknown }, now: Date,
): ApiTokenMintSelection {
  if (!validDate(now)) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
  const name = normalizeName(input.name);
  if (!Array.isArray(input.scopes) || input.scopes.length > API_TOKEN_SCOPES.length) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
  // Materialize holes instead of letting Array.some silently skip them.
  const supplied = [...input.scopes];
  if (supplied.some((scope) => typeof scope !== "string" || !KNOWN_SCOPES.has(scope))
    || new Set(supplied).size !== supplied.length) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
  const scopes = Object.freeze(supplied.sort()) as readonly ApiTokenScope[];
  // K/1 decision 16: a selection carrying a platform scope defaults to 24
  // hours, not 30 days. Its 7-day maximum is the issuance policy's rule.
  const defaultLifetimeMs = scopes.some(isApiTokenPlatformScope) ? API_TOKEN_PLATFORM_LIMITS.defaultLifetimeMs : API_TOKEN_LIMITS.defaultLifetimeMs;
  const expiry = input.expiresAt === undefined
    ? new Date(now.getTime() + defaultLifetimeMs) : input.expiresAt;
  if (!validDate(expiry)) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
  const lifetime = expiry.getTime() - now.getTime();
  if (lifetime < API_TOKEN_LIMITS.minimumLifetimeMs || lifetime > API_TOKEN_LIMITS.maximumLifetimeMs) {
    throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
  }
  return Object.freeze({ name, scopes, expiresAt: new Date(expiry.getTime()) });
}

/** Never retain a credential-bearing database/adapter exception as cause or
 *  return query parameters in an error. No automatic retries of mutations. */
async function safeOperation<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (error instanceof ApiTokenError) throw new ApiTokenError(error.code);
    throw new ApiTokenError("API_TOKEN_STORAGE_UNAVAILABLE");
  }
}

function requireOwner(userId: string): void {
  if (typeof userId !== "string" || !userId) throw new ApiTokenError("API_TOKEN_NOT_FOUND");
}

/** Canonical 16-byte public identifier shape; anything else cannot be a row. */
export function isApiTokenPublicId(id: unknown): id is string {
  return typeof id === "string" && id.length === 22 && PUBLIC_ID.test(id);
}

function requireId(id: string): void {
  if (!isApiTokenPublicId(id)) throw new ApiTokenError("API_TOKEN_NOT_FOUND");
}

/** Unwired management use cases. userId must come from the future trusted
 *  session-user/scoped-account resolver, never a body field or org role. */
export class ApiTokenService {
  constructor(
    private readonly repo: ApiTokenMetadataRepositoryPort,
    private readonly transactions: ApiTokenLifecycleUnitOfWork,
    private readonly clock: ApiTokenClockPort,
  ) {}

  async listOwned(userId: string, options: { limit?: number; after?: ApiTokenListCursor } = {}): Promise<{
    items: ApiTokenMetadataRecord[]; nextCursor: ApiTokenListCursor | null;
  }> {
    requireOwner(userId);
    const limit = options.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
    const after = options.after;
    if (after && (typeof after.organizationId !== "string" || !after.organizationId || !validDate(after.createdAt)
      || typeof after.id !== "string" || after.id.length !== 22 || !PUBLIC_ID.test(after.id))) {
      throw new ApiTokenError("API_TOKEN_INVALID_INPUT");
    }
    return safeOperation(async () => {
      const rows = await this.repo.listOwned(userId, limit + 1, after);
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      return {
        items,
        nextCursor: rows.length > limit && last
          ? { organizationId: last.organizationId, createdAt: last.createdAt, id: last.id } : null,
      };
    });
  }

  async renameOwned(userId: string, id: string, name: unknown): Promise<ApiTokenMetadataRecord> {
    requireOwner(userId); requireId(id);
    const normalized = normalizeName(name);
    return safeOperation(() => this.transactions.run(async ({ tokens }) => {
      if (!await tokens.lockOwner(userId)) throw new ApiTokenError("API_TOKEN_NOT_FOUND");
      const row = await tokens.renameOwned(id, userId, normalized);
      if (!row) throw new ApiTokenError("API_TOKEN_NOT_FOUND");
      return row;
    }));
  }

  async revokeOwned(userId: string, id: string): Promise<ApiTokenMetadataRecord> {
    requireOwner(userId); requireId(id);
    return safeOperation(() => this.transactions.run(async ({ tokens }) => {
      if (!await tokens.lockOwner(userId)) throw new ApiTokenError("API_TOKEN_NOT_FOUND");
      const now = this.clock.now();
      if (!validDate(now)) throw new ApiTokenError("API_TOKEN_STORAGE_UNAVAILABLE");
      const row = await tokens.revokeOwned(id, userId, now);
      if (!row) throw new ApiTokenError("API_TOKEN_NOT_FOUND");
      return row;
    }));
  }

  /** Call only AFTER successful authentication/authorization: the C/1
   *  boundary does, after the complete decision (FIX-2). Coalesced: a stored
   *  use younger than API_TOKEN_LAST_USE_INTERVAL_MS is not rewritten. */
  async recordAuthenticatedUse(userId: string, id: string, authenticatedAt: Date): Promise<void> {
    try {
      requireOwner(userId); requireId(id);
      if (!validDate(authenticatedAt)) return;
      const staleBefore = new Date(authenticatedAt.getTime() - API_TOKEN_LAST_USE_INTERVAL_MS);
      await this.repo.touchAuthenticatedUse(id, userId, authenticatedAt, staleBefore);
    } catch { /* Best-effort telemetry; never leak a database diagnostic. */ }
  }
}

/** Transactional mint infrastructure. D/4 supplies an unwired authority;
 * production creation remains disabled until D/5 and independent review.
 * Authority is injected once by trusted composition, never as a per-request
 * callback or client-provided "verified" flag/grant. */
export class ApiTokenMintService {
  constructor(
    private readonly authority: ApiTokenVerifiedMintUnitOfWork | null,
    private readonly crypto: ApiTokenCryptoPort,
    private readonly clock: ApiTokenClockPort,
  ) {}

  async createFromVerifiedIntent(request: ApiTokenMintRequest): Promise<{
    credential: GeneratedApiToken; metadata: ApiTokenMetadataRecord;
  }> {
    if (!this.authority || [request.userId, request.sessionId, request.intentId].some((value) => typeof value !== "string" || !value)) {
      throw new ApiTokenError("API_TOKEN_REAUTH_REQUIRED");
    }
    let requested: ApiTokenMintRequest;
    try {
      requested = Object.freeze({ userId: request.userId, sessionId: request.sessionId, intentId: request.intentId,
        ...(request.proof ? { proof: Object.freeze({ expected: Object.freeze({ ...request.proof.expected }),
          correlation: request.proof.correlation, selection: Object.freeze({ name: request.proof.selection.name,
            scopes: Object.freeze([...request.proof.selection.scopes]), expiresAt: new Date(request.proof.selection.expiresAt) }) }) } : {}),
      });
    } catch { throw new ApiTokenError("API_TOKEN_REAUTH_REQUIRED"); }
    return safeOperation(() => this.authority!.runVerified(requested, async (tokens, granted) => {
      if (granted.userId !== requested.userId || !granted.organizationId || !granted.memberId
        || !validDate(granted.expiresAt) || !Array.isArray(granted.scopes)) throw new ApiTokenError("API_TOKEN_REAUTH_REQUIRED");
      const binding = { userId: granted.userId, organizationId: granted.organizationId, memberId: granted.memberId };
      const approved = { name: granted.name, scopes: [...granted.scopes], expiresAt: new Date(granted.expiresAt.getTime()) };
      // D already holds these locks before consuming the intent. Rechecking
      // the SAME locks is harmless and keeps B/2's insert contract explicit.
      if (!await tokens.lockOwner(binding.userId) || !await tokens.lockMembership(binding)) {
        throw new ApiTokenError("API_TOKEN_REAUTH_REQUIRED");
      }
      const observed = this.clock.now();
      if (!validDate(observed)) throw new ApiTokenError("API_TOKEN_STORAGE_UNAVAILABLE");
      const now = new Date(observed.getTime());
      let selection: ApiTokenMintSelection;
      try { selection = prepareApiTokenSelection(approved, now); }
      catch { throw new ApiTokenError("API_TOKEN_REAUTH_REQUIRED"); }
      // Never silently normalize or extend a selection already bound to proof.
      if (selection.name !== approved.name || selection.scopes.some((scope, index) => scope !== approved.scopes[index])) {
        throw new ApiTokenError("API_TOKEN_REAUTH_REQUIRED");
      }
      const active = await tokens.countActive(binding, now);
      if (!Number.isSafeInteger(active) || active < 0) throw new ApiTokenError("API_TOKEN_STORAGE_UNAVAILABLE");
      if (active >= API_TOKEN_LIMITS.activePerMembership) throw new ApiTokenError("API_TOKEN_LIMIT_REACHED");
      const credential = this.crypto.generate();
      const secretHash = this.crypto.digest(credential.reveal());
      if (!secretHash) throw new ApiTokenError("API_TOKEN_STORAGE_UNAVAILABLE");
      const metadata = await tokens.insertVerifier({
        metadata: {
          id: credential.id, formatVersion: credential.formatVersion, ...binding,
          ...selection, createdAt: new Date(now.getTime()),
          revokedAt: null, revokedByUserId: null, lastUsedAt: null,
        },
        secretHash,
      });
      return { credential, metadata };
    }));
  }
}
