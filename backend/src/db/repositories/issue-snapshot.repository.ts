import type { Database } from "bun:sqlite";
import { closeSync, openSync, readSync } from "node:fs";
import { BOARD_STATE_CODES, BOARD_STATE_LABELS, BOARD_STATES_MAX } from "@filestor/shared/boards";
import type { SnapshotSchema } from "../../services/r2-snapshot-store";
import { ticketPaths } from "@filestor/shared/ticket-tree";
import { readIdentities } from "./issue-sqlite/identity.repository";
import { createTicketTables, verifyTickets } from "./issue-sqlite/ticket-schema";

const APPLICATION_ID = 0x46534953; // FSIS
const VERSION = 7;

type Open = (file: string, options: { readonly: boolean; create?: boolean }) => Database;

/** The opener and schema digest are the same hardened
 *  infrastructure used by Board, supplied by the composition root. */
export class IssueSnapshotSchema implements SnapshotSchema {
  private readonly digests = new Map<number, string>();

  constructor(private readonly open: Open, private readonly digest: (db: Database) => string) {
    const db = open(":memory:", { readonly: false, create: true });
    try {
      this.createBase(db, "reference");
      this.digests.set(1, digest(db));
      for (let version = 2; version <= VERSION; version++) {
        this.upgrade(db, version);
        this.digests.set(version, digest(db));
      }
    } finally {
      db.close();
    }
  }

  initialize(db: Database, id: string): void {
    this.createBase(db, id);
    this.migrate(db);
  }

  private createBase(db: Database, id: string): void {
    db.transaction(() => {
      db.run(`PRAGMA application_id = ${APPLICATION_ID}`);
      db.run(`CREATE TABLE issue_meta (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        database_id TEXT NOT NULL,
        next_number INTEGER NOT NULL CHECK (next_number > 0),
        layout_rev INTEGER NOT NULL CHECK (layout_rev > 0)
      ) STRICT`);
      db.run("INSERT INTO issue_meta VALUES (1, ?, 1, 1)", [id]);
      db.run(`CREATE TABLE issue_state (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('backlog', 'todo', 'in_progress', 'done', 'canceled')),
        position INTEGER NOT NULL UNIQUE CHECK (position >= 0)
      ) STRICT`);
      for (const [position, code] of BOARD_STATE_CODES.entries()) {
        db.run("INSERT INTO issue_state VALUES (?, ?, ?, ?)", [code, BOARD_STATE_LABELS[code], code, position]);
      }
      db.run("PRAGMA user_version = 1");
    })();
  }

  migrate(db: Database): void {
    const { user_version } = db.query("PRAGMA user_version").get() as { user_version: bigint };
    if (user_version < 1n || user_version > VERSION) throw new Error("Unsupported issue database format");
    for (let version = Number(user_version) + 1; version <= VERSION; version++) this.upgrade(db, version);
  }

  private upgrade(db: Database, version: number) {
    if (version === 7) {
      db.transaction(() => {
        db.run(`CREATE TABLE ticket_proposal (
          id TEXT PRIMARY KEY REFERENCES ticket_activity(id), ticket_id TEXT NOT NULL REFERENCES ticket(id),
          rev INTEGER NOT NULL DEFAULT 1 CHECK(rev > 0)
        ) STRICT`);
        db.run(`CREATE TABLE ticket_suggestion (
          id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL REFERENCES ticket_proposal(id),
          position INTEGER NOT NULL, title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 240),
          child_id TEXT UNIQUE REFERENCES ticket(id), UNIQUE(proposal_id, position)
        ) STRICT`);
        db.run("PRAGMA user_version = 7");
      })();
      return;
    }
    if (version === 6) {
      db.transaction(() => {
        db.run("CREATE TABLE issue_default_state (id TEXT PRIMARY KEY REFERENCES issue_state(id) ON DELETE CASCADE) STRICT");
        db.run("PRAGMA user_version = 6");
      })();
      return;
    }
    if (version === 5) {
      db.transaction(() => {
        db.run(`CREATE TABLE ticket_comment (
          id TEXT PRIMARY KEY REFERENCES ticket_activity(id),
          ticket_id TEXT NOT NULL REFERENCES ticket(id),
          author TEXT NOT NULL, body TEXT, edited_at TEXT, redacted_at TEXT,
          body_rev INTEGER NOT NULL CHECK(body_rev > 0),
          CHECK((redacted_at IS NULL AND body IS NOT NULL AND length(CAST(body AS BLOB)) BETWEEN 1 AND 16384)
            OR (redacted_at IS NOT NULL AND body IS NULL))
        ) STRICT`);
        db.run("CREATE INDEX ticket_comments ON ticket_comment(ticket_id)");
        db.run("PRAGMA user_version = 5");
      })();
      return;
    }
    if (version === 4) {
      db.transaction(() => {
        createTicketTables(db);
        db.run("PRAGMA user_version = 4");
      })();
      return;
    }
    if (version === 3) {
      db.transaction(() => {
        db.run(`CREATE TABLE ticket_identity (
          id TEXT PRIMARY KEY CHECK(length(id) = 36),
          parent_id TEXT REFERENCES ticket_identity(id),
          number INTEGER NOT NULL CHECK(number BETWEEN 1 AND 10000),
          next_child INTEGER NOT NULL DEFAULT 1 CHECK(next_child BETWEEN 1 AND 10001),
          UNIQUE(parent_id, number)
        ) STRICT`);
        db.run("CREATE UNIQUE INDEX ticket_root_number ON ticket_identity(number) WHERE parent_id IS NULL");
        db.run("PRAGMA user_version = 3");
      })();
      return;
    }
    if (version !== 2) throw new Error("Unsupported issue database format");
    db.transaction(() => {
      db.run(`CREATE TABLE issue_receipt (
        member_id TEXT NOT NULL, operation TEXT NOT NULL, request_key TEXT NOT NULL CHECK (length(request_key) = 36),
        input_hash TEXT NOT NULL CHECK (length(input_hash) = 64 AND input_hash NOT GLOB '*[^0-9a-f]*'),
        result TEXT NOT NULL, expires_at TEXT NOT NULL, signature TEXT NOT NULL,
        PRIMARY KEY (member_id, operation, request_key)
      ) STRICT`);
      db.run("CREATE INDEX issue_receipt_expiry ON issue_receipt(expires_at)");
      db.run(`CREATE TABLE issue_audit (
        event_id TEXT PRIMARY KEY, payload TEXT NOT NULL, signature TEXT NOT NULL
      ) STRICT`);
      db.run("PRAGMA user_version = 2");
    })();
  }

  assertInvariants(db: Database, id: string): void {
    const meta = db.query("SELECT database_id, next_number, layout_rev FROM issue_meta").get() as
      { database_id: string; next_number: bigint; layout_rev: bigint } | null;
    if (meta?.database_id !== id || meta.next_number < 1n || meta.layout_rev < 1n) throw new Error("Invalid issue database metadata");
    // The longest permitted prefix is a conservative bound for every workspace.
    ticketPaths("XXXXXXXXXX", readIdentities(db), Number(meta.next_number));
    verifyTickets(db);
    const states = db.query("SELECT count(*) AS n, count(DISTINCT category) AS categories FROM issue_state").get() as
      { n: bigint; categories: bigint };
    if (states.n > BOARD_STATES_MAX || Number(states.categories) !== BOARD_STATE_CODES.length) {
      throw new Error("Invalid issue database states");
    }
  }

  verify(file: string, id: string): { ok: boolean } {
    let db: Database | undefined;
    try {
      const fd = openSync(file, "r");
      try {
        const header = Buffer.alloc(16);
        if (readSync(fd, header, 0, 16, 0) !== 16 || header.toString("latin1") !== "SQLite format 3\0") return { ok: false };
      } finally {
        closeSync(fd);
      }
      db = this.open(file, { readonly: true });
      const app = db.query("PRAGMA application_id").get() as { application_id: bigint };
      const version = db.query("PRAGMA user_version").get() as { user_version: bigint };
      const expected = this.digests.get(Number(version.user_version));
      if (Number(app.application_id) !== APPLICATION_ID || !expected || this.digest(db) !== expected) return { ok: false };
      const check = db.query("PRAGMA quick_check(1)").get() as { quick_check: string } | null;
      if (check?.quick_check !== "ok") return { ok: false };
      this.assertInvariants(db, id);
      return { ok: true };
    } catch {
      return { ok: false };
    } finally {
      db?.close();
    }
  }
}
