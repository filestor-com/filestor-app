// The board database's schema, migrations and integrity checks (S1d,
// docs/design/board-storage-sqlite-r2.md sections 7 and 11). The file comes
// from the customer's bucket, so it is untrusted input: it is opened with
// trusted_schema off, never loads extensions or attaches anything, and is
// used only after these checks pass.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { closeSync, openSync, readSync } from "node:fs";

/** `PRAGMA application_id`: "FSBD". */
export const BOARD_APPLICATION_ID = 0x46534244;
export { BOARD_DATABASE_MAX_BYTES } from "./board-store-ports";

/** Schema migrations, one list of statements per version. Version N is the
 *  result of applying lists 1..N in order. Later slices append versions for
 *  their tables (issues, comments, activity, receipts, outboxes). */
const MIGRATIONS: readonly (readonly string[])[] = [
  [
    `CREATE TABLE board_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT`,
  ],
  // v2 (S1f-1, section 15): issues and their activity. Timestamps are ISO
  // text; ranks and revisions are 64-bit integers. Rank uniqueness is checked
  // by the adapter inside the write (the board has one writer); the FTS5
  // index is external-content, maintained by the adapter (no triggers), and
  // uses secure-delete so removed text leaves no index terms behind.
  [
    `INSERT INTO board_meta (key, value) VALUES ('next_issue_number', '1')`,
    `CREATE TABLE board_issue (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL CHECK (state IN ('backlog', 'todo', 'in_progress', 'done', 'canceled')),
      priority INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4),
      assignee_member_id TEXT,
      due_date TEXT,
      rank INTEGER NOT NULL,
      title_rev INTEGER NOT NULL DEFAULT 1,
      description_rev INTEGER NOT NULL DEFAULT 1,
      state_rev INTEGER NOT NULL DEFAULT 1,
      priority_rev INTEGER NOT NULL DEFAULT 1,
      assignee_rev INTEGER NOT NULL DEFAULT 1,
      due_date_rev INTEGER NOT NULL DEFAULT 1,
      order_rev INTEGER NOT NULL DEFAULT 1,
      archive_rev INTEGER NOT NULL DEFAULT 1,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      state_changed_at TEXT,
      last_work_at TEXT,
      last_work_user_id TEXT,
      last_work_origin TEXT,
      last_work_client TEXT,
      open_question_comment_id TEXT
    ) STRICT`,
    `CREATE INDEX board_issue_rank ON board_issue (rank)`,
    `CREATE INDEX board_issue_updated ON board_issue (updated_at, id)`,
    `CREATE TABLE board_activity (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id TEXT NOT NULL REFERENCES board_issue (id) ON DELETE CASCADE,
      actor_user_id TEXT,
      action TEXT NOT NULL,
      fields TEXT NOT NULL DEFAULT '[]',
      origin TEXT NOT NULL DEFAULT 'session',
      client_label TEXT,
      created_at TEXT NOT NULL
    ) STRICT`,
    `CREATE INDEX board_activity_issue ON board_activity (issue_id, sequence)`,
    `CREATE VIRTUAL TABLE board_issue_fts USING fts5(title, description, content='board_issue', content_rowid='rowid')`,
    `INSERT INTO board_issue_fts (board_issue_fts, rank) VALUES ('secure-delete', 1)`,
  ],
  // v3 (S1f-3, sections 5 and 15.3): idempotency receipts, written in the
  // same transaction as their change. A board file holds one board, so a key
  // is unique per board (D7): actor member, operation and request key.
  [
    `CREATE TABLE board_request (
      actor_member_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      request_key TEXT NOT NULL CHECK (length(request_key) = 36),
      input_hash TEXT NOT NULL CHECK (length(input_hash) = 64 AND input_hash NOT GLOB '*[^0-9a-f]*'),
      result_ref TEXT NOT NULL DEFAULT '{}',
      expires_at TEXT NOT NULL,
      PRIMARY KEY (actor_member_id, operation, request_key)
    ) STRICT`,
    `CREATE INDEX board_request_expires ON board_request (expires_at)`,
  ],
  // v4 (S1g, section 15): comments and questions, removed with their issue.
  // Authors and resolvers are user IDs resolved from Postgres when read.
  [
    `CREATE TABLE board_comment (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL REFERENCES board_issue (id) ON DELETE CASCADE,
      author_user_id TEXT,
      body TEXT,
      redacted_at TEXT,
      body_rev INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      origin TEXT NOT NULL DEFAULT 'session',
      client_label TEXT,
      intent TEXT NOT NULL DEFAULT 'comment' CHECK (intent IN ('comment', 'question')),
      question_state TEXT CHECK (question_state IN ('open', 'answered', 'replaced')),
      question_resolved_reason TEXT CHECK (question_resolved_reason IN ('reply', 'marked', 'replaced')),
      question_resolved_at TEXT,
      question_resolved_by_user_id TEXT,
      CHECK ((redacted_at IS NULL AND body IS NOT NULL) OR (redacted_at IS NOT NULL AND body IS NULL))
    ) STRICT`,
    `CREATE INDEX board_comment_issue ON board_comment (issue_id, created_at, id)`,
  ],
  // v5 (S1h-1, sections 7 and 15): image asset records, removed with their
  // issue. The bytes are objects beside the database; write intents and
  // purge records stay in Postgres as cleanup bookkeeping.
  [
    `CREATE TABLE board_asset (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL REFERENCES board_issue (id) ON DELETE CASCADE,
      object_key TEXT NOT NULL UNIQUE,
      state TEXT NOT NULL CHECK (state IN ('pending', 'ready', 'deleting', 'failed')),
      media_type TEXT CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp')),
      byte_size INTEGER NOT NULL CHECK (byte_size >= 0 AND byte_size <= 10485760),
      sha256 TEXT CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
      original_name TEXT CHECK (length(original_name) <= 255),
      created_by_member_id TEXT,
      error_code TEXT,
      generation INTEGER NOT NULL DEFAULT 1,
      normalization_version INTEGER,
      metadata_stripped INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (state <> 'ready' OR (media_type IS NOT NULL AND sha256 IS NOT NULL
        AND normalization_version IS NOT NULL AND metadata_stripped IS 1))
    ) STRICT`,
    `CREATE INDEX board_asset_issue ON board_asset (issue_id, id)`,
  ],
  // v6 (S1i-1, sections 5.1, 6 and 15.2): the outbox. A bucket board's write
  // cannot write Postgres (it may run again or roll back), so audit events,
  // job enqueues and asset bookkeeping are committed here with the change,
  // signed, and drained into Postgres after the upload (S1i-2). Receipts
  // gain a signature too.
  [
    `CREATE TABLE board_outbox (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('audit', 'job', 'asset_write', 'asset_write_settle', 'asset_purge', 'asset_purge_pass', 'asset_purge_deleted')),
      payload TEXT NOT NULL,
      signature TEXT NOT NULL CHECK (length(signature) = 64)
    ) STRICT`,
    `ALTER TABLE board_request ADD COLUMN signature TEXT`,
  ],
  // v7 (S1j-1, section 15.7): GitHub issue copies, with Postgres's checks.
  // The binding row stays in Postgres; a binding names one board, so its
  // labels and milestones live in that board's file, keyed by binding ID
  // with no foreign key to it. A copy's milestone has none either (a missing
  // milestone reads as none). Copies, their labels, assignees and comments
  // are removed with their issue.
  [
    `CREATE TABLE board_github_label (
      binding_id TEXT NOT NULL,
      label_id INTEGER NOT NULL CHECK (label_id > 0),
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 256),
      color TEXT NOT NULL CHECK (length(color) = 6 AND color NOT GLOB '*[^0-9a-fA-F]*'),
      description TEXT CHECK (description IS NULL OR length(description) <= 1024),
      PRIMARY KEY (binding_id, label_id)
    ) STRICT`,
    `CREATE TABLE board_github_milestone (
      binding_id TEXT NOT NULL,
      milestone_id INTEGER NOT NULL CHECK (milestone_id > 0),
      number INTEGER NOT NULL CHECK (number > 0),
      title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 1024),
      description TEXT CHECK (description IS NULL OR length(CAST(description AS BLOB)) <= 65536),
      state TEXT NOT NULL CHECK (state IN ('open', 'closed')),
      due_on TEXT,
      PRIMARY KEY (binding_id, milestone_id)
    ) STRICT`,
    `CREATE TABLE board_github_issue (
      issue_id TEXT PRIMARY KEY REFERENCES board_issue (id) ON DELETE CASCADE,
      binding_id TEXT NOT NULL,
      provider_host TEXT NOT NULL DEFAULT 'github.com' CHECK (provider_host = 'github.com'),
      repository_id INTEGER NOT NULL CHECK (repository_id > 0),
      source_issue_id INTEGER NOT NULL CHECK (source_issue_id > 0),
      node_id TEXT NOT NULL CHECK (length(node_id) BETWEEN 1 AND 100),
      number INTEGER NOT NULL CHECK (number > 0),
      html_url TEXT NOT NULL CHECK (substr(html_url, 1, 19) = 'https://github.com/' AND length(html_url) <= 512),
      source_state TEXT NOT NULL CHECK (source_state IN ('open', 'closed')),
      source_state_reason TEXT CHECK (source_state_reason IS NULL
        OR (length(source_state_reason) BETWEEN 1 AND 32 AND source_state_reason NOT GLOB '*[^a-z_]*')),
      author_id INTEGER,
      author_login TEXT CHECK (author_login IS NULL OR length(author_login) BETWEEN 1 AND 100),
      milestone_id INTEGER,
      source_created_at TEXT NOT NULL,
      source_updated_at TEXT NOT NULL,
      source_closed_at TEXT,
      source_deleted_at TEXT,
      last_open_state TEXT NOT NULL DEFAULT 'todo' CHECK (last_open_state IN ('backlog', 'todo', 'in_progress')),
      title_truncated INTEGER NOT NULL DEFAULT 0 CHECK (title_truncated IN (0, 1)),
      body_truncated INTEGER NOT NULL DEFAULT 0 CHECK (body_truncated IN (0, 1)),
      imported_generation INTEGER NOT NULL CHECK (imported_generation > 0),
      imported_at TEXT NOT NULL,
      linked_outside_scope INTEGER NOT NULL DEFAULT 0 CHECK (linked_outside_scope IN (0, 1)),
      linked_not_loaded INTEGER NOT NULL DEFAULT 0 CHECK (linked_not_loaded IN (0, 1)),
      links_truncated INTEGER NOT NULL DEFAULT 0 CHECK (links_truncated IN (0, 1)),
      links TEXT CHECK (links IS NULL OR (json_valid(links) AND json_type(links) = 'object' AND length(CAST(links AS BLOB)) <= 4096)),
      UNIQUE (provider_host, repository_id, node_id),
      UNIQUE (provider_host, repository_id, source_issue_id)
    ) STRICT`,
    `CREATE INDEX board_github_issue_binding ON board_github_issue (binding_id, number)`,
    `CREATE INDEX board_github_issue_binding_issue ON board_github_issue (binding_id, issue_id)`,
    `CREATE TABLE board_github_issue_label (
      issue_id TEXT NOT NULL REFERENCES board_github_issue (issue_id) ON DELETE CASCADE,
      binding_id TEXT NOT NULL,
      label_id INTEGER NOT NULL,
      PRIMARY KEY (issue_id, label_id),
      FOREIGN KEY (binding_id, label_id) REFERENCES board_github_label (binding_id, label_id) ON DELETE CASCADE
    ) STRICT`,
    `CREATE INDEX board_github_issue_label_label ON board_github_issue_label (binding_id, label_id)`,
    `CREATE TABLE board_github_issue_assignee (
      issue_id TEXT NOT NULL REFERENCES board_github_issue (issue_id) ON DELETE CASCADE,
      github_user_id INTEGER NOT NULL CHECK (github_user_id > 0),
      login TEXT NOT NULL CHECK (length(login) BETWEEN 1 AND 100),
      position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 9),
      PRIMARY KEY (issue_id, github_user_id),
      UNIQUE (issue_id, position)
    ) STRICT`,
    `CREATE TABLE board_github_comment (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL REFERENCES board_github_issue (issue_id) ON DELETE CASCADE,
      source_comment_id INTEGER NOT NULL CHECK (source_comment_id > 0),
      node_id TEXT NOT NULL CHECK (length(node_id) BETWEEN 1 AND 100),
      author_id INTEGER,
      author_login TEXT CHECK (author_login IS NULL OR length(author_login) BETWEEN 1 AND 100),
      html_url TEXT NOT NULL CHECK (substr(html_url, 1, 19) = 'https://github.com/' AND length(html_url) <= 512),
      body TEXT CHECK (body IS NULL OR length(CAST(body AS BLOB)) <= 65536),
      body_truncated INTEGER NOT NULL DEFAULT 0 CHECK (body_truncated IN (0, 1)),
      source_created_at TEXT NOT NULL,
      source_updated_at TEXT NOT NULL,
      suppressed_at TEXT,
      suppressed_by_user_id TEXT,
      imported_generation INTEGER NOT NULL CHECK (imported_generation >= 0),
      UNIQUE (issue_id, source_comment_id),
      CHECK ((suppressed_at IS NULL) = (body IS NOT NULL))
    ) STRICT`,
    `CREATE INDEX board_github_comment_order ON board_github_comment (issue_id, source_created_at, source_comment_id)`,
    `CREATE INDEX board_github_comment_source ON board_github_comment (source_comment_id)`,
    `CREATE TABLE board_github_exclusion (
      provider_host TEXT NOT NULL DEFAULT 'github.com' CHECK (provider_host = 'github.com'),
      repository_id INTEGER NOT NULL CHECK (repository_id > 0),
      source_issue_id INTEGER NOT NULL CHECK (source_issue_id > 0),
      removed_by_user_id TEXT,
      removed_at TEXT NOT NULL,
      PRIMARY KEY (provider_host, repository_id, source_issue_id)
    ) STRICT`,
  ],
  // v8 (S1j-2, section 15.7): linked pull requests, with Postgres's checks.
  // A pull request belongs to its base repository's binding (no foreign key:
  // the binding row is in Postgres); links belong to the issue. Counts,
  // rollups and per-family freshness only, never bodies, diffs or logs.
  [
    `CREATE TABLE board_pr (
      id TEXT PRIMARY KEY,
      binding_id TEXT NOT NULL,
      repository_id INTEGER NOT NULL CHECK (repository_id > 0),
      node_id TEXT NOT NULL CHECK (length(node_id) BETWEEN 1 AND 100),
      number INTEGER NOT NULL CHECK (number > 0),
      title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 1024),
      html_url TEXT NOT NULL CHECK (substr(html_url, 1, 19) = 'https://github.com/' AND length(html_url) <= 512),
      state TEXT NOT NULL CHECK (state IN ('draft', 'open', 'merged', 'closed')),
      head_label TEXT NOT NULL CHECK (length(head_label) BETWEEN 1 AND 512),
      base_ref TEXT NOT NULL CHECK (length(base_ref) BETWEEN 1 AND 512),
      head_sha TEXT NOT NULL CHECK (length(head_sha) = 40 AND head_sha NOT GLOB '*[^0-9a-f]*'),
      author_github_id INTEGER,
      author_login TEXT CHECK (author_login IS NULL OR length(author_login) BETWEEN 1 AND 100),
      merged_by_github_id INTEGER,
      merged_by_login TEXT CHECK (merged_by_login IS NULL OR length(merged_by_login) BETWEEN 1 AND 100),
      commits INTEGER CHECK (commits IS NULL OR commits >= 0),
      additions INTEGER CHECK (additions IS NULL OR additions >= 0),
      deletions INTEGER CHECK (deletions IS NULL OR deletions >= 0),
      changed_files INTEGER CHECK (changed_files IS NULL OR changed_files >= 0),
      mergeable_state TEXT NOT NULL DEFAULT 'unknown' CHECK (mergeable_state IN
        ('clean', 'blocked', 'behind', 'dirty', 'unstable', 'has_hooks', 'draft', 'unknown')),
      approvals INTEGER NOT NULL DEFAULT 0 CHECK (approvals BETWEEN 0 AND 32767),
      changes_requested INTEGER NOT NULL DEFAULT 0 CHECK (changes_requested BETWEEN 0 AND 32767),
      pending_requests INTEGER NOT NULL DEFAULT 0 CHECK (pending_requests BETWEEN 0 AND 32767),
      reviewers_truncated INTEGER NOT NULL DEFAULT 0 CHECK (reviewers_truncated IN (0, 1)),
      checks_rollup TEXT NOT NULL DEFAULT 'pending' CHECK (checks_rollup IN ('none', 'passing', 'pending', 'failing', 'unknown')),
      checks_total INTEGER NOT NULL DEFAULT 0 CHECK (checks_total >= 0),
      checks_failing INTEGER NOT NULL DEFAULT 0 CHECK (checks_failing >= 0),
      checks_truncated INTEGER NOT NULL DEFAULT 0 CHECK (checks_truncated IN (0, 1)),
      checks_announced TEXT CHECK (checks_announced IN ('failing', 'passing')),
      -- Shortened source strings: a compact JSON array of these names only.
      truncated_fields TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(truncated_fields) AND json_type(truncated_fields) = 'array'
        AND replace(replace(replace(replace(truncated_fields, '"title"', ''), '"head_label"', ''), '"base_ref"', ''), '"check_name"', '')
          NOT GLOB '*[^],[]*'),
      family TEXT NOT NULL CHECK (json_valid(family) AND json_type(family) = 'object' AND length(CAST(family AS BLOB)) <= 32768),
      source_created_at TEXT NOT NULL,
      source_updated_at TEXT NOT NULL,
      merged_at TEXT,
      closed_at TEXT,
      UNIQUE (repository_id, node_id)
    ) STRICT`,
    `CREATE INDEX board_pr_sha ON board_pr (repository_id, head_sha)`,
    `CREATE INDEX board_pr_number ON board_pr (repository_id, number)`,
    `CREATE INDEX board_pr_binding ON board_pr (binding_id, id)`,
    `CREATE TABLE board_pr_link (
      issue_id TEXT NOT NULL REFERENCES board_issue (id) ON DELETE CASCADE,
      pr_id TEXT NOT NULL REFERENCES board_pr (id) ON DELETE CASCADE,
      closes INTEGER NOT NULL DEFAULT 0 CHECK (closes IN (0, 1)),
      mentions INTEGER NOT NULL DEFAULT 0 CHECK (mentions IN (0, 1)),
      CHECK (closes = 1 OR mentions = 1),
      PRIMARY KEY (issue_id, pr_id)
    ) STRICT`,
    `CREATE INDEX board_pr_link_pr ON board_pr_link (pr_id)`,
    `CREATE TABLE board_pr_reviewer (
      pr_id TEXT NOT NULL REFERENCES board_pr (id) ON DELETE CASCADE,
      reviewer_key TEXT NOT NULL CHECK (
        (reviewer_key GLOB 'user:[1-9]*' AND length(reviewer_key) <= 24 AND substr(reviewer_key, 6) NOT GLOB '*[^0-9]*')
        OR (reviewer_key GLOB 'team:?*' AND length(reviewer_key) <= 105 AND substr(reviewer_key, 6) NOT GLOB '*[^-A-Za-z0-9._]*')),
      login TEXT NOT NULL CHECK (length(login) BETWEEN 1 AND 100),
      state TEXT NOT NULL CHECK (state IN ('approved', 'changes_requested', 'dismissed', 'requested')),
      previous_state TEXT CHECK (previous_state IN ('approved', 'changes_requested', 'dismissed')),
      submitted_at TEXT,
      PRIMARY KEY (pr_id, reviewer_key)
    ) STRICT`,
    `CREATE TABLE board_pr_check (
      pr_id TEXT NOT NULL REFERENCES board_pr (id) ON DELETE CASCADE,
      check_key TEXT NOT NULL CHECK (length(check_key) <= 1031 AND (
        (check_key GLOB 'run:[1-9]*' AND length(check_key) <= 23 AND substr(check_key, 5) NOT GLOB '*[^0-9]*')
        OR check_key GLOB 'status:?*')),
      head_sha TEXT NOT NULL CHECK (length(head_sha) = 40 AND head_sha NOT GLOB '*[^0-9a-f]*'),
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
      app_slug TEXT CHECK (app_slug IS NULL OR length(app_slug) BETWEEN 1 AND 100),
      status TEXT NOT NULL CHECK (length(status) BETWEEN 1 AND 32),
      conclusion TEXT CHECK (conclusion IS NULL OR length(conclusion) BETWEEN 1 AND 32),
      details_url TEXT CHECK (details_url IS NULL OR (substr(details_url, 1, 8) = 'https://' AND length(details_url) <= 2048)),
      completed_at TEXT,
      PRIMARY KEY (pr_id, check_key)
    ) STRICT`,
    `CREATE TABLE board_pr_exclusion (
      repository_id INTEGER NOT NULL CHECK (repository_id > 0),
      node_id TEXT NOT NULL CHECK (length(node_id) BETWEEN 1 AND 100),
      created_by_user_id TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (repository_id, node_id)
    ) STRICT`,
    // P2b-7: a binding's links run visits its copies oldest-swept first.
    `CREATE INDEX board_github_issue_links_swept ON board_github_issue (binding_id, (links ->> 'sweptAt'), issue_id)`,
  ],
  // v9 (S1j-4, sections 6 and 15.7): a board-writing job's authoritative
  // checkpoint, written in the same transaction as the page it covers and
  // signed like the outbox, so a forged row cannot move a job.
  [
    `CREATE TABLE board_job_checkpoint (
      job_id TEXT PRIMARY KEY CHECK (length(job_id) BETWEEN 1 AND 64),
      generation INTEGER NOT NULL CHECK (generation >= 0),
      epoch INTEGER NOT NULL CHECK (epoch >= 0),
      cursor TEXT NOT NULL CHECK (json_valid(cursor) AND length(CAST(cursor AS BLOB)) <= 65536),
      finished INTEGER NOT NULL DEFAULT 0 CHECK (finished IN (0, 1)),
      signature TEXT NOT NULL CHECK (length(signature) = 64)
    ) STRICT`,
  ],
  // v10 (S1k-5a, section 15.7): a GitHub run's progress goes through the
  // outbox, so its counts and partial reasons reach the binding exactly once.
  // SQLite cannot change a CHECK in place: the table is rebuilt.
  [
    `CREATE TABLE board_outbox_next (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('audit', 'job', 'asset_write', 'asset_write_settle', 'asset_purge', 'asset_purge_pass', 'asset_purge_deleted',
        'binding_progress')),
      payload TEXT NOT NULL,
      signature TEXT NOT NULL CHECK (length(signature) = 64)
    ) STRICT`,
    `INSERT INTO board_outbox_next (sequence, event_id, kind, payload, signature) SELECT sequence, event_id, kind, payload, signature FROM board_outbox`,
    `DROP TABLE board_outbox`,
    `ALTER TABLE board_outbox_next RENAME TO board_outbox`,
  ],
  // PRLINK L3 (docs/design/board-github-pr-links.md): status follows a
  // linked pull request. A person's (or token's) last state change fences
  // older pull request events, and each link makes each move once.
  [
    `ALTER TABLE board_issue ADD COLUMN human_state_changed_at TEXT`,
    // Until now only people and tokens moved a board's own issues, so their
    // last state change is the fence; GitHub copies keep none.
    `UPDATE board_issue SET human_state_changed_at = state_changed_at
      WHERE NOT EXISTS (SELECT 1 FROM board_github_issue gi WHERE gi.issue_id = board_issue.id)`,
    `ALTER TABLE board_pr_link ADD COLUMN applied_move TEXT NOT NULL DEFAULT 'none'
      CHECK (applied_move IN ('none', 'in_progress', 'done'))`,
  ],
  // v12 (docs/design/board-github-imports-removed.md, PR 5a): GitHub imports
  // were removed. A copy the release job missed becomes a regular issue as
  // that job made it one: its last state change becomes its fence (copies
  // kept none), then its mapping row goes with its labels, assignees and
  // source comments; the issue and everything local to it stays. Pending
  // import progress has nowhere to go. Then the copy tables are dropped,
  // children first; their indexes go with them. The outbox keeps
  // `binding_progress` in its kind check (a rebuild isn't worth it): nothing
  // writes it any more.
  [
    `UPDATE board_issue SET human_state_changed_at = state_changed_at
      WHERE human_state_changed_at IS NULL AND EXISTS (SELECT 1 FROM board_github_issue gi WHERE gi.issue_id = board_issue.id)`,
    `DELETE FROM board_outbox WHERE kind = 'binding_progress'`,
    `DROP TABLE board_github_comment`,
    `DROP TABLE board_github_issue_assignee`,
    `DROP TABLE board_github_issue_label`,
    `DROP TABLE board_github_issue`,
    `DROP TABLE board_github_label`,
    `DROP TABLE board_github_milestone`,
    `DROP TABLE board_github_exclusion`,
  ],
  // v13 (docs/design/board-custom-states.md, PR 1): the board's states, each
  // in one of the five categories. Every file starts with one state per
  // category whose ID is the category code and whose name is the category's
  // label (BOARD_STATE_LABELS), so each issue's state_id is set from its state. `state` stays, holding
  // the category, and is always written with state_id. SQLite adds a NOT
  // NULL column only with a default, and rebuilding board_issue would
  // cascade through its child tables, so state_id is added nullable,
  // referencing its state (a state holding issues can't be deleted);
  // assertBoardInvariants refuses a write that leaves an issue without a
  // state, or in a state of another category. `layout_rev` guards layout
  // edits (PR 3).
  [
    `CREATE TABLE board_state (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('backlog', 'todo', 'in_progress', 'done', 'canceled')),
      position INTEGER NOT NULL
    ) STRICT`,
    `INSERT INTO board_state (id, name, category, position) VALUES
      ('backlog', 'Backlog', 'backlog', 0), ('todo', 'Todo', 'todo', 1), ('in_progress', 'In progress', 'in_progress', 2),
      ('done', 'Done', 'done', 3), ('canceled', 'Canceled', 'canceled', 4)`,
    `ALTER TABLE board_issue ADD COLUMN state_id TEXT REFERENCES board_state (id)`,
    `UPDATE board_issue SET state_id = state`,
    `CREATE INDEX board_issue_state ON board_issue (state_id)`,
    `INSERT INTO board_meta (key, value) VALUES ('layout_rev', '1')`,
  ],
  // v14. Only the source board owns the relation. Other files may be
  // restored independently, so neither display keys nor titles belong here.
  [
    `ALTER TABLE board_issue ADD COLUMN ticket_links_rev INTEGER NOT NULL DEFAULT 1 CHECK (ticket_links_rev > 0)`,
    `CREATE TABLE board_ticket_link (
      issue_id TEXT NOT NULL REFERENCES board_issue (id) ON DELETE CASCADE,
      database_id TEXT NOT NULL,
      ticket_id TEXT NOT NULL,
      PRIMARY KEY (issue_id, database_id, ticket_id)
    ) STRICT`,
    `CREATE INDEX board_ticket_target ON board_ticket_link (database_id, ticket_id, issue_id)`,
  ],
];

export const BOARD_SCHEMA_VERSION = MIGRATIONS.length;

/** The first version with board states (v13). */
const BOARD_STATES_VERSION = 13;

const SQLITE_HEADER = "SQLite format 3\0";

/** Opens a board database file with the hardening every open uses. */
export function openBoardDatabase(file: string, options: { readonly: boolean; create?: boolean }): Database {
  // safeIntegers: ranks and revisions are 64-bit, beyond a JS number's
  // exact range, so every integer is read as a bigint.
  const db = options.readonly
    ? new Database(file, { readonly: true, strict: true, safeIntegers: true })
    : new Database(file, { readwrite: true, create: options.create === true, strict: true, safeIntegers: true });
  db.run("PRAGMA trusted_schema = OFF");
  db.run("PRAGMA cell_size_check = ON");
  db.run("PRAGMA foreign_keys = ON");
  if (!options.readonly) {
    db.run("PRAGMA secure_delete = ON");
    db.run("PRAGMA journal_mode = DELETE");
  }
  return db;
}

/** Writes a new, empty board database at the current schema version. */
export function initializeBoardDatabase(db: Database, boardId: string, version = BOARD_SCHEMA_VERSION): void {
  db.run(`PRAGMA application_id = ${BOARD_APPLICATION_ID}`);
  db.transaction(() => {
    // `version`: tests create an older file to check its upgrade.
    migrate(db, 0, version);
    db.run("INSERT INTO board_meta (key, value) VALUES ('board_id', ?)", [boardId]);
  })();
}

/** Brings an older (verified) database up to the current schema, inside the
 *  caller's write snapshot. */
export function migrateBoardDatabase(db: Database): void {
  const version = userVersion(db);
  if (version < BOARD_SCHEMA_VERSION) db.transaction(() => migrate(db, version))();
}

function migrate(db: Database, from: number, to = BOARD_SCHEMA_VERSION): void {
  for (let version = from + 1; version <= to; version++) {
    for (const statement of MIGRATIONS[version - 1]) db.run(statement);
    db.run(`PRAGMA user_version = ${version}`);
  }
}

function userVersion(db: Database): number {
  return Number((db.query("PRAGMA user_version").get() as { user_version: number | bigint }).user_version);
}

/** SHA-256 over the schema objects (type, name, table, SQL), in a fixed order. */
export function schemaDigest(db: Database): string {
  const rows = db.query("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name").all() as Array<Record<string, unknown>>;
  return createHash("sha256").update(JSON.stringify(rows.map((r) => [r.type, r.name, r.tbl_name, r.sql ?? null]))).digest("hex");
}

const expectedDigests = new Map<number, string>();

/** The digest a database at `version` must have: built from the migrations. */
export function expectedSchemaDigest(version: number): string {
  let digest = expectedDigests.get(version);
  if (!digest) {
    const db = new Database(":memory:", { strict: true });
    try {
      for (let v = 1; v <= version; v++) for (const statement of MIGRATIONS[v - 1]) db.run(statement);
      digest = schemaDigest(db);
    } finally {
      db.close();
    }
    expectedDigests.set(version, digest);
  }
  return digest;
}

/** Invariants a committed board database keeps, checked once the whole
 *  write has run and before COMMIT, where Postgres would check a deferred
 *  constraint: issue ranks are unique per board (a rebalance may pass
 *  through a temporary duplicate mid-write). From v13, every issue is in a
 *  state of its own category (`state` and `state_id` are written together),
 *  and every category keeps at least one state. Throws to roll the write back. */
export function assertBoardInvariants(db: Database): void {
  const version = userVersion(db);
  if (version < 2) return;
  const duplicate = db.query("SELECT rank FROM board_issue GROUP BY rank HAVING count(*) > 1 LIMIT 1").get();
  if (duplicate) throw new Error("Duplicate issue rank");
  if (version < BOARD_STATES_VERSION) return;
  const stray = db.query(`SELECT 1 FROM board_issue i LEFT JOIN board_state s ON s.id = i.state_id
    WHERE s.id IS NULL OR s.category <> i.state LIMIT 1`).get();
  if (stray) throw new Error("Issue state out of step with its category");
  const categories = db.query("SELECT count(DISTINCT category) AS n FROM board_state").get() as { n: number | bigint };
  if (Number(categories.n) !== 5) throw new Error("A state category has no state");
}

export type BoardDatabaseCheck = { ok: true } | { ok: false; reason: string };

/** Checks a downloaded file before anything reads it. */
export function verifyBoardDatabase(file: string, boardId: string): BoardDatabaseCheck {
  const header = Buffer.alloc(16);
  const fd = openSync(file, "r");
  try {
    if (readSync(fd, header, 0, 16, 0) !== 16 || header.toString("latin1") !== SQLITE_HEADER) {
      return { ok: false, reason: "not a SQLite database" };
    }
  } finally {
    closeSync(fd);
  }
  let db: Database | undefined;
  try {
    db = openBoardDatabase(file, { readonly: true });
    const applicationId = Number((db.query("PRAGMA application_id").get() as { application_id: number | bigint }).application_id);
    if (applicationId !== BOARD_APPLICATION_ID) return { ok: false, reason: "not a board database" };
    const version = userVersion(db);
    if (!Number.isInteger(version) || version < 1 || version > BOARD_SCHEMA_VERSION) {
      return { ok: false, reason: `unsupported schema version ${version}` };
    }
    if (schemaDigest(db) !== expectedSchemaDigest(version)) return { ok: false, reason: "unexpected schema" };
    const check = db.query("PRAGMA quick_check").all() as Array<{ quick_check: string }>;
    if (check.length !== 1 || check[0].quick_check !== "ok") return { ok: false, reason: "integrity check failed" };
    const owner = db.query("SELECT value FROM board_meta WHERE key = 'board_id'").get() as { value: string } | null;
    if (owner?.value !== boardId) return { ok: false, reason: "belongs to another board" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    db?.close();
  }
}
