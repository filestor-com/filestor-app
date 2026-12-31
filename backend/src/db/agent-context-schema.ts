import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { ContextType } from "@filestor/shared/contracts";
import { encryptedText } from "./encrypted-column";
import { root } from "./app-schema";
import { member, organization } from "./auth-schema";

export const agentContext = pgTable("agent_context", {
  id: uuid("id").primaryKey().defaultRandom(),
  memberId: text("member_id").notNull(),
  userId: text("user_id").notNull(),
  organizationId: text("organization_id").notNull(),
  type: text("type").$type<ContextType>().notNull(),
  priority: integer("priority").notNull(),
  instruction: text("instruction").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revision: uuid("revision").notNull().defaultRandom(),
}, table => [
  foreignKey({
    name: "agent_context_membership",
    columns: [table.memberId, table.userId, table.organizationId],
    foreignColumns: [member.id, member.userId, member.organizationId],
  }).onDelete("cascade"),
  index("agent_context_member_idx").on(table.memberId),
  check("agent_context_type", sql`${table.type} IN ('notes', 'files', 'issues', 'boards')`),
  check("agent_context_priority", sql`${table.priority} >= 1`),
  check("agent_context_instruction", sql`char_length(${table.instruction}) BETWEEN 1 AND 500`),
]);

export const contextStorage = pgTable("agent_context_storage", {
  organizationId: text("organization_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  rootId: text("root_id").notNull(),
  databaseId: uuid("database_id").notNull().defaultRandom(),
}, table => [
  foreignKey({
    name: "agent_context_root_fkey", columns: [table.organizationId, table.rootId],
    foreignColumns: [root.organizationId, root.id],
  }),
]);

export const contextRecord = pgTable("agent_context_record", {
  memberId: text("member_id").primaryKey(),
  userId: text("user_id").notNull(),
  organizationId: text("organization_id").notNull().references(() => contextStorage.organizationId, { onDelete: "cascade" }),
  recordId: uuid("record_id").notNull(),
  recordKey: encryptedText("record_key").notNull(),
}, table => [
  foreignKey({
    name: "agent_context_record_membership", columns: [table.memberId, table.userId, table.organizationId],
    foreignColumns: [member.id, member.userId, member.organizationId],
  }).onDelete("cascade"),
  index("agent_context_record_org_idx").on(table.organizationId),
]);

export const teamContext = pgTable("team_context", {
  organizationId: text("organization_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  rootId: text("root_id").notNull(),
  databaseId: uuid("database_id").notNull().defaultRandom(),
  mode: text("mode", { enum: ["optional", "required"] }).notNull().default("optional"),
  policyRevision: uuid("policy_revision").notNull().defaultRandom(),
  recordId: uuid("record_id"),
  recordKey: encryptedText("record_key"),
}, table => [
  foreignKey({
    name: "team_context_root_fkey", columns: [table.organizationId, table.rootId],
    foreignColumns: [root.organizationId, root.id],
  }),
  check("team_context_mode", sql`${table.mode} in ('optional', 'required')`),
  check("team_context_binding", sql`(${table.recordId} is null) = (${table.recordKey} is null)`),
]);
