import type { Database } from "bun:sqlite";

export function createTicketTables(db: Database) {
  db.run(`CREATE TABLE ticket (
    id TEXT PRIMARY KEY REFERENCES ticket_identity(id),
    title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 240),
    description TEXT NOT NULL CHECK(length(CAST(description AS BLOB)) <= 65536),
    type TEXT NOT NULL CHECK(type IN ('epic','story','task','bug','investigation')),
    state_id TEXT NOT NULL REFERENCES issue_state(id),
    state TEXT NOT NULL,
    priority INTEGER NOT NULL CHECK(priority BETWEEN 0 AND 4),
    assignee TEXT, due_date TEXT, labels TEXT NOT NULL CHECK(length(labels) <= 16384),
    title_rev INTEGER NOT NULL DEFAULT 1 CHECK(title_rev > 0),
    description_rev INTEGER NOT NULL DEFAULT 1 CHECK(description_rev > 0),
    type_rev INTEGER NOT NULL DEFAULT 1 CHECK(type_rev > 0),
    state_rev INTEGER NOT NULL DEFAULT 1 CHECK(state_rev > 0),
    priority_rev INTEGER NOT NULL DEFAULT 1 CHECK(priority_rev > 0),
    assignee_rev INTEGER NOT NULL DEFAULT 1 CHECK(assignee_rev > 0),
    due_rev INTEGER NOT NULL DEFAULT 1 CHECK(due_rev > 0),
    labels_rev INTEGER NOT NULL DEFAULT 1 CHECK(labels_rev > 0),
    archive_rev INTEGER NOT NULL DEFAULT 1 CHECK(archive_rev > 0),
    archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    human_state_changed_at TEXT NOT NULL, last_work_at TEXT NOT NULL, last_work_user TEXT NOT NULL,
    last_work_origin TEXT NOT NULL CHECK(last_work_origin IN ('session','token')), last_work_client TEXT
  ) STRICT`);
  db.run("CREATE INDEX ticket_state ON ticket(state_id)");
  db.run(`CREATE TABLE ticket_activity (
    id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL REFERENCES ticket(id),
    action TEXT NOT NULL, fields TEXT NOT NULL, actor_user_id TEXT NOT NULL,
    origin TEXT NOT NULL CHECK(origin IN ('session','token')), client_label TEXT, created_at TEXT NOT NULL
  ) STRICT`);
  db.run("CREATE INDEX ticket_history ON ticket_activity(ticket_id, created_at, id)");
}

export function verifyTickets(db: Database) {
  if ((db.query("PRAGMA user_version").get() as { user_version: bigint }).user_version < 4n) return;
  if (db.query("PRAGMA foreign_key_check").get() ||
      db.query("SELECT 1 FROM ticket t JOIN issue_state s ON s.id = t.state_id WHERE t.state <> s.category LIMIT 1").get()) {
    throw new Error("Invalid ticket references");
  }
  const rows = db.query("SELECT title, labels FROM ticket").all() as Array<{ title: string; labels: string }>;
  for (const { title, labels } of rows) {
    if (!title || title !== title.trim() || title.length > 240 || /[\r\n\0]/.test(title)) {
      throw new Error("Invalid ticket title");
    }
    const values = JSON.parse(labels);
    if (!Array.isArray(values) || values.length > 32 || new Set(values).size !== values.length ||
        values.some((s) => typeof s !== "string" || !s || s !== s.trim() || s.length > 64 || /[\r\n\0]/.test(s))) {
      throw new Error("Invalid ticket labels");
    }
  }
}
