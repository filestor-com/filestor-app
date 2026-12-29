import { board } from "./board-schema";
import { group, root } from "./app-schema";
import { bigint, foreignKey, timestamp, pgTable, primaryKey, text, unique, uuid } from "drizzle-orm/pg-core";
import { organization } from "./auth-schema";

/** Migration 0089. A null database ID reserves the prefix against Boards
 *  even after the owning issue database has been deleted. */
export const issueDatabasePrefix = pgTable("issue_database_prefix", {
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  databaseId: text("database_id"),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.key] }),
  unique("issue_database_prefix_organization_id_database_id_key").on(table.organizationId, table.databaseId),
]);

export const issueDatabaseTombstone = pgTable("issue_database_tombstone", {
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  databaseId: text("database_id").notNull(),
}, (table) => [primaryKey({ columns: [table.organizationId, table.databaseId] })]);

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const issueDatabase = pgTable("issue_database", {
  organizationId: text("organization_id").notNull(),
  id: text("id").notNull(),
  rootId: text("root_id").notNull(),
  name: text("name").notNull(),
  readMode: text("read_mode", { enum: ["open", "restricted"] }).notNull().default("open"),
  settingsRev: bigint("settings_rev", { mode: "bigint" }).notNull().default(1n),
  archivedAt: ts("archived_at"),
  deletingAt: ts("deleting_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.id] }),
  foreignKey({ columns: [table.organizationId, table.id], foreignColumns: [issueDatabasePrefix.organizationId, issueDatabasePrefix.databaseId] }).onDelete("restrict"),
  foreignKey({ name: "issue_database_root_fkey", columns: [table.organizationId, table.rootId], foreignColumns: [root.organizationId, root.id] }).onDelete("restrict"),
]);

export const issueBoardPair = pgTable("issue_board_pair", {
  organizationId: text("organization_id").notNull(),
  databaseId: text("database_id").notNull(),
  boardId: text("board_id").notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.databaseId] }),
  unique().on(table.organizationId, table.boardId),
  foreignKey({ columns: [table.organizationId, table.databaseId], foreignColumns: [issueDatabase.organizationId, issueDatabase.id] }).onDelete("cascade"),
  foreignKey({ columns: [table.organizationId, table.boardId], foreignColumns: [board.organizationId, board.id] }).onDelete("cascade"),
]);

export const issueAuditDelivery = pgTable("issue_audit_delivery", {
  organizationId: text("organization_id").notNull(),
  databaseId: text("database_id").notNull(),
  eventId: uuid("event_id").notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.databaseId, table.eventId] }),
  foreignKey({ columns: [table.organizationId, table.databaseId], foreignColumns: [issueDatabase.organizationId, issueDatabase.id] }).onDelete("cascade"),
]);

/** Viewer grants only. Write authority comes from workspace membership. */
export const issueDatabaseGroupGrant = pgTable("issue_database_group_grant", {
  organizationId: text("organization_id").notNull(),
  databaseId: text("database_id").notNull(),
  groupId: text("group_id").notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.databaseId, table.groupId] }),
  foreignKey({ columns: [table.organizationId, table.databaseId], foreignColumns: [issueDatabase.organizationId, issueDatabase.id] }).onDelete("cascade"),
  foreignKey({ columns: [table.organizationId, table.groupId], foreignColumns: [group.organizationId, group.id] }).onDelete("cascade"),
]);
