import { lockAuthFactorRows } from "./repositories/auth-security-mutation.repository";
import { sql } from "drizzle-orm";
import { getDb } from "./database";
import { decryptSecret, encryptSecret } from "../security/secret-crypto";

/**
 * Re-encrypts every customer secret column with the CURRENT
 * `FILESTOR_DATA_KEY`. Rows previously sealed under an older key (listed
 * in `FILESTOR_DATA_KEY_PREVIOUS`) are decrypted first via the previous-key
 * fallback in `decryptSecret`, then written back as fresh ciphertext.
 *
 * Idempotent: re-running just produces fresh IVs for every row but the
 * plaintext underneath stays the same. A factor ownership race rejects the
 * transaction; retry the full operation with previous keys retained. Once
 * this completes successfully, the operator can remove `FILESTOR_DATA_KEY_PREVIOUS` — all rows are now
 * decryptable under the current key alone.
 *
 * The column groups (root.r2_secret_access_key, agent.tunnel_key, agent_context_record.record_key,
 * two_factor.{secret,backup_codes}) hold the same v1 envelope — written by
 * the `encryptedText` customType or, for backup_codes, by the twoFactor
 * plugin's `storeBackupCodes` hook (auth.ts). The rotation script
 * intentionally bypasses the customType (raw SQL) so it can:
 *   1. See the *actual* on-disk ciphertext (not auto-decrypted).
 *   2. Drive the decrypt-with-previous-key, re-encrypt-with-current-key
 *      cycle explicitly, with clear failure accounting.
 *
 * Run via `bun run rotate-secrets` from `backend/`.
 */
export async function rotateAllSecrets(): Promise<{
  rootRowsRotated: number;
  agentRowsRotated: number;
  twoFactorRowsRotated: number;
  accountRowsRotated: number;
  failures: number;
}> {
  const db = getDb();
  let rootRowsRotated = 0;
  let agentRowsRotated = 0;
  let twoFactorRowsRotated = 0;
  let accountRowsRotated = 0;
  let failures = 0;

  await db.transaction(async (tx) => {
    // Security owners first, before root/agent/account tuple locks. The target
    // factor identities are frozen; a surviving reassigned target rejects
    // the whole sweep. The CLI must fail before previous keys are retired.
    const twoFactorRows = await lockAuthFactorRows(tx);
    const roots = await tx.execute<{ id: string; r2_secret_access_key: string | null }>(
      sql`SELECT id, r2_secret_access_key FROM root WHERE r2_secret_access_key IS NOT NULL`,
    );
    for (const r of roots.rows ?? []) {
      if (!r.r2_secret_access_key) continue;
      const plaintext = decryptSecret(r.r2_secret_access_key);
      if (plaintext === null) {
        console.warn(`rotate-secrets: failed to decrypt root ${r.id} — neither current nor previous keys match`);
        failures++;
        continue;
      }
      const fresh = encryptSecret(plaintext);
      if (!fresh) throw new Error(`rotate-secrets: failed to encrypt root ${r.id}`);
      await tx.execute(sql`UPDATE root SET r2_secret_access_key = ${fresh} WHERE id = ${r.id}`);
      rootRowsRotated++;
    }

    const records = await tx.execute<{ record_id: string; record_key: string }>(
      sql`SELECT record_id, record_key FROM agent_context_record FOR UPDATE`,
    );
    for (const record of records.rows) {
      const key = decryptSecret(record.record_key);
      const wrapped = key && encryptSecret(key);
      if (!wrapped) throw new Error("Failed to rotate Agent Context key");
      await tx.execute(sql`UPDATE agent_context_record SET record_key = ${wrapped} WHERE record_id = ${record.record_id}`);
    }

    const teams = await tx.execute<{ record_id: string; record_key: string }>(
      sql`SELECT record_id, record_key FROM team_context WHERE record_key IS NOT NULL FOR UPDATE`,
    );
    for (const record of teams.rows) {
      const key = decryptSecret(record.record_key);
      const wrapped = key && encryptSecret(key);
      if (!wrapped) throw new Error("Failed to rotate Team Context key");
      await tx.execute(sql`UPDATE team_context SET record_key = ${wrapped} WHERE record_id = ${record.record_id}`);
    }

    const agents = await tx.execute<{ id: string; tunnel_key: string | null }>(
      sql`SELECT id, tunnel_key FROM agent WHERE tunnel_key IS NOT NULL`,
    );
    for (const r of agents.rows ?? []) {
      if (!r.tunnel_key) continue;
      const plaintext = decryptSecret(r.tunnel_key);
      if (plaintext === null) {
        console.warn(`rotate-secrets: failed to decrypt agent ${r.id} — neither current nor previous keys match`);
        failures++;
        continue;
      }
      const fresh = encryptSecret(plaintext);
      if (!fresh) throw new Error(`rotate-secrets: failed to encrypt agent ${r.id}`);
      await tx.execute(sql`UPDATE agent SET tunnel_key = ${fresh} WHERE id = ${r.id}`);
      agentRowsRotated++;
    }

    for (const r of twoFactorRows) {
      const secretPt = decryptSecret(r.secret);
      const codesPt = decryptSecret(r.backup_codes);
      if (secretPt === null || codesPt === null) {
        console.warn(`rotate-secrets: failed to decrypt two_factor ${r.id} — neither current nor previous keys match`);
        failures++;
        continue;
      }
      const freshSecret = encryptSecret(secretPt);
      const freshCodes = encryptSecret(codesPt);
      if (!freshSecret || !freshCodes) throw new Error(`rotate-secrets: failed to encrypt two_factor ${r.id}`);
      await tx.execute(sql`
        UPDATE two_factor SET secret = ${freshSecret}, backup_codes = ${freshCodes} WHERE id = ${r.id}
      `);
      twoFactorRowsRotated++;
    }

    const accountRows = await tx.execute<{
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

      if (accessToken) {
        const pt = decryptSecret(accessToken);
        if (pt === null) {
          console.warn(`rotate-secrets: failed to decrypt account access_token ${r.id} — neither current nor previous keys match`);
          failures++;
        } else {
          const fresh = encryptSecret(pt);
          if (!fresh) throw new Error(`rotate-secrets: failed to encrypt account access_token ${r.id}`);
          accessToken = fresh;
          dirty = true;
        }
      }
      if (refreshToken) {
        const pt = decryptSecret(refreshToken);
        if (pt === null) {
          console.warn(`rotate-secrets: failed to decrypt account refresh_token ${r.id} — neither current nor previous keys match`);
          failures++;
        } else {
          const fresh = encryptSecret(pt);
          if (!fresh) throw new Error(`rotate-secrets: failed to encrypt account refresh_token ${r.id}`);
          refreshToken = fresh;
          dirty = true;
        }
      }
      if (idToken) {
        const pt = decryptSecret(idToken);
        if (pt === null) {
          console.warn(`rotate-secrets: failed to decrypt account id_token ${r.id} — neither current nor previous keys match`);
          failures++;
        } else {
          const fresh = encryptSecret(pt);
          if (!fresh) throw new Error(`rotate-secrets: failed to encrypt account id_token ${r.id}`);
          idToken = fresh;
          dirty = true;
        }
      }
      if (dirty) {
        await tx.execute(sql`
          UPDATE account
          SET access_token = ${accessToken}, refresh_token = ${refreshToken}, id_token = ${idToken}
          WHERE id = ${r.id}
        `);
        accountRowsRotated++;
      }
    }
  });

  console.log(
    `rotate-secrets: rotated ${rootRowsRotated} root, ${agentRowsRotated} agent, ${twoFactorRowsRotated} two_factor, ${accountRowsRotated} account row(s); ${failures} failure(s)`,
  );
  return { rootRowsRotated, agentRowsRotated, twoFactorRowsRotated, accountRowsRotated, failures };
}
