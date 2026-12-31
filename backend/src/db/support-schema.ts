import { sql } from "drizzle-orm";
import { boolean, check, customType, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import type { SupportCategory, SupportStatus } from "@filestor/shared/contracts";
import { user } from "./auth-schema";

const binary = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const supportTicket = pgTable("support_ticket", {
  number: integer("number").generatedAlwaysAsIdentity({ startWith: 1001 }).primaryKey(),
  ownerId: text("owner_id").references(() => user.id, { onDelete: "cascade" }),
  guestDigest: text("guest_digest"),
  name: text("name").notNull(),
  email: text("email").notNull(),
  category: text("category").$type<SupportCategory>().notNull(),
  subject: text("subject").notNull(),
  message: text("message").notNull(),
  status: text("status").$type<SupportStatus>().notNull().default("open"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index("support_owner").on(t.ownerId, t.updatedAt),
  index("support_status").on(t.status, t.updatedAt),
  check("support_identity", sql`(${t.ownerId} IS NULL) <> (${t.guestDigest} IS NULL)`),
]);

const ticket = () => integer("ticket").notNull().references(() => supportTicket.number, { onDelete: "cascade" });
export const supportReply = pgTable("support_reply", {
  id: text("id").primaryKey(),
  ticket: ticket(),
  staffAuthorId: text("staff_author_id").references(() => user.id, { onDelete: "set null" }),
  fromSupport: boolean("from_support").notNull(),
  message: text("message").notNull(),
  createdAt: createdAt(),
}, t => [index("support_thread").on(t.ticket), index("support_staff_author").on(t.staffAuthorId)]);

export const supportFile = pgTable("support_file", {
  id: text("id").primaryKey(),
  ticket: ticket(),
  replyId: text("reply_id").references(() => supportReply.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  size: integer("size").notNull(),
  data: binary("data").notNull(),
}, t => [index("support_files").on(t.ticket)]);
