import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type { SavedInstruction } from "../../services/agent-context.service";
import type { ContextFiles, ContextLocation, PersonalList, R2ContextStore, RecordKey } from "../../services/context-storage";
import type { SnapshotSchema } from "../../services/r2-snapshot-store";
import { verifySnapshot, type SnapshotOpener } from "./verify-snapshot";

type Database = ReturnType<SnapshotOpener>;
const APPLICATION_ID = 0x46534143; // FSAC

export class ContextSnapshotSchema implements SnapshotSchema {
  private readonly digests = new Map<number, string>();

  constructor(private readonly open: SnapshotOpener, private readonly digest: (db: Database) => string, private readonly team = false) {
    const db = open(":memory:", { readonly: false, create: true });
    try {
      this.initialize(db, "reference");
      this.digests.set(1, digest(db));
    } finally {
      db.close();
    }
  }

  private get applicationId() { return this.team ? 0x46535443 : APPLICATION_ID; }

  initialize(db: Database, id: string) {
    db.run(`PRAGMA application_id = ${this.applicationId}`);
    db.run("PRAGMA user_version = 1");
    db.run("CREATE TABLE context_meta (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), database_id TEXT NOT NULL) STRICT");
    db.run("INSERT INTO context_meta VALUES (1, ?)", [id]);
    db.run("CREATE TABLE personal_list (id TEXT PRIMARY KEY, payload BLOB NOT NULL CHECK(length(payload) > 28)) STRICT");
  }

  migrate() { /* Only version 1 is supported. */ }

  assertInvariants(db: Database, id: string) {
    const meta = db.query("SELECT database_id FROM context_meta WHERE singleton = 1").get() as { database_id: string } | null;
    if (meta?.database_id !== id) throw new Error("Invalid Agent Context database");
  }

  verify(file: string, id: string) {
    return verifySnapshot(file, this.open, this.applicationId, this.digests, this.digest, db => this.assertInvariants(db, id));
  }
}

// Fresh key and record ID for every revision. Only PostgreSQL's committed
// pointer is readable, even if a previous snapshot is restored in the bucket.
function binding(location: ContextLocation, recordId: string) {
  return Buffer.from(location.teamOrganizationId
    ? JSON.stringify(["team", location.teamOrganizationId, location.databaseId, recordId])
    : location.databaseId + recordId);
}

function append(db: Database, location: ContextLocation, items: SavedInstruction[]): RecordKey {
  const recordId = randomUUID();
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(binding(location, recordId));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(items), "utf8"), cipher.final()]);
  db.run("INSERT INTO personal_list VALUES (?, ?)", [recordId, Buffer.concat([iv, cipher.getAuthTag(), encrypted])]);
  return { recordId, recordKey: key.toString("base64") };
}

export class SqliteContextFiles implements ContextFiles {
  constructor(private readonly store: R2ContextStore) {}

  async create(location: ContextLocation, lists: PersonalList[]) {
    const keys: RecordKey[] = [];
    const created = await this.store.create(location, db => {
      for (const list of lists) keys.push(append(db, location, list.items));
    });
    if (!created) throw this.store.unavailable();
    return keys;
  }

  read(location: ContextLocation, key: RecordKey | null): Promise<SavedInstruction[]> {
    return this.store.read(location, db => {
      if (!key) return [];
      const row = db.query("SELECT payload FROM personal_list WHERE id = ?").get(key.recordId) as { payload: Uint8Array } | null;
      if (!row) throw this.store.unavailable();
      try {
        const data = row.payload;
        const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key.recordKey, "base64"), data.subarray(0, 12));
        decipher.setAAD(binding(location, key.recordId));
        decipher.setAuthTag(data.subarray(12, 28));
        return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8"));
      } catch {
        throw this.store.unavailable();
      }
    });
  }

  publish(location: ContextLocation, live: string[], items: SavedInstruction[]) {
    return this.store.write(location, db => {
      // Retain every committed record through the conditional PUT and pointer
      // commit. A failed transaction leaves only unreachable ciphertext.
      const remaining = new Set(live);
      for (const { id } of db.query("SELECT id FROM personal_list").all() as { id: string }[]) {
        if (!remaining.delete(id)) db.run("DELETE FROM personal_list WHERE id = ?", [id]);
      }
      if (remaining.size) throw this.store.unavailable();
      return items.length ? append(db, location, items) : null;
    }, { compact: true });
  }

  destroy(location: ContextLocation) {
    return this.store.destroy(location);
  }
}
