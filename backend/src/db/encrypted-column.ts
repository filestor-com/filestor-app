import { customType } from "drizzle-orm/pg-core";
import { decryptSecret, encryptSecret } from "../security/secret-crypto";

/**
 * Drizzle column type that transparently envelope-encrypts the value at
 * rest using `secret-crypto.ts`. From the caller's perspective the column
 * holds plain UTF-8 strings — encryption happens on insert/update,
 * decryption on select. Legacy plaintext rows pass through unchanged
 * (decryptSecret returns the input when it lacks the `v1:` prefix), so a
 * mid-migration DB keeps working until the boot-time backfill catches up.
 *
 * Use this wherever the database column holds customer-keyed secret
 * material that Better Auth plugins (or other code we don't fully
 * control) write through the Drizzle table directly — currently the
 * `two_factor.secret` column. Never use it on a column that code compares
 * by value (`WHERE col = ?`): the fresh IV per write means the compare
 * can't match — `two_factor.backup_codes` carries the same envelope via
 * the plugin's `storeBackupCodes` hook for exactly that reason. R2/agent
 * secrets still go through explicit encryptSecret/decryptSecret calls in
 * the service layer because those code paths need access to the raw
 * Drizzle column value to swap clients in/out.
 */
export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType() {
    return "text";
  },
  toDriver(value: string): string {
    // Empty / null → store as-is. encryptSecret returns null on empty
    // input which Drizzle would then send as null to the DB and trip
    // NOT NULL constraints; safer to keep the empty string flowing.
    if (value === null || value === undefined || value === "") return value;
    const ct = encryptSecret(value);
    if (!ct) {
      throw new Error("Encryption failed");
    }
    return ct;
  },
  fromDriver(value: string): string {
    if (value === null || value === undefined || value === "") return value;
    const pt = decryptSecret(value);
    return pt ?? value;
  },
});
