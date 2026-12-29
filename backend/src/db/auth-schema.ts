import { pgTable, text, timestamp, boolean, integer, index, uniqueIndex } from "drizzle-orm/pg-core";
import { encryptedText } from "./encrypted-column";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  role: text("role"),
  banned: boolean("banned"),
  banReason: text("ban_reason"),
  banExpires: timestamp("ban_expires", { withTimezone: true, mode: "date" }),
  username: text("username").unique(),
  displayUsername: text("display_username"),
  // Platform-level role separate from per-organization membership role.
  // "app_admin" = operator of the Filestor SaaS itself (can publish agent
  // releases, browse all orgs, etc.); "user" = everyone else.
  appRole: text("app_role").notNull().default("user"),
  // Set by Better Auth's twoFactor plugin once the user has verified a TOTP
  // enrollment. When true, sign-in returns `twoFactorRedirect: true` until
  // the user submits a valid TOTP code or backup code.
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  activeOrganizationId: text("active_organization_id"),
  impersonatedBy: text("impersonated_by"),
}, (table) => [
  // D/1's exact initial/final session owner binding; no credential copying.
  uniqueIndex("session_api_token_intent_binding_uniq").on(table.id, table.userId),
]);

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: encryptedText("access_token"),
  refreshToken: encryptedText("refresh_token"),
  idToken: encryptedText("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true, mode: "date" }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true, mode: "date" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
});

export const organization = pgTable("organization", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  metadata: text("metadata"),
  // Stripe billing. Populated when the org owner completes checkout; stays
  // NULL for free dev orgs and pre-Stripe accounts. Migration 0013 also
  // backs these with unique indexes so the webhook can lookup-by-id cheaply.
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  // Stripe's Subscription.status enum string. Kept as text rather than a
  // pg enum so a new Stripe-side status doesn't break webhook inserts.
  subscriptionStatus: text("subscription_status"),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true, mode: "date" }),
});

export const member = pgTable("member", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("member_user_id_idx").on(table.userId),
  index("member_organization_id_idx").on(table.organizationId),
  // Composite target for user_api_token's exact membership binding. The
  // existing primary key guarantees uniqueness; this adds no data rewrite.
  uniqueIndex("member_api_token_binding_uniq").on(table.id, table.userId, table.organizationId),
]);

// Backing table for the Better Auth twoFactor plugin. One row per enrolled
// user; stores the TOTP secret and the user's remaining backup codes. The
// `secret` and `backupCodes` columns are populated by the plugin itself —
// we never read them directly.
export const twoFactor = pgTable("two_factor", {
  id: text("id").primaryKey(),
  // Better Auth's twoFactor plugin writes these values directly through
  // the Drizzle adapter. encryptedText is a customType that wraps the
  // value with AES-256-GCM on insert and unwraps it on select, so the
  // plugin sees plaintext but the DB stores ciphertext (v1:iv:tag:ct
  // format from secret-crypto.ts). Legacy plaintext passes through
  // unchanged until the migration backfill catches up.
  secret: encryptedText("secret").notNull(),
  // Same v1:iv:tag:ct envelope, but applied by the plugin's
  // `storeBackupCodes` hook in auth.ts rather than by the column: the
  // plugin redeems codes with a compare-and-swap on this value, which an
  // encrypting column type (fresh IV per write) can never match.
  backupCodes: text("backup_codes").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  // Added by Better Auth's twoFactor plugin in 1.6 — the enable handler
  // writes `verified` on insert (`true` once a TOTP code is verified,
  // `false` for pending enrollments). Default `true` for legacy rows
  // matches the plugin's own schema.ts default.
  verified: boolean("verified").notNull().default(true),
  // Better Auth 1.6.22 tracks consecutive MFA failures across TOTP and
  // backup-code challenges. The counter and lock deadline must live on the
  // encrypted two-factor row so the adapter can increment/reset them
  // atomically without weakening the existing secret-at-rest handling.
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true, mode: "date" }),
}, (table) => [
  index("two_factor_user_id_idx").on(table.userId),
  // No index on `secret`: it is stored as AES-256-GCM ciphertext (fresh
  // random IV per write), so equality lookups can never hit an index, and
  // the plugin only ever looks up by user_id. A prior index on `secret` is
  // dropped in migration 0030.
]);

export const invitation = pgTable("invitation", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role"),
  status: text("status").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  inviterId: text("inviter_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});
