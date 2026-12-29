// Board catalog tables (docs/design/board-m1-domain.md § Schema), created by
// drizzle/0060_board_native.sql. The migrations are the authority for checks
// and indexes; these definitions give repositories typed columns. A board's
// data lives in its file (docs/design/board-storage-sqlite-r2.md; the
// Postgres data tables were dropped in S1l-4b), and so do its states
// (docs/design/board-custom-states.md; 0087 dropped Postgres board_state).
import { sql } from "drizzle-orm";
import { bigint, foreignKey, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organization, member } from "./auth-schema";
import { group } from "./app-schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const board = pgTable("board", {
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  id: text("id").notNull(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  readMode: text("read_mode").notNull().default("open"),
  settingsRev: bigint("settings_rev", { mode: "bigint" }).notNull().default(sql`1`),
  archivedAt: ts("archived_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  // The root whose bucket holds the board's database (S1k; every board, S1l-4b).
  rootId: text("root_id").notNull(),
  /** Board deletion: set when deletion is requested; the delete job removes the row. */
  deletingAt: timestamp("deleting_at", { withTimezone: true }),
  // S1i-2: the last outbox sequence drained (a hint for tidying the file).
  outboxDrainedSeq: bigint("outbox_drained_seq", { mode: "bigint" }).notNull().default(sql`0`),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.id] }),
  unique("board_organization_id_key_key").on(table.organizationId, table.key),
]);

export const boardGroupGrant = pgTable("board_group_grant", {
  organizationId: text("organization_id").notNull(),
  boardId: text("board_id").notNull(),
  groupId: text("group_id").notNull(),
  permission: text("permission").notNull().default("viewer"),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.boardId, table.groupId] }),
  foreignKey({ columns: [table.organizationId, table.boardId], foreignColumns: [board.organizationId, board.id] }).onDelete("cascade"),
  foreignKey({ columns: [table.organizationId, table.groupId], foreignColumns: [group.organizationId, group.id] }).onDelete("cascade"),
]);

export const boardRequest = pgTable("board_request", {
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  actorMemberId: text("actor_member_id").notNull(),
  operation: text("operation").notNull(),
  requestKey: uuid("request_key").notNull(),
  inputHash: text("input_hash").notNull(),
  resultRef: jsonb("result_ref").notNull(),
  expiresAt: ts("expires_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.actorMemberId, table.operation, table.requestKey] }),
  foreignKey({ columns: [table.organizationId, table.actorMemberId], foreignColumns: [member.organizationId, member.id] }).onDelete("cascade"),
]);
