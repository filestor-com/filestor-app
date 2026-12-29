import { FILE_NAME_MAX_BYTES, fileNameIssue } from "@filestor/shared/paths";
import { BlockList, isIP } from "node:net";

const LOCAL_NODE_ENVS = new Set(["development", "test"]);

type RateLimitState = {
  count: number;
  resetAt: number;
};

const rateLimitBuckets = new Map<string, RateLimitState>();

/** Periodic eviction of expired rate-limit buckets (audit finding 3.7).
 *  The Map otherwise grows unboundedly with each distinct (IP, bucket)
 *  tuple seen — fine for a single host, but a slow leak for any
 *  long-running process that sees enough diverse IPs over time. The
 *  timer is `unref()`'d so it doesn't block process shutdown. Set
 *  RATE_LIMIT_BUCKET_EVICTION_MS=0 to disable in environments where
 *  the timer is undesirable (tests, deterministic-runtime setups). */
const EVICTION_INTERVAL_MS = Number(process.env.RATE_LIMIT_BUCKET_EVICTION_MS ?? 5 * 60 * 1000);

/** Drop every bucket whose window has closed; returns how many went. */
export function evictExpiredRateLimitBuckets(now = Date.now()): number {
  let evicted = 0;
  for (const [key, state] of rateLimitBuckets) {
    if (state.resetAt <= now) {
      rateLimitBuckets.delete(key);
      evicted++;
    }
  }
  return evicted;
}

if (EVICTION_INTERVAL_MS > 0 && typeof setInterval === "function") {
  const handle = setInterval(() => evictExpiredRateLimitBuckets(), EVICTION_INTERVAL_MS);
  if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") {
    handle.unref();
  }
}

function getNodeEnv(): string {
  return (process.env.NODE_ENV ?? "development").toLowerCase();
}

export function isLocalRuntime(): boolean {
  return LOCAL_NODE_ENVS.has(getNodeEnv());
}

export function assertSafeAuthBypassConfiguration(): void {
  if (process.env.AUTH_ENABLED === "false" && !isLocalRuntime()) {
    throw new Error("AUTH_ENABLED=false is only allowed in development or test environments");
  }
}

/**
 * Returns true if the given email is configured as a platform-level
 * (app-wide) admin. Reads from `FILESTOR_APP_ADMINS` — a comma-separated
 * list of email addresses, case-insensitive.
 */
export function isAppAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const list = process.env.FILESTOR_APP_ADMINS;
  if (!list) return false;
  const target = email.trim().toLowerCase();
  return list
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(target);
}

type AppAdminUserFacts = { email?: string | null; emailVerified?: boolean | null; appRole?: string | null };

/**
 * ACCOUNT FACT, not request authority: true if the user row holds the
 * platform-level admin role. Authorization decisions must use
 * `isAppAdmin(ctx)`, which also requires a live, non-impersonated session.
 *
 * The stored `appRole === "app_admin"` is trusted directly; it is written
 * only by Filestor provisioning (`appRoleForIdentity`, Drizzle-direct) —
 * Better Auth writes of it are refused (auth/plugins/app-role-integrity.ts).
 *
 * The env-list fallback requires `emailVerified === true`. Without that
 * gate, an attacker who knows an operator's admin email (often inferable)
 * could sign up with that address — Filestor signups are open and
 * `requireEmailVerification` is false — and get app-admin before the
 * legitimate admin had a chance to register. The unique-email constraint
 * then locks the legitimate admin out permanently.
 *
 * The env-list fallback exists so a freshly-added FILESTOR_APP_ADMINS entry
 * takes effect immediately for an existing session even before the DB
 * column gets stamped — but only when we have evidence that the email
 * actually belongs to the signed-in user.
 */
export function userHoldsAppAdminRole(user: AppAdminUserFacts | null | undefined): boolean {
  if (!user) return false;
  if (user.appRole === "app_admin") return true;
  if (!user.emailVerified) return false;
  return isAppAdminEmail(user.email);
}

/** The request facts `isAppAdmin` needs: the live user row and the
 *  credential principal (`services/request-context.ts` `RequestPrincipal`). */
export type AppAdminActor = {
  user: AppAdminUserFacts | null | undefined;
  principal?: { readonly kind: string; readonly impersonated?: boolean } | null;
};

/**
 * Platform app_admin authority for THIS request. Requires positive
 * evidence of a direct session: a `session` principal that is explicitly
 * not impersonated. A Better Auth impersonation session carries the
 * target's real user row, so `appRole` alone would hand the impersonating
 * Better Auth admin the target's platform authority. API-token principals
 * (and a missing principal) are refused — the token policy is
 * `isTokenPlatformAdmin`, never this function.
 * See docs/design/app-role-integrity.md.
 */
export function isAppAdmin(actor: AppAdminActor | null | undefined): boolean {
  if (!actor) return false;
  const principal = actor.principal;
  if (!principal || principal.kind !== "session" || principal.impersonated !== false) return false;
  return userHoldsAppAdminRole(actor.user);
}

/** The four K/1 platform grants (`API_TOKEN_PLATFORM_SCOPES`), kept literal
 *  here so this module stays import-free. */
export type PlatformScope = "platform:releases:read" | "platform:releases:manage" | "platform:audit:read" | "platform:audit:manage";
const PLATFORM_SCOPES: ReadonlySet<string> = new Set<PlatformScope>([
  "platform:releases:read", "platform:releases:manage", "platform:audit:read", "platform:audit:manage",
]);

/** The request facts `isTokenPlatformAdmin` needs: the B/3-resolved owner row
 *  (or, at K/1b redemption, the locked one) and the token principal. */
export type TokenPlatformActor = {
  user: { appRole?: string | null } | null | undefined;
  principal?: { readonly kind: string; readonly scopes?: readonly string[] } | null;
};

/**
 * Platform authority of an API-token principal for one platform scope (K/1
 * decision 1, docs/design/api-token-platform-authority.md §5.1). Separate
 * from `isAppAdmin`, which stays session-only. Requires:
 *   - an `apiToken` principal (never a session, so `impersonatedBy` and the
 *     Better Auth `user.role` are never consulted);
 *   - the explicit platform scope among the token's immutable scopes;
 *   - the STORED `appRole === "app_admin"`, with no FILESTOR_APP_ADMINS
 *     email fallback.
 * The live ban, revocation, expiry and exact issuing membership are B/3's:
 * an actor only exists after that resolution refused all of them.
 */
export function isTokenPlatformAdmin(actor: TokenPlatformActor | null | undefined, scope: PlatformScope): boolean {
  if (!actor || !PLATFORM_SCOPES.has(scope)) return false;
  const principal = actor.principal;
  if (!principal || principal.kind !== "apiToken" || !Array.isArray(principal.scopes) || !principal.scopes.includes(scope)) return false;
  return actor.user?.appRole === "app_admin";
}

/** Service-level platform authority (§5.1): a session principal keeps
 *  `isAppAdmin` unchanged; an API-token principal needs
 *  `isTokenPlatformAdmin` for `scope`; anything else is refused. */
export function hasPlatformAuthority(actor: (AppAdminActor & TokenPlatformActor) | null | undefined, scope: PlatformScope): boolean {
  const kind = actor?.principal?.kind;
  if (kind === "session") return isAppAdmin(actor);
  if (kind === "apiToken") return isTokenPlatformAdmin(actor, scope);
  return false;
}

/** Thrown by {@link assertSafeFileName}. Mapped to 400 `{ error }` in the
 *  central registry (`services/errors.ts`), like the other storage-layer
 *  errors; a named class here instead of `ValidationError` keeps this
 *  module free of an import cycle through that registry
 *  (docs/design/file-write-error-statuses.md). */
export class InvalidFileNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidFileNameError";
  }
}

/**
 * Reject filenames that would break path semantics, FS APIs, or rendering
 * assumptions. Shared by every storage backend (local, R2, S3, agent) so the
 * same rules apply regardless of where the file lives.
 *
 * Rejected:
 *   - empty string
 *   - path separators (`/`, `\`) — caller is the one composing the full path
 *   - relative-path tokens (`.`, `..`)
 *   - NUL byte (`\0`) — every POSIX syscall treats it as end-of-string
 *   - any other ASCII control character (U+0000..U+001F, U+007F)
 *   - names longer than 255 bytes (NAME_MAX on common FSes)
 *
 * Throws {@link InvalidFileNameError} (400 JSON), never a plain Error.
 */
export function assertSafeFileName(name: string, operation: "storage" | "entry" = "storage"): void {
  const issue = fileNameIssue(name, operation);
  if (!issue) return;
  const messages = {
    empty: "must be a non-empty string",
    dot: "'.' and '..' are reserved",
    separator: "must not contain path separators",
    control: "control characters are not allowed",
    length: `exceeds ${FILE_NAME_MAX_BYTES} bytes`,
    blank: "must contain a non-whitespace character",
    unicode: "must be valid Unicode",
    encoding: "encoded separators, dots and control characters are not allowed",
  };
  throw new InvalidFileNameError(`Invalid name: ${messages[issue]}`);
}

/** Whether a provider-less auth email may be printed to the console.
 *
 *  Only a local runtime (`NODE_ENV` development/test) qualifies. URL
 *  settings deliberately play no part: the logged link is a bearer
 *  capability (password reset, verification, invitation), and a
 *  production deployment with a stale localhost `APP_URL` must never ship
 *  it to its log pipeline (docs/design/security-auth-link-logging.md). */
export function allowDevEmailLogging(): boolean {
  return isLocalRuntime();
}

export function getMaxUploadBytes(): number {
  const raw = process.env.MAX_UPLOAD_BYTES;
  const parsed = raw ? Number(raw) : Number.NaN;

  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.floor(parsed);
  }

  return 25 * 1024 * 1024;
}

/** Transport-layer cap passed to Bun.serve via Elysia's listen(). 5% over
 *  the upload limit so multipart boundary + form-data wrapping has room
 *  without giving the attacker a meaningful extra payload.
 *
 *  Anything bigger than this gets refused at the socket layer BEFORE the
 *  handler runs — the per-route check is defense-in-depth (cleaner error
 *  body + handler test coverage). */
export function getMaxRequestBodyBytes(): number {
  return Math.floor(getMaxUploadBytes() * 1.05);
}

/** Pre-handler Content-Length check.
 *
 *  Bun parses multipart bodies in full BEFORE the handler sees them, so
 *  by the time we read `body.file.size` we've already buffered the
 *  attacker's bytes. The transport cap (`maxRequestBodySize`) is the
 *  primary defense; this helper is a defense-in-depth check that gives
 *  callers a structured 413 instead of Bun's default socket-level reject.
 *
 *  Returns null when the request is OK to handle, or a 413 Response when
 *  Content-Length is set AND exceeds `limitBytes`. Missing or unparseable
 *  Content-Length returns null — we still let the request through, since
 *  chunked uploads are valid and the transport cap will catch oversized
 *  bodies. */
export function maybeRejectOversizedBody(headers: Headers, limitBytes: number): Response | null {
  const raw = headers.get("content-length");
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  if (parsed <= limitBytes) return null;
  return withSecurityHeaders(
    new Response(
      JSON.stringify({ error: `Request body exceeds the ${limitBytes} byte limit`, code: "PAYLOAD_TOO_LARGE" }),
      { status: 413, headers: { "Content-Type": "application/json" } },
    ),
  );
}

/* ── Client address ────────────────────────────────────────────────────
 *
 * docs/design/security-client-address.md. The client address keys every
 * per-IP rate limit and is recorded on audit rows. It starts from the TCP
 * peer Bun saw (recorded per request by `recordSocketPeer`, which createApp
 * calls from an onRequest hook). `X-Forwarded-For` is honored only when that
 * peer is a configured trusted proxy (`TRUSTED_PROXIES`): the chain is walked
 * right to left, skipping trusted hops, and the first untrusted entry is the
 * client. Nothing else (X-Real-IP, CF-Connecting-IP, a left-most entry) is
 * ever believed, so a client cannot choose its own key, and a direct client
 * is never collapsed into a shared bucket.
 */

const socketPeers = new WeakMap<Request, string>();

/** Remember the TCP peer of `request` (Bun `server.requestIP`). */
export function recordSocketPeer(request: Request, address: string | null | undefined): void {
  const canonical = address ? canonicalIp(address) : null;
  if (canonical) socketPeers.set(request, canonical);
}

/** Carry the peer of `source` onto a request rebuilt from it. */
export function inheritSocketPeer(target: Request, source: Request): void {
  const peer = socketPeers.get(source);
  if (peer) socketPeers.set(target, peer);
}

/** Canonical text form of an IP literal, or null when it is not one.
 *  IPv4-mapped IPv6 collapses to IPv4; IPv6 is lower-cased and compressed. */
export function canonicalIp(value: string): string | null {
  const trimmed = value.trim();
  const family = isIP(trimmed);
  if (family === 4) return trimmed;
  if (family !== 6) return null;
  const compressed = new URL(`http://[${trimmed}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(compressed);
  if (mapped) return mapped[1]!;
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(compressed);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1]!, 16), lo = parseInt(mappedHex[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return compressed;
}

/** Parse `TRUSTED_PROXIES`: comma-separated IPs / CIDRs, or `none`.
 *  Throws on any malformed entry so a typo can never silently trust (or
 *  fail to trust) a hop. Unset or empty also means none. */
export function parseTrustedProxies(raw: string | undefined): BlockList {
  const list = new BlockList();
  const value = (raw ?? "").trim();
  if (value === "" || value.toLowerCase() === "none") return list;
  for (const entry of value.split(",").map((part) => part.trim())) {
    const slash = entry.indexOf("/");
    const address = canonicalIp(slash === -1 ? entry : entry.slice(0, slash));
    const family = address ? isIP(address) : 0;
    const maxPrefix = family === 4 ? 32 : 128;
    const prefixText = slash === -1 ? String(maxPrefix) : entry.slice(slash + 1);
    const prefix = /^\d{1,3}$/.test(prefixText) ? Number(prefixText) : Number.NaN;
    if (!address || !family || !(prefix >= 0 && prefix <= maxPrefix)) {
      throw new Error(`TRUSTED_PROXIES entry "${entry}" is not an IP address or CIDR range`);
    }
    list.addSubnet(address, prefix, family === 4 ? "ipv4" : "ipv6");
  }
  return list;
}

let trustedProxiesCache: { raw: string | undefined; list: BlockList } | null = null;

function trustedProxies(): BlockList {
  const raw = process.env.TRUSTED_PROXIES;
  if (!trustedProxiesCache || trustedProxiesCache.raw !== raw) {
    trustedProxiesCache = { raw, list: parseTrustedProxies(raw) };
  }
  return trustedProxiesCache.list;
}

function isTrustedProxy(list: BlockList, address: string): boolean {
  return list.check(address, isIP(address) === 4 ? "ipv4" : "ipv6");
}

/** Boot-time check. Production must state its proxy topology explicitly —
 *  `TRUSTED_PROXIES=none` when Internet clients connect straight to the
 *  backend, otherwise the proxy addresses — and every entry must parse. */
export function assertTrustedProxyConfiguration(): void {
  parseTrustedProxies(process.env.TRUSTED_PROXIES);
  if (getNodeEnv() === "production" && !(process.env.TRUSTED_PROXIES ?? "").trim()) {
    throw new Error(
      "TRUSTED_PROXIES must be set in production: `none` when clients connect to the backend directly, " +
      "or the comma-separated IPs/CIDRs of the reverse proxies in front of it",
    );
  }
}

/** Longest X-Forwarded-For chain walked; anything longer keys by the nearest
 *  trusted hop reached, never by an entry beyond it. */
const MAX_FORWARDED_HOPS = 32;

/** The client's canonical IP, or null when the request did not arrive over
 *  a socket this process saw (in-process `app.handle` in tests). */
export function resolveClientAddress(request: Request): string | null {
  const peer = socketPeers.get(request);
  if (!peer) return null;
  const list = trustedProxies();
  if (!isTrustedProxy(list, peer)) return peer;

  const header = request.headers.get("x-forwarded-for");
  if (!header) return peer;
  const hops = header.split(",");
  // The nearest trusted hop so far: when the chain is malformed or too
  // long, key by it rather than by anything a client could have written.
  let nearest = peer;
  for (let i = hops.length - 1, walked = 0; i >= 0 && walked < MAX_FORWARDED_HOPS; i--, walked++) {
    const hop = canonicalIp(hops[i]!);
    if (!hop) return nearest;
    if (!isTrustedProxy(list, hop)) return hop;
    nearest = hop;
  }
  return nearest;
}

/** Rewrites the request's `X-Forwarded-For` to exactly the resolved client
 *  address (or removes it when there is none). Better Auth resolves its own
 *  client IP — for its built-in rate limiter and `session.ip_address` — from
 *  `X-Forwarded-For`, accepting a single-value header as the client; after
 *  this rewrite it sees the same address as every Filestor limiter instead
 *  of a chain the client wrote. Resolution is unchanged by the rewrite (a
 *  trusted peer's one-entry chain resolves to that entry), so callers after
 *  it still agree (docs/design/security-client-address.md, MED-650). */
export function normalizeForwardedFor(request: Request): void {
  const address = resolveClientAddress(request);
  request.headers.delete("x-forwarded-for");
  if (address) request.headers.set("x-forwarded-for", address);
}

/** Headers for a server-side Better Auth call that mints a session on behalf
 *  of `request` (`auth.api.signUpEmail`, `signInUsername`, …): only the
 *  normalized `X-Forwarded-For` and `User-Agent`, which Better Auth stores on
 *  the session. Never the caller's cookies or other headers. */
export function sessionClientHeaders(request: Request): Headers {
  const headers = new Headers();
  const address = resolveClientAddress(request);
  if (address) headers.set("x-forwarded-for", address);
  const userAgent = request.headers.get("user-agent");
  if (userAgent) headers.set("user-agent", userAgent);
  return headers;
}

/** Rate-limit / audit key for the client: its address, or the sentinel
 *  "local" for in-process requests that never touched a socket. */
export function getClientAddress(request: Request): string {
  return resolveClientAddress(request) ?? "local";
}

/** Per-client-address rate limit on `bucket` (see getClientAddress). */
export function maybeRateLimit(request: Request, bucket: string, windowMs: number, max: number): Response | null {
  const now = Date.now();
  const client = getClientAddress(request);
  const key = `${bucket}:${client}`;
  const existing = rateLimitBuckets.get(key);

  if (!existing || existing.resetAt <= now) {
    rateLimitBuckets.set(key, {
      count: 1,
      resetAt: now + windowMs,
    });
    return null;
  }

  existing.count += 1;

  if (existing.count <= max) {
    return null;
  }

  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  const response = new Response(
    JSON.stringify({ error: "Too many requests" }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(retryAfterSeconds),
      },
    },
  );
  return withSecurityHeaders(response);
}

export function maybeRateLimitSetup(request: Request): Response | null {
  return maybeRateLimit(request, "setup", 5 * 60 * 1000, Number(process.env.RATE_LIMIT_SETUP_MAX ?? 5));
}

export function maybeRateLimitInvitationAccept(request: Request): Response | null {
  return maybeRateLimit(request, "accept-invitation", 10 * 60 * 1000, Number(process.env.RATE_LIMIT_INVITATION_ACCEPT_MAX ?? 10));
}

/** Per-IP rate limit for the anonymous `/api/signup/*` family. These
 *  routes deliberately do NOT flow through `maybeRateLimitAuthRequest` —
 *  that helper only matches `/api/auth/*` prefixes, so it silently
 *  no-ops here (same trap the "checkout-signup" bucket in
 *  stripe.routes.ts documents). The per-email send budget in
 *  signup-verification.service.ts bounds inbox-bombing of a single
 *  address; this bucket bounds cross-email sprays from one IP — the
 *  account-existence enumeration vector (send-verification answers 409
 *  for registered emails). 30/15min covers a legit wizard run
 *  (2 sends + 5 code attempts + intent + complete) several times over,
 *  with headroom for shared-egress NAT. Override via env. */
export function maybeRateLimitSignup(request: Request): Response | null {
  return maybeRateLimit(
    request,
    "signup",
    15 * 60 * 1000,
    Number(process.env.RATE_LIMIT_SIGNUP_MAX ?? 30),
  );
}

/**
 * Per-IP rate limit on org ownership-transfer attempts. The route does
 * server-side password verification via Better Auth's signInEmail under
 * the hood — without an independent limiter, an attacker holding a valid
 * session cookie could brute-force the password through this endpoint
 * without ever tripping the `/api/auth/sign-in/*` limiter (which only
 * counts direct HTTP hits, not the internal `auth.api.signInEmail` calls
 * the transfer route makes).
 *
 * 10 attempts per 15 minutes is generous for a legit owner — they'd
 * never need more than two — and tight enough to make blind guessing
 * impractical at the modest entropy of typical user-chosen passwords.
 */
export function maybeRateLimitOwnershipTransfer(request: Request): Response | null {
  return maybeRateLimit(
    request,
    "ownership-transfer",
    15 * 60 * 1000,
    Number(process.env.RATE_LIMIT_OWNERSHIP_TRANSFER_MAX ?? 10),
  );
}

export function isSensitiveAuthRequest(request: Request): boolean {
  if (request.method.toUpperCase() !== "POST") {
    return false;
  }

  const pathname = new URL(request.url).pathname;
  return [
    "/api/auth/sign-in/",
    "/api/auth/sign-up/",
    "/api/auth/request-password-reset",
    "/api/auth/forget-password",
    "/api/auth/reset-password",
    // J/5 recovery (also a prefix match of the line above; listed so the
    // shared bucket does not depend on the path's spelling).
    "/api/auth/reset-password-recovery",
    "/api/auth/send-verification-email",
  ].some((prefix) => pathname.startsWith(prefix));
}

const AUTH_FAILURE_WINDOW_MS = 15 * 60 * 1000;

/** Sensitive-auth paths whose JSON body names the account being targeted,
 *  and the body field that names it. */
const AUTH_ACCOUNT_FIELDS: ReadonlyArray<readonly [prefix: string, field: "email" | "username"]> = [
  ["/api/auth/sign-in/email", "email"],
  ["/api/auth/sign-in/username", "username"],
  ["/api/auth/sign-up/email", "email"],
  ["/api/auth/request-password-reset", "email"],
  ["/api/auth/forget-password", "email"],
  ["/api/auth/send-verification-email", "email"],
];

/** Auth bodies are a few hundred bytes; never parse anything large pre-auth. */
const MAX_AUTH_ACCOUNT_BODY_BYTES = 16 * 1024;

/** The account a sensitive-auth request targets (normalized e-mail, or
 *  `username:<name>`), for the per-account failure budget beside the
 *  per-address one. Null when the path names no account or the body is
 *  missing, oversized or malformed — the per-address budget still applies. */
export async function authRateLimitAccount(request: Request): Promise<string | null> {
  if (!isSensitiveAuthRequest(request)) return null;
  const pathname = new URL(request.url).pathname;
  const field = AUTH_ACCOUNT_FIELDS.find(([prefix]) => pathname === prefix)?.[1];
  if (!field) return null;
  const length = Number(request.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0 || length > MAX_AUTH_ACCOUNT_BODY_BYTES) return null;
  let body: unknown;
  try {
    body = await request.clone().json();
  } catch {
    return null;
  }
  const value = body && typeof body === "object" ? (body as Record<string, unknown>)[field] : undefined;
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized.length > 320) return null;
  return field === "email" ? normalized : `username:${normalized}`;
}

function authFailureKeys(request: Request, account: string | null | undefined): Array<[key: string, max: number]> {
  const keys: Array<[string, number]> = [[`auth:${getClientAddress(request)}`, Number(process.env.RATE_LIMIT_AUTH_MAX ?? 20)]];
  if (account) keys.push([`auth-account:${account}`, Number(process.env.RATE_LIMIT_AUTH_ACCOUNT_MAX ?? 10)]);
  return keys;
}

/** Refuses a sensitive-auth request (429) once its client address — or,
 *  given `account` (from authRateLimitAccount), the targeted account — has
 *  used up its failure budget for the window. Only failures count
 *  (recordAuthAttempt), so successful sign-ins never consume budget. */
export function maybeRateLimitAuthRequest(request: Request, account?: string | null): Response | null {
  if (!isSensitiveAuthRequest(request)) {
    return null;
  }

  const now = Date.now();
  let resetAt = 0;
  for (const [key, max] of authFailureKeys(request, account)) {
    const existing = rateLimitBuckets.get(key);
    if (existing && existing.resetAt > now && existing.count >= max) resetAt = Math.max(resetAt, existing.resetAt);
  }
  if (!resetAt) return null;

  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
  return withSecurityHeaders(new Response(
    JSON.stringify({ error: "Too many requests" }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(retryAfterSeconds),
      },
    },
  ));
}

/** Counts a failed sensitive-auth response against the client address and,
 *  when known, the targeted account. */
export function recordAuthAttempt(request: Request, response: Response, account?: string | null): void {
  if (!isSensitiveAuthRequest(request) || response.ok) {
    return;
  }

  const now = Date.now();
  for (const [key] of authFailureKeys(request, account)) {
    const existing = rateLimitBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      rateLimitBuckets.set(key, { count: 1, resetAt: now + AUTH_FAILURE_WINDOW_MS });
    } else {
      existing.count += 1;
    }
  }
}

export function applySecurityHeaders(target: Headers | Record<string, unknown>): void {
  const headers: Array<[string, string]> = [
    ["X-Content-Type-Options", "nosniff"],
    ["X-Frame-Options", "DENY"],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
    ["Cross-Origin-Opener-Policy", "same-origin"],
  ];

  if (getNodeEnv() === "production") {
    headers.push(["Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload"]);
  }

  for (const [name, value] of headers) {
    if (target instanceof Headers) {
      if (!target.has(name)) {
        target.set(name, value);
      }
      continue;
    }

    if (!(name in target)) {
      target[name] = value;
    }
  }
}

export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  applySecurityHeaders(headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function resetRateLimitState(): void {
  rateLimitBuckets.clear();
}

/**
 * The name a hand-rolled flow cookie is set and read under. In production
 * (always https, FIX-75) it carries `__Host-` (FIX-77, Codex review on #815):
 * the browser accepts it only Secure, Path=/ and without Domain, so a sibling
 * host can't plant one; a same-named parent-domain cookie is simply another
 * name, never read.
 */
export function flowCookieName(name: string): string {
  return process.env.NODE_ENV === "production" ? `__Host-${name}` : name;
}

/**
 * Build a `Set-Cookie` header for one of the hand-rolled OAuth state cookies
 * used by the custom signup-google + invitation-google flows.
 *
 *   - Host-only: no `Domain` attribute, so only the host that set it can
 *     read it and no sibling host can plant one (FIX-77). The Google
 *     callback returns to that same host through the frontend's /api proxy.
 *   - `Secure` is added in production. Browsers refuse `Secure` cookies
 *     over plain HTTP, so we leave it off in dev (no TLS on localhost).
 *
 * `name`, `value`, and `maxAge` are the per-call bits. Other attributes
 * are fixed: `Path=/`, `HttpOnly`, `SameSite=Lax` (Lax allows the cookie
 * on the top-level navigation back from Google).
 */
export function buildSignedFlowCookie(opts: { name: string; value: string; maxAgeSeconds: number }): string {
  const parts = [
    `${flowCookieName(opts.name)}=${opts.value}`,
    "Path=/",
    `Max-Age=${opts.maxAgeSeconds}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}
