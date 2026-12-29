import { lockAuthFactorRows } from "./repositories/auth-security-mutation.repository";
import { sql } from "drizzle-orm";
import { getDb } from "./database";
import { encryptSecret, isEncrypted } from "../security/secret-crypto";

/**
 * One-shot idempotent backfill that re-encrypts any plaintext customer
 * secrets that pre-date the envelope-encryption rollout. Safe to run on
 * every backend boot: rows already in `v1:…` form are skipped, only
 * legacy plaintext gets touched. A surviving factor that changes owner while
 * its lock is awaited rejects this invocation and startup. Earlier idempotent
 * row migrations may remain committed; the failed factor transaction cannot
 * report success. Retry through a fresh invocation with new owner resolution.
 *
 * Covers:
 *   - root.r2_secret_access_key (Cloudflare R2 / S3 secret key)
 *   - agent.tunnel_key (HMAC signing key for the tunnel handoff)
 *   - two_factor.secret + two_factor.backup_codes (TOTP material)
 *   - account.access_token / refresh_token / id_token (OAuth material)
 *
 * All three column groups now use the `encryptedText` customType, which
 * means Drizzle auto-encrypts on insert/update and auto-decrypts on
 * select. To inspect the *on-disk* form (and not double-encrypt rows
 * that are already wrapped) the backfill bypasses Drizzle and uses raw
 * SQL throughout — both for the SELECT (to see the actual stored
 * column) and the UPDATE (to write ciphertext directly, skipping the
 * customType's toDriver path which would re-encrypt and pick a fresh
 * IV unnecessarily).
 *
 * `agent.agent_secret_hash` and `agent.enroll_secret_hash` are already
 * hashes (SHA-256), not recoverable plaintext, so they're left alone.
 */
export async function encryptLegacyPlaintextSecrets(): Promise<{
  rootRowsEncrypted: number;
  agentRowsEncrypted: number;
  twoFactorRowsEncrypted: number;
  accountRowsEncrypted: number;
}> {
  const db = getDb();
  let rootRowsEncrypted = 0;
  let agentRowsEncrypted = 0;
  let twoFactorRowsEncrypted = 0;
  let accountRowsEncrypted = 0;

  const roots = await db.execute<{ id: string; r2_secret_access_key: string | null }>(
    sql`SELECT id, r2_secret_access_key FROM root WHERE r2_secret_access_key IS NOT NULL`,
  );
  for (const r of roots.rows ?? []) {
    if (!r.r2_secret_access_key || isEncrypted(r.r2_secret_access_key)) continue;
    const ct = encryptSecret(r.r2_secret_access_key);
    if (!ct) continue;
    await db.execute(sql`UPDATE root SET r2_secret_access_key = ${ct} WHERE id = ${r.id}`);
    rootRowsEncrypted++;
  }

  const agents = await db.execute<{ id: string; tunnel_key: string | null }>(
    sql`SELECT id, tunnel_key FROM agent WHERE tunnel_key IS NOT NULL`,
  );
  for (const r of agents.rows ?? []) {
    if (!r.tunnel_key || isEncrypted(r.tunnel_key)) continue;
    const ct = encryptSecret(r.tunnel_key);
    if (!ct) continue;
    await db.execute(sql`UPDATE agent SET tunnel_key = ${ct} WHERE id = ${r.id}`);
    agentRowsEncrypted++;
  }

  const twoFactorIds = await db.execute<{ id: string }>(sql`SELECT id FROM two_factor`);
  for (const target of twoFactorIds.rows) {
    await db.transaction(async tx => {
      // Re-read raw values only after owner/security locks. A stale boot-time
      // ciphertext snapshot must not overwrite a concurrently reset factor.
      // A still-live reassigned row throws; only a genuinely deleted row can
      // return empty. Do not catch that failure as a successful startup sweep.
      const [r] = await lockAuthFactorRows(tx, target.id);
      if (!r) return;
      let dirty = false;
      let secret = r.secret;
      let backupCodes = r.backup_codes;
      if (secret && !isEncrypted(secret)) {
        const ct = encryptSecret(secret);
        if (ct) { secret = ct; dirty = true; }
      }
      if (backupCodes && !isEncrypted(backupCodes)) {
        const ct = encryptSecret(backupCodes);
        if (ct) { backupCodes = ct; dirty = true; }
      }
      if (dirty) {
        await tx.execute(sql`UPDATE two_factor SET secret = ${secret}, backup_codes = ${backupCodes} WHERE id = ${r.id}`);
        twoFactorRowsEncrypted++;
      }
    });
  }

  const accountRows = await db.execute<{
    id: string;
    access_token: string | null;
    refresh_token: string | null;
    id_token: string | null;
  }>(sql`
    SELECT id, access_token, refresh_token, id_token
    FROM account
    WHERE access_token IS NOT NULL OR refresh_token IS NOT NULL OR id_token IS NOT NULL
  `);
  for (const r of accountRows.rows ?? []) {
    let dirty = false;
    let accessToken = r.access_token;
    let refreshToken = r.refresh_token;
    let idToken = r.id_token;
    if (accessToken && !isEncrypted(accessToken)) {
      const ct = encryptSecret(accessToken);
      if (!ct) throw new Error(`secret-migration: failed to encrypt account access_token ${r.id}`);
      accessToken = ct;
      dirty = true;
    }
    if (refreshToken && !isEncrypted(refreshToken)) {
      const ct = encryptSecret(refreshToken);
      if (!ct) throw new Error(`secret-migration: failed to encrypt account refresh_token ${r.id}`);
      refreshToken = ct;
      dirty = true;
    }
    if (idToken && !isEncrypted(idToken)) {
      const ct = encryptSecret(idToken);
      if (!ct) throw new Error(`secret-migration: failed to encrypt account id_token ${r.id}`);
      idToken = ct;
      dirty = true;
    }
    if (dirty) {
      await db.execute(sql`
        UPDATE account
        SET access_token = ${accessToken}, refresh_token = ${refreshToken}, id_token = ${idToken}
        WHERE id = ${r.id}
      `);
      accountRowsEncrypted++;
    }
  }

  if (rootRowsEncrypted > 0 || agentRowsEncrypted > 0 || twoFactorRowsEncrypted > 0 || accountRowsEncrypted > 0) {
    console.log(
      `secret-migration: encrypted ${rootRowsEncrypted} root, ${agentRowsEncrypted} agent, ${twoFactorRowsEncrypted} two_factor, ${accountRowsEncrypted} account row(s) at rest`,
    );
  }

  return { rootRowsEncrypted, agentRowsEncrypted, twoFactorRowsEncrypted, accountRowsEncrypted };
}
