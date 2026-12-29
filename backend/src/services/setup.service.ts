// Setup bootstrap persistence concerns — the user/org count gates and
// the cross-pod "setup in progress" sentinel. Module-level functions
// taking an injected deps bundle (M6); setup orchestration lives
// in SetupInitializationService, with Better Auth behind an injected port.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { SignupDeps } from "./signup-ports";

/** The subset of SignupDeps the setup flow touches — `provisioning`
 *  is here because the setup use case's mark-verified / rollback calls go
 *  through session-provisioning helpers on the same bundle. */
export type SetupDeps = Pick<
  SignupDeps,
  "authRead" | "appSettings" | "orgs" | "provisioning"
>;

/** Atomically claim the "setup is in progress" sentinel in
 *  `app_settings` so concurrent setup attempts across pods can't
 *  both pass the `userCount === 0` check (audit finding 3.3). Returns
 *  true when this caller claimed the row; false when another caller
 *  beat us to it. Releases via `releaseSetupClaim`.
 *
 *  TTL semantics: a crashed setup leaves the sentinel behind and would
 *  otherwise brick setup forever. The claim stamps `updated_at` to
 *  "now"; on every claim attempt we first sweep stale rows older than
 *  `SETUP_CLAIM_TTL_MS`. This trades a tight cross-pod serialization
 *  window (the TTL) for crash recovery without operator intervention.
 *  The TTL is sized generously vs. the actual setup work (a Better Auth
 *  signUpEmail + createOrganization round-trip is sub-second). */
const SETUP_CLAIM_KEY = "setup_in_progress";
const SETUP_CLAIM_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function countRegisteredUsers(deps: SetupDeps): Promise<number> {
  return deps.authRead.countUsers();
}

export async function tryClaimSetup(deps: SetupDeps): Promise<boolean> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - SETUP_CLAIM_TTL_MS);
  // Stale-row sweep: drop any prior claim older than the TTL so a
  // crashed setup attempt doesn't permanently block retries.
  await deps.appSettings.deleteIfUpdatedBefore(SETUP_CLAIM_KEY, cutoff);
  return deps.appSettings.insertIfAbsent(SETUP_CLAIM_KEY, "1");
}

export async function releaseSetupClaim(deps: SetupDeps): Promise<void> {
  await deps.appSettings.deleteByName(SETUP_CLAIM_KEY).catch((err) => {
    console.error("releaseSetupClaim failed (non-fatal)", { err });
  });
}

/** Bootstrap-only gate for `/setup/finalize`: the OAuth-bootstrapped
 *  user must not already hold a membership anywhere. */
export async function userBelongsToAnyOrg(deps: SetupDeps, userId: string): Promise<boolean> {
  return (await deps.orgs.listMemberships(userId)).length > 0;
}

/** The finalize flow only creates the very first organization. */
export async function anyOrganizationExists(deps: SetupDeps): Promise<boolean> {
  return (await deps.orgs.countOrganizations()) > 0;
}

// ── Setup token (SEC-03, docs/design/security-setup-token.md) ─────────
// The bootstrap routes require an operator-held secret: FILESTOR_SETUP_TOKEN
// when set, otherwise a token generated at boot whose SHA-256 lives in
// app_settings. Only digests are stored or compared.

const SETUP_TOKEN_KEY = "setup_token_sha256";
export const SETUP_TOKEN_ENV = "FILESTOR_SETUP_TOKEN";
export const MIN_SETUP_TOKEN_LENGTH = 32;

type SetupTokenEnv = Record<string, string | undefined>;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function configuredSetupToken(env: SetupTokenEnv): string | null {
  const value = env[SETUP_TOKEN_ENV];
  return value ? value : null;
}

/** Bootstrap is pending until both a user and the first organization
 *  exist: `/api/setup` covers "no user", `/api/setup/finalize` covers a
 *  bootstrap user with no organization yet. */
async function bootstrapPending(deps: SetupDeps): Promise<boolean> {
  return (await countRegisteredUsers(deps)) === 0 || !(await anyOrganizationExists(deps));
}

/** Boot-time preparation (composition root only). Once bootstrap is
 *  complete, drops any leftover digest and ignores FILESTOR_SETUP_TOKEN.
 *  While pending: throws on a too-short FILESTOR_SETUP_TOKEN; without the
 *  env var, generates a fresh token, replaces the stored digest (so the
 *  latest boot's token is the valid one) and logs the plaintext once. */
export async function prepareSetupTokenAtBoot(
  deps: SetupDeps,
  options: { env?: SetupTokenEnv; log?: (message: string) => void; publicApiUrl?: string } = {},
): Promise<{ generated: boolean }> {
  const env = options.env ?? process.env;
  const log = options.log ?? ((message: string) => console.log(message));
  if (!(await bootstrapPending(deps))) {
    await deps.appSettings.deleteByName(SETUP_TOKEN_KEY);
    return { generated: false };
  }
  const configured = configuredSetupToken(env);
  if (configured !== null && configured.length < MIN_SETUP_TOKEN_LENGTH) {
    throw new Error(`${SETUP_TOKEN_ENV} must be at least ${MIN_SETUP_TOKEN_LENGTH} characters`);
  }
  await deps.appSettings.deleteByName(SETUP_TOKEN_KEY);
  if (configured !== null) {
    log(`First-run setup is pending. POST /api/setup (or /api/setup/finalize) with "setupToken" set to the value of ${SETUP_TOKEN_ENV}.`);
    return { generated: false };
  }
  const token = randomBytes(32).toString("base64url");
  if (!(await deps.appSettings.insertIfAbsent(SETUP_TOKEN_KEY, sha256(token).toString("hex")))) {
    // Another replica booted at the same moment and stored its own token.
    log(`First-run setup is pending; another instance generated the setup token. Use the token from its log, or set ${SETUP_TOKEN_ENV}.`);
    return { generated: false };
  }
  const api = (options.publicApiUrl ?? "").replace(/\/+$/, "") || "<backend-url>";
  log([
    "First-run setup is pending. One-time setup token (valid until setup completes or the next restart):",
    `  ${token}`,
    `  curl -X POST ${api}/api/setup -H 'content-type: application/json' \\`,
    `    -d '{"setupToken":"${token}","email":"...","username":"...","password":"...","organizationName":"..."}'`,
    "If a bootstrap user already exists without an organization, send the same token to POST /api/setup/finalize.",
    `With several replicas, the most recently started instance's token is the valid one; set ${SETUP_TOKEN_ENV} to pin it.`,
  ].join("\n"));
  return { generated: true };
}

/** Constant-time check of a presented setup token against the configured
 *  source. Fails closed when no source exists or nothing was presented. */
export async function verifySetupToken(
  deps: SetupDeps,
  presented: string | undefined | null,
  env: SetupTokenEnv = process.env,
): Promise<boolean> {
  if (typeof presented !== "string" || presented.length === 0) return false;
  const configured = configuredSetupToken(env);
  let expected: Buffer;
  if (configured !== null) {
    if (configured.length < MIN_SETUP_TOKEN_LENGTH) return false;
    expected = sha256(configured);
  } else {
    const stored = await deps.appSettings.get(SETUP_TOKEN_KEY);
    if (!stored || !/^[0-9a-f]{64}$/.test(stored)) return false;
    expected = Buffer.from(stored, "hex");
  }
  return timingSafeEqual(sha256(presented), expected);
}

/** Drop the generated digest once setup has succeeded. */
export async function consumeSetupToken(deps: SetupDeps): Promise<void> {
  await deps.appSettings.deleteByName(SETUP_TOKEN_KEY).catch((err) => {
    console.error("consumeSetupToken failed (non-fatal)", { err });
  });
}
