import { closeSync, openSync, readSync } from "node:fs";
import type { SnapshotSchema } from "../../services/r2-snapshot-store";

type Database = Parameters<SnapshotSchema["initialize"]>[0];
export type SnapshotOpener = (file: string, options: { readonly: boolean; create?: boolean }) => Database;

export function verifySnapshot(
  file: string, open: SnapshotOpener, applicationId: number, digests: ReadonlyMap<number, string>,
  digest: (db: Database) => string, assertInvariants: (db: Database) => void,
): { ok: boolean } {
  let db: Database | undefined;
  try {
    const fd = openSync(file, "r");
    try {
      const header = Buffer.alloc(16);
      if (readSync(fd, header, 0, 16, 0) !== 16 || header.toString("latin1") !== "SQLite format 3\0") return { ok: false };
    } finally {
      closeSync(fd);
    }
    db = open(file, { readonly: true });
    const app = db.query("PRAGMA application_id").get() as { application_id: bigint };
    const version = db.query("PRAGMA user_version").get() as { user_version: bigint };
    const expected = digests.get(Number(version.user_version));
    if (Number(app.application_id) !== applicationId || !expected || digest(db) !== expected) return { ok: false };
    const check = db.query("PRAGMA quick_check(1)").get() as { quick_check: string } | null;
    if (check?.quick_check !== "ok") return { ok: false };
    assertInvariants(db);
    return { ok: true };
  } catch {
    return { ok: false };
  } finally {
    db?.close();
  }
}
