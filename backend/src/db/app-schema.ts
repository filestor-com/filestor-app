import { bigint, boolean, check, date, foreignKey, jsonb, pgTable, text, timestamp, integer, index, primaryKey, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { invitation, member, organization, session, user } from "./auth-schema";
import { encryptedText } from "./encrypted-column";
import { API_TOKEN_PLATFORM_SCOPES, API_TOKEN_SCOPES, type ApiTokenScope } from "../services/api-token-ports";
import type { ApiTokenAttemptState, ApiTokenFirstFactor, ApiTokenIntentPurpose, ApiTokenIntentState } from "../services/api-token-intent-ports";
import {
  API_TOKEN_ACCOUNT_ACTION_OPERATIONS, API_TOKEN_ACTION_REQUEST_STATES, API_TOKEN_INVITATION_ACTION_OPERATIONS, API_TOKEN_ORGANIZATION_ACTION_OPERATIONS,
  API_TOKEN_PLATFORM_ACTION_OPERATIONS, API_TOKEN_WORKSPACE_ACTION_OPERATIONS,
  type ApiTokenActionOperation, type ApiTokenActionRequestState,
} from "../services/api-token-action-proof-ports";
import {
  ACCOUNT_MEMBERSHIP_AUDIT_ACTIONS, ACCOUNT_ORGANIZATION_AUDIT_ACTIONS, ACCOUNT_ORGANIZATION_DELETE_AUDIT_ACTIONS, ACCOUNT_SESSION_AUDIT_ACTIONS, ACTION_PROOF_AUDIT_ACTIONS, PUBLISHING_AUDIT_ACTIONS, PUBLISHING_DOMAIN_AUDIT_ACTIONS, PUBLISHING_IDENTITY_AUDIT_ACTIONS,
} from "../services/security-audit-ports";

/** D/2 authoritative state, separate from Better Auth's public user model.
 * Persisted zero initializes a user; absence is never interpreted as zero. */
export const apiTokenSecurityState = pgTable("api_token_security_state", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  epoch: bigint("epoch", { mode: "bigint" }).notNull().default(sql`0`),
}, (table) => [check("api_token_security_epoch_nonnegative", sql`${table.epoch} >= 0`)]);

/** K/1a `P`: the four platform scopes, as the CHECK literal (decisions 4, 16, 24). */
const PLATFORM_SCOPE_ARRAY = sql.raw(`ARRAY[${API_TOKEN_PLATFORM_SCOPES.map(scope => `'${scope}'`).join(", ")}]::text[]`);

/** D/1 persists correlations/state only. Empty on migration; never copied
 * from auth credentials, and no production authority/dispatch is wired. */
export const apiTokenMintIntent = pgTable("api_token_mint_intent", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  memberId: text("member_id").notNull(),
  initialSessionId: text("initial_session_id").notNull(),
  requestHash: text("request_hash").notNull(),
  correlationHash: text("correlation_hash").notNull(),
  // Mint selection; NULL exactly for J/4 `purpose = 'action'` rows (CHECKs below).
  name: text("name"),
  scopes: text("scopes").array().$type<ApiTokenScope[]>(),
  expiresAt: timestamp("token_expires_at", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  pendingExpiresAt: timestamp("pending_expires_at", { withTimezone: true, mode: "date" }).notNull(),
  state: text("state").$type<ApiTokenIntentState>().notNull(),
  version: integer("version").notNull(),
  // J/4: existing rows and every D/1 insert stay mint by default. An action
  // intent references its request one way, with NO deletion cascade from the
  // request side (ON DELETE NO ACTION, checked at statement end).
  purpose: text("purpose").$type<ApiTokenIntentPurpose>().notNull().default("mint"),
  actionRequestId: text("action_request_id"),
}, (table) => [
  foreignKey({ name: "api_token_intent_member_binding_fk", columns: [table.memberId, table.userId, table.organizationId],
    foreignColumns: [member.id, member.userId, member.organizationId] }).onDelete("cascade"),
  foreignKey({ name: "api_token_intent_session_binding_fk", columns: [table.initialSessionId, table.userId],
    foreignColumns: [session.id, session.userId] }).onDelete("cascade"),
  foreignKey({ name: "api_token_intent_action_request_fk", columns: [table.actionRequestId, table.userId, table.organizationId, table.memberId],
    foreignColumns: [apiTokenActionRequest.id, apiTokenActionRequest.userId, apiTokenActionRequest.organizationId, apiTokenActionRequest.memberId] }),
  unique("api_token_intent_binding_uniq").on(table.id, table.userId, table.initialSessionId),
  uniqueIndex("api_token_intent_active_session_uniq").on(table.initialSessionId).where(sql`${table.state} = 'active'`),
  uniqueIndex("api_token_intent_correlation_uniq").on(table.correlationHash),
  index("api_token_intent_member_idx").on(table.memberId),
  index("api_token_intent_expiry_idx").on(table.pendingExpiresAt),
  index("api_token_intent_action_request_idx").on(table.actionRequestId),
  check("api_token_intent_id_valid", sql`char_length(${table.id}) = 22 AND ${table.id} ~ '^[A-Za-z0-9_-]{21}[AQgw]$'`),
  check("api_token_intent_hashes_valid", sql`char_length(${table.requestHash}) = 64 AND char_length(${table.correlationHash}) = 64 AND ${table.requestHash} ~ '^[0-9a-f]{64}$' AND ${table.correlationHash} ~ '^[0-9a-f]{64}$'`),
  check("api_token_intent_state_valid", sql`${table.state} IN ('active','consumed','invalid','canceled','superseded','expired') AND ${table.version} >= 0`),
  // J/4 (A.1): purpose-aware replacements. Each mint branch keeps D/1's exact
  // rule and also requires the value to be present, because a CHECK on a NULL
  // operand would otherwise pass; action rows carry no mint selection.
  check("api_token_intent_name_valid", sql`(${table.purpose} = 'action' AND ${table.name} IS NULL) OR (${table.purpose} = 'mint' AND ${table.name} IS NOT NULL AND (char_length(${table.name}) BETWEEN 1 AND 80
    AND ${table.name} = btrim(${table.name}, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF')
    AND ${table.name} !~ U&'[\\0001-\\001F\\007F-\\009F]'))`),
  check("api_token_intent_scopes_valid", sql`(${table.purpose} = 'action' AND ${table.scopes} IS NULL) OR (${table.purpose} = 'mint' AND ${table.scopes} IS NOT NULL AND (public.user_api_token_scope_set_valid(${table.scopes})
    AND ${table.scopes} <@ ARRAY[${sql.raw(API_TOKEN_SCOPES.map(scope => `'${scope}'`).join(", "))}]::text[]))`),
  check("api_token_intent_times_valid", sql`isfinite(${table.createdAt}) AND isfinite(${table.pendingExpiresAt}) AND (
    (${table.purpose} = 'mint' AND ${table.expiresAt} IS NOT NULL AND isfinite(${table.expiresAt})
      AND ${table.pendingExpiresAt} = ${table.createdAt} + interval '10 minutes'
      AND ${table.expiresAt} - ${table.createdAt} BETWEEN interval '1 hour' AND interval '2160 hours')
    OR (${table.purpose} = 'action' AND ${table.expiresAt} IS NULL
      AND ${table.pendingExpiresAt} > ${table.createdAt} AND ${table.pendingExpiresAt} <= ${table.createdAt} + interval '10 minutes'))`),
  check("api_token_intent_purpose_valid", sql`(${table.purpose} = 'mint' AND ${table.actionRequestId} IS NULL)
    OR (${table.purpose} = 'action' AND ${table.actionRequestId} IS NOT NULL AND char_length(${table.actionRequestId}) = 22 AND ${table.actionRequestId} ~ '^[A-Za-z0-9_-]{21}[AQgw]$')`),
  // K/1a additive backstops (migration 0045): a selection carrying a platform
  // scope carries only platform scopes and at most 7 days of lifetime. Action
  // rows (NULL scopes) evaluate to NULL and pass.
  check("api_token_intent_platform_exclusive", sql`NOT (${table.scopes} && ${PLATFORM_SCOPE_ARRAY}) OR ${table.scopes} <@ ${PLATFORM_SCOPE_ARRAY}`),
  check("api_token_intent_platform_lifetime", sql`NOT (${table.scopes} && ${PLATFORM_SCOPE_ARRAY}) OR ${table.expiresAt} - ${table.createdAt} <= interval '168 hours'`),
]);

export const apiTokenMintAttempt = pgTable("api_token_mint_attempt", {
  id: text("id").primaryKey(),
  intentId: text("intent_id").notNull(),
  userId: text("user_id").notNull(),
  initialSessionId: text("initial_session_id").notNull(),
  state: text("state").$type<ApiTokenAttemptState>().notNull(),
  version: integer("version").notNull(),
  // Snapshot only: authoritative epoch storage/writer coverage belongs to D/2.
  securityEpoch: bigint("security_epoch", { mode: "bigint" }).notNull(),
  mfaRequired: boolean("mfa_required").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  pendingExpiresAt: timestamp("pending_expires_at", { withTimezone: true, mode: "date" }).notNull(),
  firstFactor: text("first_factor").$type<ApiTokenFirstFactor>().notNull(),
  invocationId: text("invocation_id").notNull(),
  firstFactorCompletedAt: timestamp("first_factor_completed_at", { withTimezone: true, mode: "date" }),
  challengeHash: text("challenge_hash"),
  challengeBoundAt: timestamp("challenge_bound_at", { withTimezone: true, mode: "date" }),
  challengeConsumedAt: timestamp("challenge_consumed_at", { withTimezone: true, mode: "date" }),
  finalSessionId: text("final_session_id"),
  authenticatedAt: timestamp("authenticated_at", { withTimezone: true, mode: "date" }),
  proofExpiresAt: timestamp("proof_expires_at", { withTimezone: true, mode: "date" }),
  finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
}, (table) => [
  foreignKey({ name: "api_token_attempt_intent_binding_fk", columns: [table.intentId, table.userId, table.initialSessionId],
    foreignColumns: [apiTokenMintIntent.id, apiTokenMintIntent.userId, apiTokenMintIntent.initialSessionId] }).onDelete("cascade"),
  foreignKey({ name: "api_token_attempt_final_session_fk", columns: [table.finalSessionId, table.userId],
    foreignColumns: [session.id, session.userId] }).onDelete("cascade"),
  uniqueIndex("api_token_attempt_active_session_uniq").on(table.initialSessionId)
    .where(sql`${table.state} IN ('pending','first_factor_complete','challenge_bound','verified')`),
  uniqueIndex("api_token_attempt_invocation_uniq").on(table.invocationId),
  uniqueIndex("api_token_attempt_challenge_uniq").on(table.challengeHash).where(sql`${table.challengeHash} IS NOT NULL`),
  uniqueIndex("api_token_attempt_final_session_uniq").on(table.finalSessionId).where(sql`${table.finalSessionId} IS NOT NULL`),
  index("api_token_attempt_intent_idx").on(table.intentId),
  check("api_token_attempt_id_valid", sql`char_length(${table.id}) = 22 AND ${table.id} ~ '^[A-Za-z0-9_-]{21}[AQgw]$'`),
  check("api_token_attempt_state_valid", sql`${table.state} IN ('pending','first_factor_complete','challenge_bound','verified','consumed','invalid','canceled','superseded','expired')
    AND ${table.version} >= 0 AND ${table.securityEpoch} >= 0`),
  check("api_token_attempt_pending_time_valid", sql`isfinite(${table.createdAt}) AND isfinite(${table.pendingExpiresAt})
    AND ${table.pendingExpiresAt} = ${table.createdAt} + interval '10 minutes'`),
  check("api_token_attempt_factor_valid", sql`${table.firstFactor} IN ('email','username','google')
    AND char_length(${table.invocationId}) = 22 AND ${table.invocationId} ~ '^[A-Za-z0-9_-]{21}[AQgw]$'
    AND (${table.firstFactorCompletedAt} IS NULL OR (isfinite(${table.firstFactorCompletedAt})
      AND ${table.firstFactorCompletedAt} >= ${table.createdAt} AND ${table.firstFactorCompletedAt} < ${table.pendingExpiresAt}))`),
  check("api_token_attempt_challenge_valid", sql`(${table.challengeHash} IS NULL AND ${table.challengeBoundAt} IS NULL AND ${table.challengeConsumedAt} IS NULL)
    OR (${table.mfaRequired} AND ${table.firstFactorCompletedAt} IS NOT NULL AND ${table.challengeHash} IS NOT NULL AND char_length(${table.challengeHash}) = 64 AND ${table.challengeHash} ~ '^[0-9a-f]{64}$'
      AND ${table.challengeBoundAt} IS NOT NULL AND isfinite(${table.challengeBoundAt}) AND ${table.challengeBoundAt} >= ${table.firstFactorCompletedAt}
      AND ${table.challengeBoundAt} < ${table.pendingExpiresAt} AND (${table.challengeConsumedAt} IS NULL OR (isfinite(${table.challengeConsumedAt})
        AND ${table.challengeConsumedAt} >= ${table.challengeBoundAt} AND ${table.challengeConsumedAt} < ${table.pendingExpiresAt})))`),
  check("api_token_attempt_verification_valid", sql`(${table.finalSessionId} IS NULL AND ${table.authenticatedAt} IS NULL AND ${table.proofExpiresAt} IS NULL AND ${table.challengeConsumedAt} IS NULL)
    OR (${table.finalSessionId} IS NOT NULL AND ${table.finalSessionId} <> ${table.initialSessionId} AND ${table.firstFactorCompletedAt} IS NOT NULL
      AND ${table.authenticatedAt} IS NOT NULL AND isfinite(${table.authenticatedAt}) AND ${table.authenticatedAt} >= ${table.firstFactorCompletedAt}
      AND ${table.authenticatedAt} < ${table.pendingExpiresAt} AND ${table.proofExpiresAt} IS NOT NULL AND isfinite(${table.proofExpiresAt})
      AND ${table.proofExpiresAt} = ${table.authenticatedAt} + interval '5 minutes'
      AND (NOT ${table.mfaRequired} OR (${table.challengeConsumedAt} IS NOT NULL AND ${table.challengeConsumedAt} <= ${table.authenticatedAt})))`),
  check("api_token_attempt_state_fields_valid", sql`(${table.state} <> 'pending' OR ${table.firstFactorCompletedAt} IS NULL)
    AND (${table.state} NOT IN ('first_factor_complete','challenge_bound','verified','consumed') OR ${table.firstFactorCompletedAt} IS NOT NULL)
    AND (${table.state} <> 'first_factor_complete' OR ${table.challengeBoundAt} IS NULL)
    AND (${table.state} <> 'challenge_bound' OR ${table.challengeBoundAt} IS NOT NULL)
    AND (${table.state} NOT IN ('pending','first_factor_complete','challenge_bound') OR ${table.authenticatedAt} IS NULL)
    AND (${table.state} NOT IN ('verified','consumed') OR ${table.authenticatedAt} IS NOT NULL)
    AND ((${table.state} IN ('pending','first_factor_complete','challenge_bound','verified') AND ${table.finishedAt} IS NULL)
      OR (${table.state} IN ('consumed','invalid','canceled','superseded','expired') AND ${table.finishedAt} IS NOT NULL
        AND isfinite(${table.finishedAt}) AND ${table.finishedAt} >= greatest(${table.createdAt}, ${table.firstFactorCompletedAt},
          ${table.challengeBoundAt}, ${table.challengeConsumedAt}, ${table.authenticatedAt})))`),
]);

/** Hash-only PAT storage. This is an app table, never a Better Auth session.
 *  B/1 creates it empty; no issuance or authentication code is wired yet. */
export const userApiToken = pgTable("user_api_token", {
  // The public lookup identifier is the primary key; there is no second ID
  // and no plaintext, encrypted-token, secret suffix or recovery column.
  id: text("id").primaryKey(),
  secretHash: text("secret_hash").notNull(),
  formatVersion: integer("format_version").notNull(),
  name: text("name").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  organizationId: text("organization_id").notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  memberId: text("member_id").notNull(),
  scopes: text("scopes").array().$type<ApiTokenScope[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
  revokedByUserId: text("revoked_by_user_id")
    .references(() => user.id, { onDelete: "set null" }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "date" }),
}, (table) => [
  foreignKey({
    name: "user_api_token_member_binding_fk",
    columns: [table.memberId, table.userId, table.organizationId],
    foreignColumns: [member.id, member.userId, member.organizationId],
  }).onDelete("cascade"),
  index("user_api_token_management_idx")
    .on(table.userId, table.organizationId, table.createdAt, table.id),
  // FK checks/cascades and serialized active-token accounting use member_id.
  index("user_api_token_member_idx").on(table.memberId),
  check("user_api_token_id_canonical", sql`char_length(${table.id}) = 22 AND ${table.id} ~ '^[A-Za-z0-9_-]{21}[AQgw]$'`),
  check("user_api_token_hash_sha256", sql`char_length(${table.secretHash}) = 64 AND ${table.secretHash} ~ '^[0-9a-f]{64}$'`),
  check("user_api_token_format_v1", sql`${table.formatVersion} = 1`),
  check("user_api_token_name_valid", sql`char_length(${table.name}) BETWEEN 1 AND 80
    AND ${table.name} = btrim(${table.name}, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF')
    AND ${table.name} !~ U&'[\\0001-\\001F\\007F-\\009F]'`),
  check("user_api_token_scopes_valid", sql`public.user_api_token_scope_set_valid(${table.scopes})
    AND ${table.scopes} <@ ARRAY[${sql.raw(API_TOKEN_SCOPES.map((scope) => `'${scope}'`).join(", "))}]::text[]`),
  check("user_api_token_lifetime_valid", sql`isfinite(${table.createdAt}) AND isfinite(${table.expiresAt})
    AND ${table.expiresAt} - ${table.createdAt} BETWEEN interval '1 hour' AND interval '2160 hours'`),
  check("user_api_token_revocation_valid", sql`(${table.revokedAt} IS NULL AND ${table.revokedByUserId} IS NULL)
    OR (${table.revokedAt} IS NOT NULL AND isfinite(${table.revokedAt}) AND ${table.revokedAt} >= ${table.createdAt})`),
  check("user_api_token_last_used_valid", sql`${table.lastUsedAt} IS NULL
    OR (isfinite(${table.lastUsedAt}) AND ${table.lastUsedAt} >= ${table.createdAt})`),
  // J/4 composite candidate key: an action request names a token of exactly
  // this user, workspace and issuing membership (A.5).
  unique("user_api_token_action_binding_uniq").on(table.id, table.userId, table.organizationId, table.memberId),
  // K/1a additive backstops (migration 0045), on revoked rows too.
  check("user_api_token_platform_exclusive", sql`NOT (${table.scopes} && ${PLATFORM_SCOPE_ARRAY}) OR ${table.scopes} <@ ${PLATFORM_SCOPE_ARRAY}`),
  check("user_api_token_platform_lifetime", sql`NOT (${table.scopes} && ${PLATFORM_SCOPE_ARRAY}) OR ${table.expiresAt} - ${table.createdAt} <= interval '168 hours'`),
]);

const operationRows = (operations: Readonly<Record<string, { readonly identity: string; readonly impact: boolean }>>) =>
  sql.raw(Object.entries(operations).map(([operation, value]) => `('${operation}', '${value.identity}', ${value.impact})`).join(", "));
/** The 0041 list, from the unchanged workspace table (byte-identical). */
const ACTION_OPERATION_ROWS = operationRows(API_TOKEN_WORKSPACE_ACTION_OPERATIONS);
/** J/4.6 (migration 0044): the appended account-scope branch. */
const ACCOUNT_ACTION_OPERATION_ROWS = operationRows(API_TOKEN_ACCOUNT_ACTION_OPERATIONS);
/** K/1b (migration 0047): the appended platform branch. */
const PLATFORM_ACTION_OPERATION_ROWS = operationRows(API_TOKEN_PLATFORM_ACTION_OPERATIONS);
/** F/2b (migration 0051): the appended bound-organization branch. */
const ORGANIZATION_ACTION_OPERATION_ROWS = operationRows(API_TOKEN_ORGANIZATION_ACTION_OPERATIONS);
/** G/1 (migration 0054): the appended invitation branch. */
const INVITATION_ACTION_OPERATION_ROWS = operationRows(API_TOKEN_INVITATION_ACTION_OPERATIONS);

/** J/4 action-bound fresh-proof requests (§4.8). Keyed digest, optional keyed
 *  impact fingerprint and a closed, secret-free canonical-JSON display only:
 *  no raw body, secret value, cookie, correlation, factor or PAT. No column or
 *  FK references `session`, an intent or an attempt; intents reference this
 *  table one way. Token, membership, user and organization deletion cascade
 *  here through the composite token and member keys. J/4.1 wires no route. */
export const apiTokenActionRequest = pgTable("api_token_action_request", {
  id: text("id").primaryKey(),
  tokenId: text("token_id").notNull(),
  userId: text("user_id").notNull(),
  organizationId: text("organization_id").notNull(),
  memberId: text("member_id").notNull(),
  operationId: text("operation_id").$type<ApiTokenActionOperation>().notNull(),
  routeIdentity: text("route_identity").notNull(),
  actionDigest: text("action_digest").notNull(),
  impactFingerprint: text("impact_fingerprint"),
  display: text("display").notNull(),
  state: text("state").$type<ApiTokenActionRequestState>().notNull(),
  version: integer("version").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  admissionExpiresAt: timestamp("admission_expires_at", { withTimezone: true, mode: "date" }).notNull(),
  hardExpiresAt: timestamp("hard_expires_at", { withTimezone: true, mode: "date" }).notNull(),
  approvingAt: timestamp("approving_at", { withTimezone: true, mode: "date" }),
  approvedAt: timestamp("approved_at", { withTimezone: true, mode: "date" }),
  // The approving attempt's admission-time D/2 snapshot, never a default.
  securityEpoch: bigint("security_epoch", { mode: "bigint" }),
  proofExpiresAt: timestamp("proof_expires_at", { withTimezone: true, mode: "date" }),
  redeemedAt: timestamp("redeemed_at", { withTimezone: true, mode: "date" }),
  finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
}, (table) => [
  foreignKey({ name: "api_token_action_request_token_fk", columns: [table.tokenId, table.userId, table.organizationId, table.memberId],
    foreignColumns: [userApiToken.id, userApiToken.userId, userApiToken.organizationId, userApiToken.memberId] }).onDelete("cascade"),
  foreignKey({ name: "api_token_action_request_member_fk", columns: [table.memberId, table.userId, table.organizationId],
    foreignColumns: [member.id, member.userId, member.organizationId] }).onDelete("cascade"),
  unique("api_token_action_request_binding_uniq").on(table.id, table.userId, table.organizationId, table.memberId),
  uniqueIndex("api_token_action_request_open_uniq").on(table.tokenId, table.actionDigest)
    .where(sql`${table.state} IN ('pending','approving','approved')`),
  index("api_token_action_request_user_state_idx").on(table.userId, table.state, table.createdAt),
  index("api_token_action_request_token_idx").on(table.tokenId),
  index("api_token_action_request_member_idx").on(table.memberId),
  index("api_token_action_request_expiry_idx").on(table.hardExpiresAt),
  check("api_token_action_request_ids_valid", sql`char_length(${table.id}) = 22 AND ${table.id} ~ '^[A-Za-z0-9_-]{21}[AQgw]$'
    AND char_length(${table.tokenId}) = 22 AND ${table.tokenId} ~ '^[A-Za-z0-9_-]{21}[AQgw]$'`),
  check("api_token_action_request_digest_valid", sql`char_length(${table.actionDigest}) = 64 AND ${table.actionDigest} ~ '^[0-9a-f]{64}$'
    AND (${table.impactFingerprint} IS NULL OR (char_length(${table.impactFingerprint}) = 64 AND ${table.impactFingerprint} ~ '^[0-9a-f]{64}$'))`),
  // J/4.6 (migration 0044): the 0041 expression byte-identical, then one
  // appended account-scope branch (decision 33).
  check("api_token_action_request_operation_valid", sql`(${table.operationId}, ${table.routeIdentity}, ${table.impactFingerprint} IS NOT NULL) IN (${ACTION_OPERATION_ROWS})`
    .append(sql` OR ((${table.operationId}, ${table.routeIdentity}, ${table.impactFingerprint} IS NOT NULL) IN (${ACCOUNT_ACTION_OPERATION_ROWS}))`)
    // K/1b (migration 0047): the 0044 expression byte-identical, then one
    // appended platform branch (K/1 decision 18).
    .append(sql` OR ((${table.operationId}, ${table.routeIdentity}, ${table.impactFingerprint} IS NOT NULL) IN (${PLATFORM_ACTION_OPERATION_ROWS}))`)
    // F/2b (migration 0051): the 0047 expression byte-identical, then one
    // appended bound-organization branch.
    .append(sql` OR ((${table.operationId}, ${table.routeIdentity}, ${table.impactFingerprint} IS NOT NULL) IN (${ORGANIZATION_ACTION_OPERATION_ROWS}))`)
    // G/1 (migration 0054): the 0051 expression byte-identical (J/2's 0052
    // did not change it), then one appended invitation branch.
    .append(sql` OR ((${table.operationId}, ${table.routeIdentity}, ${table.impactFingerprint} IS NOT NULL) IN (${INVITATION_ACTION_OPERATION_ROWS}))`)),
  check("api_token_action_request_display_valid", sql`octet_length(${table.display}) BETWEEN 2 AND 2048 AND jsonb_typeof(${table.display}::jsonb) = 'object'`),
  check("api_token_action_request_state_valid", sql`${table.state} IN (${sql.raw(API_TOKEN_ACTION_REQUEST_STATES.map(state => `'${state}'`).join(","))})
    AND ${table.version} >= 0 AND (${table.securityEpoch} IS NULL OR ${table.securityEpoch} >= 0)`),
  check("api_token_action_request_times_valid", sql`isfinite(${table.createdAt})
    AND ${table.admissionExpiresAt} = ${table.createdAt} + interval '10 minutes'
    AND ${table.hardExpiresAt} = ${table.createdAt} + interval '25 minutes'`),
  check("api_token_action_request_approval_valid", sql`(${table.approvingAt} IS NULL OR (isfinite(${table.approvingAt})
      AND ${table.approvingAt} >= ${table.createdAt} AND ${table.approvingAt} < ${table.admissionExpiresAt}))
    AND ((${table.approvedAt} IS NULL AND ${table.securityEpoch} IS NULL AND ${table.proofExpiresAt} IS NULL)
      OR (${table.approvingAt} IS NOT NULL AND ${table.approvedAt} IS NOT NULL AND ${table.securityEpoch} IS NOT NULL AND ${table.proofExpiresAt} IS NOT NULL
        AND isfinite(${table.approvedAt}) AND ${table.approvedAt} >= ${table.approvingAt} AND ${table.approvedAt} < ${table.hardExpiresAt}
        AND isfinite(${table.proofExpiresAt}) AND ${table.proofExpiresAt} > ${table.approvedAt} AND ${table.proofExpiresAt} <= ${table.hardExpiresAt}))
    AND (${table.redeemedAt} IS NULL OR (${table.approvedAt} IS NOT NULL AND isfinite(${table.redeemedAt})
      AND ${table.redeemedAt} >= ${table.approvedAt} AND ${table.redeemedAt} < ${table.proofExpiresAt}))`),
  check("api_token_action_request_state_fields_valid", sql`(${table.state} <> 'pending' OR (${table.approvingAt} IS NULL AND ${table.approvedAt} IS NULL))
    AND (${table.state} <> 'approving' OR (${table.approvingAt} IS NOT NULL AND ${table.approvedAt} IS NULL))
    AND (${table.state} NOT IN ('approved','redeemed') OR ${table.approvedAt} IS NOT NULL)
    AND ((${table.state} = 'redeemed') = (${table.redeemedAt} IS NOT NULL))
    AND ((${table.state} IN ('pending','approving','approved') AND ${table.finishedAt} IS NULL)
      OR (${table.state} IN ('redeemed','denied','canceled','expired','invalid') AND ${table.finishedAt} IS NOT NULL AND isfinite(${table.finishedAt})
        AND ${table.finishedAt} >= greatest(${table.createdAt}, ${table.approvingAt}, ${table.approvedAt}, ${table.redeemedAt})))`),
]);

export const root = pgTable("root", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id),
  name: text("name").notNull(),
  // "r2" | "s3" | "agent". The default-of-"local" was dropped in migration
  // 0015 when local-disk storage was retired in favor of the agent.
  provider: text("provider").notNull(),
  path: text("path").notNull(),
  r2Bucket: text("r2_bucket"),
  r2Endpoint: text("r2_endpoint"),
  r2AccessKeyId: text("r2_access_key_id"),
  // Envelope-encrypted via encryptedText customType — see encrypted-column.ts.
  // Plaintext in/out of Drizzle; ciphertext on disk.
  r2SecretAccessKey: encryptedText("r2_secret_access_key"),
  r2Prefix: text("r2_prefix"),
  // Used by provider="s3" (AWS S3). R2 ignores region.
  s3Region: text("s3_region"),
  // Used by provider="agent". agentRootPath is the absolute path on the agent's host.
  agentId: text("agent_id"),
  agentRootPath: text("agent_root_path"),
  // Read access policy. "open" = org-wide reads (legacy behavior, what
  // every root had before migration 0017). "restricted" = ACL-gated:
  // viewers only see paths their group_acl grants cover. Editors/admins/
  // owners read everything (their role grants files:write).
  // Default 'open' keeps existing orgs unchanged at migration time.
  readMode: text("read_mode").notNull().default("open"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("root_organization_id_idx").on(table.organizationId),
]);

export const agent = pgTable("agent", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id),
  name: text("name").notNull(),
  // Hashed enrollment token used exactly once during enroll(). Cleared on success.
  enrollSecretHash: text("enroll_secret_hash"),
  // Hashed long-lived secret presented on every WS connection after enrollment.
  agentSecretHash: text("agent_secret_hash"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
  currentVersion: text("current_version"),
  currentOs: text("current_os"),
  currentArch: text("current_arch"),
  // The agent's own update policy as it last reported it in its hello
  // (SEC-18b). Display only: the agent owns both values and the server
  // never sends or enforces them. Null until the first hello.
  reportedUpdateChannel: text("reported_update_channel"),
  reportedAutoUpdate: boolean("reported_auto_update"),
  lastUpdateCheckAt: timestamp("last_update_check_at", { withTimezone: true, mode: "date" }),
  lastUpdateAppliedAt: timestamp("last_update_applied_at", { withTimezone: true, mode: "date" }),
  // Cloudflare Tunnel hostname (e.g., `agent-1.example.com`) routing to the
  // agent's local HTTP server. When set, `/api/files/content` issues a 302
  // here instead of proxying file bytes through the backend.
  tunnelHostname: text("tunnel_hostname"),
  // Signing key shared with the agent's HTTP server (paired with
  // `tunnelHostname`). The backend HMAC-signs download URLs; the agent
  // verifies with the same key. Wrapped in the encryptedText customType
  // so the key lives at rest as AES-256-GCM ciphertext.
  tunnelKey: encryptedText("tunnel_key"),
}, (table) => [
  index("agent_organization_id_idx").on(table.organizationId),
]);

// Groups: a per-org collection of users that ACLs can be attached to.
// A user can belong to multiple groups; org-role permissions are unaffected
// (groups only scope viewer reads). See group_acl below.
export const group = pgTable("group", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("group_organization_id_idx").on(table.organizationId),
]);

export const groupMember = pgTable("group_member", {
  groupId: text("group_id")
    .notNull()
    .references(() => group.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.groupId, table.userId] }),
  index("group_member_user_idx").on(table.userId),
]);

// Per-folder READ grant a group gives its members on a `restricted` root.
// Grants are read-scope only — they never grant writes (org role decides
// those) — so `permission` is always "viewer" (migration 0034 converted
// older editor/admin rows and added a CHECK). `path` is the folder inside
// the root the grant applies to — empty string = whole root.
export const groupAcl = pgTable("group_acl", {
  groupId: text("group_id")
    .notNull()
    .references(() => group.id, { onDelete: "cascade" }),
  rootId: text("root_id")
    .notNull()
    .references(() => root.id, { onDelete: "cascade" }),
  // "" = whole root. Otherwise a forward-slash-delimited path RELATIVE to
  // the root, normalized to no leading/trailing slash and no `..` segments.
  path: text("path").notNull().default(""),
  permission: text("permission").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.groupId, table.rootId, table.path] }),
  index("group_acl_root_idx").on(table.rootId),
]);

/** Pending users — in flight through the signup wizard. Promoted to the real
 *  `user` table via Better Auth at step 3. The duplicate check at step 1
 *  intentionally does NOT consult this table; an unfinished wizard never
 *  blocks a future retry.
 *
 *  `sendCount` + `windowStartedAt`: per-destination email send budget
 *  (migration 0023). Caps verification-email sends per address per
 *  rolling window — closes the inbox-bombing vector flagged by the
 *  security audit (finding 2.1). */
export const pendingUser = pgTable("pending_user", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  sendCount: integer("send_count").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true, mode: "date" }),
}, (table) => [
  index("pending_user_expires_at_idx").on(table.expiresAt),
]);

/** Daily counter of signup-intent rows created. One row per UTC day;
 *  the service increments via INSERT ... ON CONFLICT to atomically check
 *  the daily quota. Closes the unbounded victim-email Stripe-customer
 *  pollution vector (audit finding 2.5). */
export const signupIntentDailyCount = pgTable("signup_intent_daily_count", {
  // Postgres `date` column, surfaced to TS as a YYYY-MM-DD string. The
  // service computes the bucket key as `new Date().toISOString().slice(0,10)`
  // which is exactly the postgres `date` text format, so the conflict
  // matcher (ON CONFLICT (day)) works without a cast on either side.
  // The migration SQL (`0023_signup_abuse_caps.sql:25`) declares
  // `"day" date PRIMARY KEY` — keeping the Drizzle schema in sync
  // closes the drift the PR #63 review flagged.
  day: date("day", { mode: "string" }).primaryKey(),
  count: integer("count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("signup_intent_daily_count_day_idx").on(table.day),
]);

/** Email-verification codes issued during the signup wizard. Codes hash-stored
 *  so a DB leak doesn't expose live codes. */
export const signupVerification = pgTable("signup_verification", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }),
}, (table) => [
  index("signup_verification_email_idx").on(table.email),
  index("signup_verification_expires_at_idx").on(table.expiresAt),
]);

/** Opaque one-time tokens minted after a code is verified. Consumed (deleted)
 *  by the signup gate when /api/auth/sign-up/email is called with the matching
 *  header. Hashed at rest. */
export const signupToken = pgTable("signup_token", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("signup_token_token_hash_idx").on(table.tokenHash),
  index("signup_token_expires_at_idx").on(table.expiresAt),
]);

/** Payment-first signup state. This is the only local account-adjacent state
 *  created before Stripe confirms payment; Better Auth users/sessions are
 *  minted only after a paid Checkout Session is completed. */
export const signupIntent = pgTable("signup_intent", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  provider: text("provider").notNull(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  googleSub: text("google_sub"),
  image: text("image"),
  /** Scrypt hash from Better Auth's `hashPassword`. Stored at intent
   *  creation time so cleartext never lands in the DB even for 24h.
   *  Drained into account.password at completion-time via direct write
   *  (signUpEmail can't accept a pre-hashed password). */
  passwordHash: text("password_hash"),
  plan: text("plan"),
  status: text("status").notNull().default("pending"),
  stripeCheckoutSessionId: text("stripe_checkout_session_id").unique(),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  accountCreatedUserId: text("account_created_user_id"),
  accountCreatedOrganizationId: text("account_created_organization_id"),
  /** One-shot claim: set (NULL → timestamp, never reset) in the same
   *  transaction as the single session cookie this completion capability
   *  may mint (docs/design/security-signup-completion-single-session.md). */
  sessionIssuedAt: timestamp("session_issued_at", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("signup_intent_token_hash_idx").on(table.tokenHash),
  index("signup_intent_email_idx").on(table.email),
  index("signup_intent_google_sub_idx").on(table.googleSub),
  index("signup_intent_checkout_session_idx").on(table.stripeCheckoutSessionId),
  index("signup_intent_expires_at_idx").on(table.expiresAt),
]);

/** Idempotency log for Stripe webhook events. The handler atomically claims
 *  an event id as `processing` before doing side effects, acknowledges only
 *  `processed` duplicates, and returns a retryable response for a live claim.
 *  Failed claims are deleted and stale claims can be reclaimed. */
export const stripeWebhookEvent = pgTable("stripe_webhook_event", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  status: text("status").notNull().default("processed"),
  processedAt: timestamp("processed_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("stripe_webhook_event_processed_at_idx").on(table.processedAt),
]);

/** MED-489 (docs/design/workspace-deletion-billing-evidence.md §3): the
 *  immutable history of every billing association an organization ever had.
 *  Rows are appended by migration 0053's organization-row capture trigger
 *  and by `recordSubscriptionObservation`; triggers refuse UPDATE, DELETE
 *  and TRUNCATE. No foreign key: the history outlives a deletion, and a
 *  deletion never locks or cascades into it. The CHECKs, unique key, index
 *  and triggers live in migration 0053. */
export const organizationBillingAssociation = pgTable("organization_billing_association", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  organizationId: text("organization_id").notNull(),
  kind: text("kind").$type<"customer" | "subscription">().notNull(),
  providerId: text("provider_id").notNull(),
  customerId: text("customer_id"),
  status: text("status"),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true, mode: "date" }),
  writer: text("writer").notNull(),
  via: text("via").$type<"row" | "observation" | "snapshot" | "handoff" | "provision">().notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/** Registered before provider checkout creation; resolved only by known outcomes. */
export const organizationBillingHandoff = pgTable("organization_billing_handoff", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  customerId: text("customer_id").notNull(),
  checkoutSessionId: text("checkout_session_id").unique(),
  subscriptionId: text("subscription_id"),
  state: text("state").$type<"pending" | "open" | "failed" | "expired" | "completed">().notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, table => [index("organization_billing_handoff_org_idx").on(table.organizationId)]);

/** Full-text search index, BM25-ranked via the pg_textsearch extension.
 *  One row per indexed file across all orgs; org isolation enforced via
 *  the `WHERE organization_id = $1` pre-filter on every read. Indexed
 *  expression on the BM25 column duplicates `file_name` to weight names
 *  higher than body content (matches the prior FTS5 setweight('A') for
 *  filename / 'B' for content). See migration 0016. */
export const searchIndex = pgTable("search_index", {
  organizationId: text("organization_id").notNull(),
  rootId: text("root_id")
    .notNull()
    .references(() => root.id, { onDelete: "cascade" }),
  filePath: text("file_path").notNull(),
  fileName: text("file_name").notNull(),
  content: text("content"),
  size: bigint("size", { mode: "number" }),
  modifiedAt: timestamp("modified_at", { withTimezone: true, mode: "date" }),
  mimeType: text("mime_type"),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.rootId, table.filePath] }),
  index("search_index_org_idx").on(table.organizationId),
  // Used by the ACL-filtered search path: `WHERE organization_id = $1
  // AND (root_id IN (open_roots...) OR (root_id = $r AND file_path LIKE
  // prefix...))`. Pre-filtering by (org, root) lets Postgres bitmap-AND
  // with the BM25 scan cheaply when a viewer has grants on a subset of
  // a restricted root's tree.
  index("search_index_org_root_idx").on(table.organizationId, table.rootId),
]);

/** Per-root indexing status (file count, last-indexed timestamp, an
 *  in-flight flag flipped while a full re-index is running). Drives the
 *  /api/search/status endpoint. */
export const searchIndexMeta = pgTable("search_index_meta", {
  organizationId: text("organization_id").notNull(),
  rootId: text("root_id")
    .notNull()
    .references(() => root.id, { onDelete: "cascade" }),
  lastIndexedAt: timestamp("last_indexed_at", { withTimezone: true, mode: "date" }),
  fileCount: integer("file_count").notNull().default(0),
  indexing: boolean("indexing").notNull().default(false),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.rootId] }),
]);

/** Append-only audit trail of mutations + auth events.
 *
 *  Owner/admin of an org can read their own org's events. App admins
 *  (`user.app_role = "app_admin"`) can configure retention via
 *  `app_settings`. Pruner runs on insert with low-probability sampling
 *  (~1%) so we don't need a separate cron. See `audit.service.ts`.
 *
 *  `actor_user_id` is nullable for system-initiated events (e.g. a
 *  Stripe webhook firing a billing.cancel without a human in the loop).
 *  `actor_role` is the org-role at the time of the event — cached so
 *  later role changes don't rewrite history.
 *
 *  `metadata` carries action-specific payload as JSON: e.g. for
 *  `member.role_change`, `{ from: "viewer", to: "editor" }`; for
 *  `file.move`, `{ sourcePath, targetDir }`. Keep payload small —
 *  this table grows linearly with activity. */
export const auditLog = pgTable("audit_log", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  actorUserId: text("actor_user_id"),
  actorRole: text("actor_role"),
  action: text("action").notNull(),
  targetType: text("target_type"),
  targetId: text("target_id"),
  metadata: jsonb("metadata"),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("audit_log_org_created_idx").on(table.organizationId, table.createdAt.desc()),
  index("audit_log_org_actor_idx").on(table.organizationId, table.actorUserId),
  index("audit_log_org_action_idx").on(table.organizationId, table.action),
  index("audit_log_created_at_idx").on(table.createdAt),
]);

const ACTION_PROOF_ACTION_LIST = ACTION_PROOF_AUDIT_ACTIONS.map(action => `'${action}'`).join(", ");
const PUBLISHING_ACTION_LIST = PUBLISHING_AUDIT_ACTIONS.map(action => `'${action}'`).join(", ");
const PUBLISHING_DOMAIN_ACTION_LIST = PUBLISHING_DOMAIN_AUDIT_ACTIONS.map(action => `'${action}'`).join(", ");
const ACCOUNT_ORGANIZATION_ACTION_LIST = ACCOUNT_ORGANIZATION_AUDIT_ACTIONS.map(action => `'${action}'`).join(", ");
const ACCOUNT_MEMBERSHIP_ACTION_LIST = ACCOUNT_MEMBERSHIP_AUDIT_ACTIONS.map(action => `'${action}'`).join(", ");
const ACCOUNT_ORGANIZATION_DELETE_ACTION_LIST = ACCOUNT_ORGANIZATION_DELETE_AUDIT_ACTIONS.map(action => `'${action}'`).join(", ");
const ACCOUNT_SESSION_ACTION_LIST = ACCOUNT_SESSION_AUDIT_ACTIONS.map(action => `'${action}'`).join(", ");
const PUBLISHING_IDENTITY_ACTION_LIST = PUBLISHING_IDENTITY_AUDIT_ACTIONS.map(action => `'${action}'`).join(", ");
/** J/5 recovery actor branch of `security_audit_auth_valid` (migration 0055;
 *  docs/design/api-token-password-reset-recovery.md §6). */
const PASSWORD_RESET_AUTH_SUFFIX = " OR (auth_method = 'password_reset' AND api_token_id IS NULL AND audience = 'account'"
  + " AND action = 'api_token.revoke_all' AND outcome = 'success')";
const operationList = (operations: object) => Object.keys(operations).map(operation => `'${operation}'`).join(", ");

/** Account/platform events never enter the organization audit feed.
 *  Deliberately no arbitrary metadata, org ID, profile or credential fields.
 *  Historical actor/token IDs have no FK: revocation/member deletion must
 *  not delete an already-recorded event. Existing retention applies once
 *  this currently unwired sink is composed. No new read API is implied. */
export const securityAuditEvent = pgTable("security_audit_event", {
  id: text("id").primaryKey(),
  audience: text("audience").notNull(),
  accountUserId: text("account_user_id"),
  platformAuthority: text("platform_authority"),
  actorUserId: text("actor_user_id").notNull(),
  authMethod: text("auth_method").notNull(),
  apiTokenId: text("api_token_id"),
  action: text("action").notNull(),
  outcome: text("outcome").notNull(),
  targetTokenId: text("target_token_id"),
  scopeNames: text("scope_names").array().$type<ApiTokenScope[]>(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
  affectedCount: integer("affected_count"),
  permission: text("permission"),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  // J/4 account-only correlation of one action request's events. Required
  // for, and exclusive to, the five api_token.action_proof.* actions.
  operationId: text("operation_id").$type<ApiTokenActionOperation>(),
  actionRequestId: text("action_request_id"),
  // J/4.6 (decision 40): the previous and new handle or hostname of a
  // committed account identity change. Required shapes for, and exclusive to,
  // publish.handle.update and publish.domain.update.
  previousValue: text("previous_value"),
  newValue: text("new_value"),
  // K/1b (K/1 §8, decisions 14, 23 and 29): the persisted platform proof
  // marker and the typed subject of a committed API-token platform mutation.
  // Required shapes for, and exclusive to, those `platform.operation` rows
  // (security_audit_platform_operation_valid).
  actionProof: boolean("action_proof"),
  subjectId: text("subject_id"),
  subjectVersion: text("subject_version"),
  artifactSha256: text("artifact_sha256"),
  retentionFrom: text("retention_from"),
  retentionTo: integer("retention_to"),
}, (table) => [
  index("security_audit_account_created_idx").on(table.accountUserId, table.createdAt.desc(), table.id),
  index("security_audit_platform_created_idx").on(table.platformAuthority, table.createdAt.desc(), table.id),
  index("security_audit_created_at_idx").on(table.createdAt),
  check("security_audit_audience_valid", sql.raw("(audience = 'account' AND account_user_id = actor_user_id AND account_user_id IS NOT NULL AND platform_authority IS NULL) OR (audience = 'platform' AND account_user_id IS NULL AND platform_authority IS NOT NULL AND platform_authority IN ('app_admin', 'better_auth_admin'))")),
  check("security_audit_actor_valid", sql.raw("char_length(actor_user_id) BETWEEN 1 AND 128 AND actor_user_id !~ U&'[\\0001-\\001F\\007F-\\009F]'")),
  check("security_audit_auth_valid", sql.raw("(auth_method = 'session' AND api_token_id IS NULL) OR (auth_method = 'api_token' AND api_token_id IS NOT NULL AND char_length(api_token_id) = 22 AND api_token_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$')"
    // J/5 (migration 0055): both B/4 branches above are byte-identical; only
    // the recovery actor is appended. A reset proof has no token ID and can
    // record nothing but its committed account-audience revoke-all.
    + PASSWORD_RESET_AUTH_SUFFIX)),
  check("security_audit_time_valid", sql.raw("isfinite(created_at) AND (expires_at IS NULL OR isfinite(expires_at))")),
  check("security_audit_outcome_valid", sql.raw("outcome IN ('success', 'denied', 'failed') AND ((outcome = 'success' AND reason IS NULL) OR (outcome <> 'success' AND reason IS NOT NULL AND reason IN ('invalid_input', 'not_found', 'forbidden', 'reauth_required', 'unavailable')))")),
  check("security_audit_target_valid", sql.raw("target_token_id IS NULL OR (char_length(target_token_id) = 22 AND target_token_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$')")),
  check("security_audit_scopes_valid", sql.raw("scope_names IS NULL OR (public.user_api_token_scope_set_valid(scope_names) AND scope_names <@ ARRAY['files:read', 'files:write', 'roots:read', 'roots:manage', 'groups:read', 'groups:manage', 'agents:read', 'agents:manage', 'search:reindex', 'audit:read', 'workspace:read', 'shares:read', 'shares:create', 'links:revoke', 'publishing:pages:read', 'publishing:pages:create', 'account:publishing:read', 'account:publishing:manage', 'billing:read', 'billing:manage', 'workspace:plan:manage', 'organization:read', 'organization:manage', 'organization:delete', 'members:read', 'members:manage', 'invitations:read', 'invitations:manage', 'boards:read', 'boards:write', 'boards:manage', 'issues:read', 'issues:write', 'issues:manage', 'context:read', 'context:team:read', 'account:profile:read', 'account:profile:manage', 'account:accounts:read', 'account:sessions:read', 'account:sessions:revoke', 'account:tokens:read', 'account:tokens:rename', 'account:tokens:revoke', 'account:organizations:read', 'account:organizations:create', 'account:invitations:read', 'account:memberships:manage', 'platform:releases:read', 'platform:releases:manage', 'platform:audit:read', 'platform:audit:manage', 'auth-admin:users:read', 'auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:read', 'auth-admin:sessions:revoke']::text[])")),
  check("security_audit_payload_valid", sql.raw("(audience = 'account' AND permission IS NULL AND action IN ('api_token.create', 'api_token.rename', 'api_token.revoke', 'api_token.revoke_all') AND (\n    (outcome <> 'success' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)\n    OR (outcome = 'success' AND action = 'api_token.create' AND target_token_id IS NOT NULL AND scope_names IS NOT NULL AND expires_at IS NOT NULL AND affected_count IS NULL)\n    OR (outcome = 'success' AND action IN ('api_token.rename', 'api_token.revoke') AND target_token_id IS NOT NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)\n    OR (outcome = 'success' AND action = 'api_token.revoke_all' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NOT NULL AND affected_count >= 0)\n  )) OR (audience = 'platform' AND action = 'platform.operation' AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL AND permission IS NOT NULL AND (\n    (platform_authority = 'app_admin' AND permission IN ('platform:releases:manage', 'platform:audit:manage'))\n    OR (platform_authority = 'better_auth_admin' AND permission IN ('auth-admin:users:manage', 'auth-admin:roles:manage', 'auth-admin:sessions:revoke'))\n  ))"
    // J/4 (A.0 round 6): every pre-J/4 branch above is byte-identical; only
    // this action-proof branch is appended. PAT-actor events name the
    // presenting token; approve/deny are session-actor events.
    + ` OR (audience = 'account' AND permission IS NULL AND action IN (${ACTION_PROOF_ACTION_LIST})`
    + " AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL AND target_token_id IS NOT NULL AND ("
    + "\n    (action IN ('api_token.action_proof.request', 'api_token.action_proof.cancel', 'api_token.action_proof.redeem') AND auth_method = 'api_token' AND api_token_id = target_token_id)"
    + "\n    OR (action IN ('api_token.action_proof.approve', 'api_token.action_proof.deny') AND auth_method = 'session')\n  ))"
    // H/2 (migration 0042): every pre-H/2 branch above is byte-identical;
    // only this success-only publishing branch is appended. No payload
    // column is set: no handle, template, domain or org data.
    + ` OR (audience = 'account' AND permission IS NULL AND action IN (${PUBLISHING_ACTION_LIST}) AND outcome = 'success'`
    + " AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)"
    // H/3 (migration 0043): every pre-H/3 branch above, including H/2's, is
    // byte-identical; only this success-only custom-domain branch is
    // appended. No payload column is set: no hostname, verification value,
    // provider state or org data.
    + ` OR (audience = 'account' AND permission IS NULL AND action IN (${PUBLISHING_DOMAIN_ACTION_LIST}) AND outcome = 'success'`
    + " AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)"
    // J/4.6 (migration 0044): every pre-J/4.6 branch above is byte-identical;
    // only this success-only identity branch is appended. Its values live in
    // the two value columns (security_audit_publish_values_valid).
    + ` OR (audience = 'account' AND permission IS NULL AND action IN (${PUBLISHING_IDENTITY_ACTION_LIST}) AND outcome = 'success'`
    + " AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)"
    // F/3 (migration 0049): every pre-F/3 branch above is byte-identical;
    // only this success-only, payload-free organization-create branch is
    // appended. No organization ID, name, slug or count is recorded.
    + ` OR (audience = 'account' AND permission IS NULL AND action IN (${ACCOUNT_ORGANIZATION_ACTION_LIST}) AND outcome = 'success'`
    + " AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)"
    // F/2a (migration 0050): every pre-F/2a branch above is byte-identical;
    // only this success-only, payload-free membership-leave branch is
    // appended. No organization ID, member ID, role or count is recorded.
    + ` OR (audience = 'account' AND permission IS NULL AND action IN (${ACCOUNT_MEMBERSHIP_ACTION_LIST}) AND outcome = 'success'`
    + " AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)"
    // F/2b (migration 0051): every pre-F/2b branch above is byte-identical;
    // only this success-only, payload-free organization-delete branch is
    // appended. No organization ID, name, slug or count is recorded.
    + ` OR (audience = 'account' AND permission IS NULL AND action IN (${ACCOUNT_ORGANIZATION_DELETE_ACTION_LIST}) AND outcome = 'success'`
    + " AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)"
    // J/2 (migration 0052): every pre-J/2 branch above is byte-identical;
    // only this payload-free own-session branch is appended. API-token
    // actor only; success or a bounded failure (security_audit_outcome_valid).
    // No session ID, user agent, IP, count or organization is recorded.
    + ` OR (audience = 'account' AND permission IS NULL AND action IN (${ACCOUNT_SESSION_ACTION_LIST}) AND auth_method = 'api_token'`
    + " AND target_token_id IS NULL AND scope_names IS NULL AND expires_at IS NULL AND affected_count IS NULL)")),
  check("security_audit_action_proof_valid", sql.raw(`(action IN (${ACTION_PROOF_ACTION_LIST})`
    + " AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$'"
    + ` AND operation_id IN (${operationList(API_TOKEN_WORKSPACE_ACTION_OPERATIONS)}))`
    + ` OR (action NOT IN (${ACTION_PROOF_ACTION_LIST}) AND operation_id IS NULL AND action_request_id IS NULL)`
    // J/4.6 (migration 0044): the 0041 expression byte-identical, then the
    // same requirements for the appended account-scope vocabulary.
    + ` OR (action IN (${ACTION_PROOF_ACTION_LIST})`
    + " AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$'"
    + ` AND operation_id IN (${operationList(API_TOKEN_ACCOUNT_ACTION_OPERATIONS)}))`
    // K/1b (migration 0047): the 0044 expression byte-identical, then the
    // same requirements for the platform vocabulary, and the platform
    // operation rows that name a K/1 operation without a request.
    + ` OR (action IN (${ACTION_PROOF_ACTION_LIST})`
    + " AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$'"
    + ` AND operation_id IN (${operationList(API_TOKEN_PLATFORM_ACTION_OPERATIONS)}))`
    + ` OR (audience = 'platform' AND action = 'platform.operation' AND action_request_id IS NULL AND operation_id IN (${operationList(API_TOKEN_PLATFORM_ACTION_OPERATIONS)}))`
    // F/2b (migration 0051): the 0047 expression byte-identical, then the
    // same requirements for the bound-organization vocabulary.
    + ` OR (action IN (${ACTION_PROOF_ACTION_LIST})`
    + " AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$'"
    + ` AND operation_id IN (${operationList(API_TOKEN_ORGANIZATION_ACTION_OPERATIONS)}))`
    // G/1 (migration 0054): the 0051 expression byte-identical (J/2's 0052
    // did not change it), then the
    // same requirements for the invitation vocabulary.
    + ` OR (action IN (${ACTION_PROOF_ACTION_LIST})`
    + " AND operation_id IS NOT NULL AND action_request_id IS NOT NULL AND char_length(action_request_id) = 22 AND action_request_id ~ '^[A-Za-z0-9_-]{21}[AQgw]$'"
    + ` AND operation_id IN (${operationList(API_TOKEN_INVITATION_ACTION_OPERATIONS)}))`)),
  // J/4.6 (migration 0044): a CHECK passes when its expression is NULL, so
  // every branch states each null rule explicitly and no regex or length
  // comparison has a NULL operand.
  check("security_audit_publish_values_valid", sql.raw("(action = 'publish.handle.update'"
    + " AND new_value IS NOT NULL AND new_value ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'"
    + " AND (previous_value IS NULL OR previous_value ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'))"
    + " OR (action = 'publish.domain.update'"
    + " AND (new_value IS NULL OR (char_length(new_value) BETWEEN 4 AND 253 AND new_value ~ '^[a-z0-9.-]+$'))"
    + " AND (previous_value IS NULL OR (char_length(previous_value) BETWEEN 4 AND 253 AND previous_value ~ '^[a-z0-9.-]+$')))"
    + ` OR (action NOT IN (${PUBLISHING_IDENTITY_ACTION_LIST}) AND previous_value IS NULL AND new_value IS NULL)`)),
  // K/1b (migration 0047): either every new column is null and no
  // `platform.operation` row names an operation (every pre-K/1b row and
  // every future non-K/1 event), or the row is a committed K/1 token
  // platform mutation with exactly its operation's typed subject. Every
  // branch states each null rule explicitly (a NULL CHECK passes), and the
  // numeric retention cast runs only on a decimal it can hold.
  check("security_audit_platform_operation_valid", sql.raw("(action_proof IS NULL AND subject_id IS NULL AND subject_version IS NULL"
    + " AND artifact_sha256 IS NULL AND retention_from IS NULL AND retention_to IS NULL AND (action <> 'platform.operation' OR operation_id IS NULL))"
    + " OR (audience = 'platform' AND action = 'platform.operation' AND platform_authority IS NOT NULL AND platform_authority = 'app_admin'"
    + " AND auth_method = 'api_token' AND action_proof IS TRUE AND outcome = 'success' AND operation_id IS NOT NULL AND permission IS NOT NULL AND ("
    + `(operation_id IN ('agentReleases.publish', 'agentReleases.delete') AND permission = 'platform:releases:manage'`
    + " AND subject_id IS NOT NULL AND char_length(subject_id) BETWEEN 1 AND 66 AND subject_id !~ U&'[\\0001-\\001F\\007F-\\009F]'"
    + " AND subject_version IS NOT NULL AND char_length(subject_version) BETWEEN 1 AND 66 AND subject_version !~ U&'[\\0001-\\001F\\007F-\\009F]'"
    + " AND artifact_sha256 IS NOT NULL AND artifact_sha256 ~ '^([0-9a-f]{64}|h:[0-9a-f]{64})$' AND retention_from IS NULL AND retention_to IS NULL)"
    + " OR (operation_id = 'audit.updateRetention' AND permission = 'platform:audit:manage' AND retention_to IS NOT NULL AND retention_to BETWEEN 7 AND 3650"
    + " AND retention_from IS NOT NULL AND (CASE WHEN retention_from ~ '^[1-9][0-9]{0,14}$' THEN retention_from::bigint >= 7 ELSE retention_from ~ '^h:[0-9a-f]{64}$' END)"
    + " AND subject_id IS NULL AND subject_version IS NULL AND artifact_sha256 IS NULL)))")),
]);

/** Public share links for R2/S3 files. Editors/admins generate a token
 *  via the explorer Share dialog; anyone with the URL can download the
 *  file until the token expires or is revoked.
 *
 *  `file_path` is a snapshot at creation time — renaming, moving or
 *  deleting the file (or a folder above it) revokes the share (we don't
 *  track-and-rewrite paths; docs/design/fix-7-share-links-on-rename.md,
 *  docs/design/fix-8-delete-revokes-shares.md). The share dialog UI warns
 *  about this.
 *
 *  `download_filename` is cached so a revoked share can still surface
 *  the original filename in audit/UX without re-fetching from R2.
 *
 *  `expires_at` NULL = never expires (creator opted in explicitly).
 *  `revoked_at` non-NULL = manually killed; supersedes expires_at.
 *
 *  Access stats (`access_count`, `last_accessed_at`) live on the row
 *  rather than in audit_log: anonymous public downloads don't have an
 *  actor_user_id and would otherwise spam the audit table. Owners see
 *  the count in the share dialog. */
export const shareToken = pgTable("share_token", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id),
  rootId: text("root_id")
    .notNull()
    .references(() => root.id, { onDelete: "cascade" }),
  filePath: text("file_path").notNull(),
  downloadFilename: text("download_filename").notNull(),
  /** SHA-256 hex of the 192-bit base64url token. The cleartext token
   *  exists only in the share URL given to the creator; it's never
   *  written to the database. A DB read (backup leak, SQLi) sees only
   *  hashes — useless without the URL. NOT NULL since migration 0033;
   *  migration 0084 dropped the legacy plaintext `token` column (FIX-31).
   *  See migration 0025 for the backfill rationale. */
  tokenHash: text("token_hash").notNull(),
  createdByUserId: text("created_by_user_id")
    .notNull()
    .references(() => user.id),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
  revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
  accessCount: integer("access_count").notNull().default(0),
  lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true, mode: "date" }),
  // Discriminates a plain download token from a "publish as web page" token
  // (migration 0026). 'download' = the legacy 302-to-presigned-bytes flow;
  // 'page' = a public, rendered Markdown page (Notes "Publish to web"). The
  // public render/asset routes require kind='page' and the download routes
  // require kind='download' so a token minted for one flow can't be replayed
  // on the other. Defaults to 'download' so every pre-0026 row keeps working.
  kind: text("kind").notNull().default("download"),
  // Human-readable note slug for the optional pretty alias
  // /publish/<userSlug>/<pageSlug>. NULL for download tokens and for page
  // tokens that only use the canonical /p/<token> URL. Auto-derived from the
  // note title/filename at publish time, deduped per publisher.
  pageSlug: text("page_slug"),
}, (table) => [
  uniqueIndex("share_token_token_hash_uniq").on(table.tokenHash),
  index("share_token_creator_created_idx").on(table.createdByUserId, table.createdAt.desc()),
  index("share_token_org_path_idx").on(table.organizationId, table.filePath),
  // The pretty alias must resolve to exactly one live page per publisher.
  // Partial: only active page tokens participate, so a revoked page frees its
  // slug for reuse and download tokens (page_slug NULL) never collide.
  uniqueIndex("share_token_page_slug_uniq")
    .on(table.createdByUserId, table.pageSlug)
    .where(sql`${table.kind} = 'page' AND ${table.pageSlug} IS NOT NULL AND ${table.revokedAt} IS NULL`),
]);

/** Per-user publishing handle. Owns the handle segment of the pretty publish
 *  URL: /publish/<slug>/<pageSlug>. Globally unique. One row per user, created
 *  lazily the first time a user publishes a note (or edits their handle in the
 *  Publish manager). The canonical /p/<token> URL works with or without a
 *  profile — the handle is purely a public alias. */
export const publishProfile = pgTable("publish_profile", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  // Stored lowercased; validated against a format + reserved-word list in the
  // service. Globally unique (case-insensitive via the stored-lowercase form).
  slug: text("slug").notNull(),
  // Site-wide template for this user's published pages (migration 0027). The
  // public render route resolves these by the page's creator so every page a
  // user publishes shares one look. All defaulted/nullable for back-compat.
  siteTitle: text("site_title"),
  theme: text("theme").notNull().default("minimal"),
  accent: text("accent"),
  font: text("font").notNull().default("sans"),
  colorScheme: text("color_scheme").notNull().default("auto"),
  showFooter: boolean("show_footer").notNull().default(true),
  // Optional verified custom hostname for this publisher's public pages.
  // Verified domains can serve pages at https://<custom_domain>/<pageSlug>.
  customDomain: text("custom_domain"),
  customDomainVerificationToken: text("custom_domain_verification_token"),
  customDomainVerifiedAt: timestamp("custom_domain_verified_at", { withTimezone: true, mode: "date" }),
  // Cloudflare for SaaS provisioning state. When configured, a custom domain
  // is not considered routable until both hostname and SSL statuses are active.
  customDomainCloudflareHostnameId: text("custom_domain_cloudflare_hostname_id"),
  customDomainCloudflareStatus: text("custom_domain_cloudflare_status"),
  customDomainCloudflareSslStatus: text("custom_domain_cloudflare_ssl_status"),
  customDomainCloudflareOwnershipRecordName: text("custom_domain_cloudflare_ownership_record_name"),
  customDomainCloudflareOwnershipRecordValue: text("custom_domain_cloudflare_ownership_record_value"),
  customDomainCloudflareLastCheckedAt: timestamp("custom_domain_cloudflare_last_checked_at", { withTimezone: true, mode: "date" }),
  customDomainCloudflareError: text("custom_domain_cloudflare_error"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  uniqueIndex("publish_profile_slug_uniq").on(table.slug),
  uniqueIndex("publish_profile_custom_domain_uniq")
    .on(table.customDomain)
    .where(sql`${table.customDomain} IS NOT NULL AND ${table.customDomainVerifiedAt} IS NOT NULL`),
  // Custom-hostname reconciliation (migration 0046): claims lookups by stored
  // ID and the sweep's dangling keyset on (hostname ID, user ID).
  index("publish_profile_cf_hostname_id_idx")
    .on(table.customDomainCloudflareHostnameId, table.userId)
    .where(sql`${table.customDomainCloudflareHostnameId} IS NOT NULL`),
]);

/** The custom-hostname report sweep's classification ledger (migration 0046;
 *  docs/design/publishing-custom-hostname-reconciliation.md section 6.1).
 *  Every query filters on `target`; rows retire only through the bounded
 *  retirement queue in `app_settings`. */
export const customHostnameSweepObject = pgTable("custom_hostname_sweep_object", {
  target: text("target").notNull(),
  cycleId: bigint("cycle_id", { mode: "number" }).notNull(),
  objectId: text("object_id").notNull(),
  hostname: text("hostname").notNull(),
  classification: text("classification").$type<"young" | "unowned" | "claimed" | "orphan_candidate" | "unclassified" | "gone">().notNull(),
  providerCreatedAt: timestamp("provider_created_at", { withTimezone: true, mode: "date" }),
  metadataUserId: text("metadata_user_id"),
  classifiedAt: timestamp("classified_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  primaryKey({ name: "custom_hostname_sweep_object_pk", columns: [table.target, table.cycleId, table.objectId] }),
  index("custom_hostname_sweep_object_class_idx").on(table.target, table.cycleId, table.classification, table.objectId),
  check("custom_hostname_sweep_object_class_valid", sql`${table.classification} IN ('young', 'unowned', 'claimed', 'orphan_candidate', 'unclassified', 'gone')`),
]);

/** Per-user custom-domain check budget (migration 0048; docs/design/
 *  api-token-publishing-domain.md decision 3a): one fixed window per user,
 *  shared by `POST /api/publish/domain/verify` and `/refresh` and by browser
 *  sessions and API tokens. The window uses the primary's clock. No user FK:
 *  a charge never locks an identity parent, and an expired row is swept by a
 *  later charge. */
export const customDomainCheckBudget = pgTable("custom_domain_check_budget", {
  userId: text("user_id").primaryKey(),
  used: integer("used").notNull(),
  windowEndsAt: timestamp("window_ends_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("custom_domain_check_budget_window_idx").on(table.windowEndsAt, table.userId),
  check("custom_domain_check_budget_user_valid", sql`char_length(${table.userId}) BETWEEN 1 AND 128`),
  check("custom_domain_check_budget_used_valid", sql`${table.used} BETWEEN 1 AND 100`),
  check("custom_domain_check_budget_window_valid", sql`isfinite(${table.windowEndsAt})`),
]);

/** SEC-02 (migration 0057; docs/design/security-invitation-acceptance-secret.md):
 *  the recipient acceptance secret of an invitation. Only the SHA-256 hex of
 *  the secret is stored; the secret itself exists only in the emailed link.
 *  One row per invitation (a resend replaces it), removed with the invitation
 *  and by the acceptance that consumes it. Never read by an
 *  organization-management API. */
export const invitationAcceptanceToken = pgTable("invitation_acceptance_token", {
  invitationId: text("invitation_id").primaryKey().references(() => invitation.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  check("invitation_acceptance_token_hash_valid", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
]);

/** Platform-wide settings, app_admin-managed. Single-row table indexed
 *  by setting name. Currently used for audit retention; structured as
 *  a key/value table so future settings (e.g. global feature flags)
 *  don't need their own table each. */
export const appSettings = pgTable("app_settings", {
  name: text("name").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedByUserId: text("updated_by_user_id"),
});

export const agentRelease = pgTable("agent_release", {
  id: text("id").primaryKey(),
  version: text("version").notNull(),
  channel: text("channel").notNull().default("stable"),
  os: text("os").notNull(),
  arch: text("arch").notNull(),
  url: text("url").notNull(),
  sha256: text("sha256").notNull(),
  ed25519Signature: text("ed25519_signature").notNull(),
  mandatory: text("mandatory").notNull().default("false"),
  releaseNotes: text("release_notes"),
  publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [
  index("agent_release_lookup_idx").on(table.channel, table.os, table.arch),
]);

/** D/3 observations only. D/4 must still validate final dispatch and live
 * session before promoting the parent attempt to verified. */
export const apiTokenAuthProvenance = pgTable("api_token_auth_provenance", {
  attemptId: text("attempt_id").primaryKey().references(() => apiTokenMintAttempt.id, { onDelete: "cascade" }),
  phase: text("phase").$type<import("../services/api-token-auth-provenance-ports").AuthProvenancePhase>().notNull(),
  version: integer("version").notNull(),
  googleIdentityHash: text("google_identity_hash"),
  oauthStateHash: text("oauth_state_hash"), oauthNonceHash: text("oauth_nonce_hash"), oauthPkceHash: text("oauth_pkce_hash"),
  mfaInvocationId: text("mfa_invocation_id"),
  candidateSessionId: text("candidate_session_id").references(() => session.id, { onDelete: "cascade" }),
  challengeConsumedAt: timestamp("challenge_consumed_at", { withTimezone: true, mode: "date" }),
  factorMethod: text("factor_method").$type<"totp" | "backup">(),
}, table => [
  uniqueIndex("api_token_provenance_state_uniq").on(table.oauthStateHash),
  uniqueIndex("api_token_provenance_mfa_invocation_uniq").on(table.mfaInvocationId),
  uniqueIndex("api_token_provenance_session_uniq").on(table.candidateSessionId),
  check("api_token_provenance_phase_valid", sql`${table.phase} IN ('first_claimed','oauth_ready','oauth_claimed','mfa_ready','mfa_claimed','complete') AND ${table.version} >= 0`),
  check("api_token_provenance_hashes_valid", sql`(${table.googleIdentityHash} IS NULL OR ${table.googleIdentityHash} ~ '^[0-9a-f]{64}$')
    AND ((${table.oauthStateHash} IS NULL AND ${table.oauthNonceHash} IS NULL AND ${table.oauthPkceHash} IS NULL)
      OR (${table.oauthStateHash} IS NOT NULL AND ${table.oauthNonceHash} IS NOT NULL AND ${table.oauthPkceHash} IS NOT NULL
        AND ${table.googleIdentityHash} IS NOT NULL AND ${table.oauthStateHash} ~ '^[0-9a-f]{64}$'
        AND ${table.oauthNonceHash} ~ '^[0-9a-f]{64}$' AND ${table.oauthPkceHash} ~ '^[0-9a-f]{64}$'))`),
  check("api_token_provenance_evidence_valid", sql`(${table.phase} NOT IN ('oauth_ready','oauth_claimed') OR ${table.oauthStateHash} IS NOT NULL)
    AND (${table.mfaInvocationId} IS NULL OR ${table.mfaInvocationId} ~ '^[A-Za-z0-9_-]{21}[AQgw]$')
    AND (${table.phase} <> 'mfa_claimed' OR ${table.mfaInvocationId} IS NOT NULL)
    AND ((${table.phase} = 'complete' AND ${table.candidateSessionId} IS NOT NULL) OR (${table.phase} <> 'complete' AND ${table.candidateSessionId} IS NULL))
    AND ((${table.challengeConsumedAt} IS NULL AND ${table.factorMethod} IS NULL)
      OR (${table.challengeConsumedAt} IS NOT NULL AND isfinite(${table.challengeConsumedAt}) AND ${table.factorMethod} IS NOT NULL
        AND ${table.factorMethod} IN ('totp','backup') AND ${table.mfaInvocationId} IS NOT NULL AND ${table.phase} = 'complete'))`),
]);

/** D/5 shared attempt counters contain only domain-separated HMAC keys. */
export const apiTokenRateBudget = pgTable("api_token_rate_budget", {
  key: text("key").primaryKey(), used: integer("used").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
}, table => [
  check("api_token_rate_budget_key_check", sql`char_length(${table.key}) = 64 AND ${table.key} ~ '^[0-9a-f]{64}$'`),
  check("api_token_rate_budget_used_check", sql`${table.used} BETWEEN 1 AND 100`),
  check("api_token_rate_budget_expires_at_check", sql`isfinite(${table.expiresAt})`),
  index("api_token_rate_budget_expiry_idx").on(table.expiresAt, table.key),
]);
