import { publishedImageType } from "@filestor/shared/public-links";
import type { Board, BoardActivityPage, BoardAsset, BoardAssetStatus, BoardAssigneePage, BoardComment, BoardCommentIntent, BoardCommentPage, BoardFeedItem, BoardFeedPage, BoardIssue, BoardIssuePage, BoardIssueQuery, BoardLayout, BoardPage, BoardWorkSummary, CreateBoardIssueRequest, CreateBoardRequest, MoveBoardIssueRequest, PatchBoardIssueRequest, ReplaceBoardStatesRequest, SetBoardDefaultViewRequest } from "@filestor/shared/boards";
import type { BoardIssuePullRequestList, BoardPullRequestHideResult, GitHubAccount, GitHubAccountPage, GitHubBinding, GitHubBindingList, GitHubConnectFlow, GitHubConnectRequest, GitHubConnectStart, GitHubImportPreview, GitHubImportPreviewRequest, GitHubImportStart, GitHubImportStartRequest, GitHubRepositoryPage, GitHubUnlinkCopies } from "@filestor/shared/board-github";
import type { NoteCopyPreview, NoteCopyPreviewRequest, NoteCopyRequest, NoteCopyResult } from "@filestor/shared/board-note-copy";
import type { AgentInstallerRelease } from "@filestor/shared/agent-installers";
export type { AgentInstallerRelease } from "@filestor/shared/agent-installers";
import type { SupportFilter, SupportLookup, SupportPage, SupportReceipt, SupportScope, SupportStatus, SupportTicket } from "@filestor/shared/contracts";
import type { AuditEvent, OrganizationSummary, StorageRoot, ShareSummary, PublishedPage, PublishedPageCreated, PublishTemplate, PublishProfileResponse, PublishOwnPages, PublishPageContent, Group, GroupCreated, GroupMember, GroupAcl, AuthConfig, StorageAgent, AdminUserCounts, AdminUserFilter, AdminUserPage, AgentRelease, CreateRootBody } from "@filestor/shared/contracts";
export type { AuditEvent, OrganizationSummary, StorageRoot, ShareSummary, PublishedPage, PublishedPageCreated, PublishTemplate, PublishProfileResponse, PublishOwnPages, PublishPageContent, Group, GroupCreated, GroupMember, GroupAcl, AuthConfig, StorageAgent, AdminUserCounts, AdminUserFilter, AdminUserPage, AgentRelease, CreateRootBody } from "@filestor/shared/contracts";
import type { StripeSubscriptionResponse } from "@filestor/shared/contracts";
import type { BillingPlanInput, BillingPlanChangeResult, CancelSubscriptionResult, ReactivateSubscriptionResult, CancelDowngradeResult } from "@filestor/shared/billing-mutations";
import { authClient } from "./auth-client";
import { ApiError, ApiTokenOriginMismatchError, bareAppOrigin } from "./api-error";
import { API_TOKEN_LIMITS, API_TOKEN_SCOPES, API_TOKEN_ACTION_OPERATIONS, API_TOKEN_ACTION_REQUEST_STATES, API_TOKEN_ACTION_PROOF_LIMITS, apiTokenActionApprovalPath, type ApiTokenActionApprovalDto, type ApiTokenActionApprovalDetailDto, type ApiTokenActionApprovalListDto, type ApiTokenActionProofDto, type ApiTokenListDto, type ApiTokenMetadataDto, type ApiTokenScope, type ApiTokenReviewDto, type ApiTokenActionReviewDto, type ApiTokenCreateDto, type ApiTokenCancelInput } from "@filestor/shared/api-tokens";
import type { NotesGraphResponse } from "./notes/types";
import { PASSWORD_RESET_RECOVERY_PATH, type PasswordResetRecoveryRequest, type PasswordResetRecoveryResponse } from "@filestor/shared/password-reset-recovery";
import { INVITATION_ACCEPT_PATH, type InvitationAcceptRequest, type InvitationAcceptResponse } from "@filestor/shared/invitation-acceptance";
import type {
  ContextEntry, ContextInstruction, ContextList, ContextOwner, ContextStorage,
  TeamContextExpected, TeamContextList, TeamContextEntry, TeamContextMode, TeamContextStorage,
  CreateEntryRequest,
  DirectoryPage,
  FileEntry,
  FileVersion,
  MoveEntryRequest,
  RenameEntryRequest,
  IndexStatus,
  OrganizationRole,
  RootProvider,
  SearchResult,
} from "@filestor/shared/contracts";

export type { FileEntry, FileVersion, IndexStatus, OrganizationRole, RootProvider, SearchResult } from "@filestor/shared/contracts";

// Always same-origin — relative `/api/...` paths resolve to the frontend's
// origin, and Next.js `rewrites()` (next.config.ts) proxies them
// server-to-server to the backend. No browser cross-origin requests means
// no CORS preflights — closes the entire OPTIONS-handling surface.
//
// The backend URL is configured ONCE via `NEXT_PUBLIC_API_URL`, read only
// by `next.config.ts` (proxy target) and `app/storage/page.tsx`
// (agent-WS URL derivation). This module is browser-side and uses
// nothing but relative paths.
const BASE_URL = "";

/** Expected origin prefix for Stripe-hosted billing-portal URLs. Mirrors
 *  `STRIPE_PORTAL_ORIGIN` in backend/src/services/stripe.service.ts. */
const STRIPE_PORTAL_ORIGIN = "https://billing.stripe.com/";

/**
 * Client-side twin of the backend's `assertStripePortalUrl`. Every response
 * field the app navigates to (`window.location.assign`) goes through this —
 * both `portalSession().url` and `changePlan()`'s `portalUrl` — so a
 * misconfigured backend or a future server bug can't turn a billing call into
 * an open redirect. Keeping it in one helper is what stops the two call sites
 * from drifting apart again.
 */
export function assertStripePortalUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith(STRIPE_PORTAL_ORIGIN)) {
    throw new Error("Unexpected portal URL");
  }
}

/**
 * Same defense-in-depth idea for server-supplied invoice links, which are
 * rendered as `<a href>` rather than navigated to programmatically. Stripe
 * builds them, so the realistic failure is a compromised or buggy backend —
 * but an unchecked `href` accepts `javascript:` and React only warns about
 * that, it doesn't block it.
 *
 * Deliberately looser than {@link assertStripePortalUrl}: any `*.stripe.com`
 * host over https passes, because Stripe has moved these between
 * `invoice.stripe.com` and `pay.stripe.com` over time and a tighter list
 * would silently swallow real invoice links the next time they change it.
 * Pinning the registrable domain is what actually matters here.
 *
 * Returns a boolean rather than throwing: a link we can't vouch for should
 * degrade to "no button", not blow up the whole transactions list.
 */
export function isStripeHostedUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  return parsed.hostname === "stripe.com" || parsed.hostname.endsWith(".stripe.com");
}

// Better Auth's organization-plugin responses (`/api/auth/organization/*`).
// Better Auth serves them, not a Filestor presenter, so they stay here rather
// than in @filestor/shared (docs/design/shared-wire-contracts.md, FIX-34).
export type OrganizationMember = {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  createdAt: string;
  user: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
  };
};

export type { StripeSubscriptionResponse } from "@filestor/shared/contracts";

export type OrganizationInvitation = {
  id: string;
  organizationId: string;
  email: string;
  role: OrganizationRole;
  status: "pending" | "accepted" | "rejected" | "canceled";
  inviterId: string;
  expiresAt: string;
  createdAt: string;
};

/** An invitation row from the session reads (`list-invitations`,
 *  `get-full-organization`). Only managers receive rows. The server sends
 *  `id: null` if the additional live permission check fails
 *  (MED-601, docs/design/session-invitation-id-visibility.md). */
export type OrganizationInvitationListItem = Omit<OrganizationInvitation, "id"> & { id: string | null };

export type ActiveOrganization = OrganizationSummary & {
  members: OrganizationMember[];
  invitations: OrganizationInvitationListItem[];
};

async function fetchApi(path: string, options: RequestInit = {}) {
  // Cookie auth only — the Better Auth session cookie (HttpOnly, Secure,
  // SameSite=Lax) plus the backend CORS allowlist authenticate every
  // request. Bearer-token defense-in-depth was removed: same-origin
  // cookies already block CSRF, and JS-readable bearer tokens turn any
  // future XSS into instant session theft.
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      ...options.headers,
      ...(options.body && typeof options.body === "string"
        ? { "Content-Type": "application/json" }
        : {}),
    },
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(error.error || res.statusText, error.code ?? null, res.status, error.conflict);
  }
  return res;
}

async function fetchJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetchApi(path, options);
  return response.json() as Promise<T>;
}

export interface ApiTokenWorkspaceOption { id: string; name: string; }
export interface ApiTokenLinkedAccount { id: string; providerId: string; }
const TOKEN_CODES = new Set(["API_TOKEN_ORIGIN_MISMATCH", "API_TOKEN_INVALID_INPUT", "API_TOKEN_NOT_FOUND", "API_TOKEN_LIMIT_REACHED", "API_TOKEN_REAUTH_REQUIRED", "API_TOKEN_STORAGE_UNAVAILABLE", "API_TOKEN_BUDGET_UNAVAILABLE", "API_TOKEN_RATE_LIMITED", "MIXED_CREDENTIALS", "AUTH_METHOD_NOT_ALLOWED", "REAUTH_REQUIRED", "ACTION_PROOF_NOT_FOUND", "ACTION_PROOF_UNAVAILABLE", "ACTION_PROOF_IMPACT_CHANGED", "ACTION_PROOF_CLOSED", "ACTION_PROOF_MFA_REQUIRED", "ACTION_PROOF_LIMITED"]);
const TOKEN_SCOPES = new Set<string>(API_TOKEN_SCOPES);
const tokenReadError = (status = 0, code: string | null = null) => new ApiError("Couldn't load API token information", code, status);
/** The fixed error for a refused token response: its allowlisted code, and
 *  for a wrong-origin refusal only the validated configured origin. */
function tokenResponseError(status: number, body: unknown): ApiError {
  const code = record(body) && typeof body.code === "string" && TOKEN_CODES.has(body.code) ? body.code : null;
  const appOrigin = code === "API_TOKEN_ORIGIN_MISMATCH" && record(body) ? bareAppOrigin(body.appOrigin) : null;
  return appOrigin ? new ApiTokenOriginMismatchError(status, appOrigin) : tokenReadError(status, code);
}
/** Reconstructs a caught error: no raw response, request, body or cause is retained. */
function tokenCaughtError(error: unknown): ApiError {
  if (error instanceof ApiTokenOriginMismatchError) return new ApiTokenOriginMismatchError(error.status, error.appOrigin);
  return error instanceof ApiError ? tokenReadError(error.status, TOKEN_CODES.has(error.code ?? "") ? error.code : null) : tokenReadError();
}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
const isoInstant = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
async function boundedTokenJson(response: Response, maximumBytes: number): Promise<unknown> {
  if (!response.body) throw tokenReadError(response.status);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let size = 0, text = "";
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maximumBytes) { void reader.cancel().catch(() => {}); throw tokenReadError(response.status); }
      text += decoder.decode(next.value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } finally { reader.releaseLock(); }
}
/** Token wire deliberately does not use fetchApi's raw backend-message errors.
 * Only projected safe DTOs and fixed errors can reach the query cache. */
async function tokenRead<T>(path: string, project: (value: unknown) => T, signal?: AbortSignal, privateReferrer = false): Promise<T> {
  try {
    const response = await fetch(path, { method: "GET", credentials: "include", cache: "no-store", signal,
      ...(privateReferrer ? { referrer: "/", referrerPolicy: "same-origin" as const } : {}) });
    if (response.status !== 200) {
      let body: unknown = null;
      try { body = await boundedTokenJson(response, 8192); } catch { /* fixed error only */ }
      throw tokenResponseError(response.status, body);
    }
    return project(await boundedTokenJson(response, 512 * 1024));
  } catch (error) {
    // Reconstruct even known errors: no raw response, request, body or cause is retained.
    throw tokenCaughtError(error);
  }
}
function projectApiToken(value: unknown): ApiTokenMetadataDto {
  if (!record(value) || typeof value.id !== "string" || !/^[A-Za-z0-9_-]{21}[AQgw]$/.test(value.id) || value.formatVersion !== 1
    || typeof value.name !== "string" || !value.name.trim() || Array.from(value.name).length > API_TOKEN_LIMITS.maximumNameCharacters
    || /[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value.name) || !identifier(value.organizationId) || !identifier(value.memberId)
    || !Array.isArray(value.scopes) || value.scopes.some(scope => typeof scope !== "string" || !TOKEN_SCOPES.has(scope)) || new Set(value.scopes).size !== value.scopes.length
    || !isoInstant(value.createdAt) || !isoInstant(value.expiresAt) || !(value.revokedAt === null || isoInstant(value.revokedAt)) || !(value.lastUsedAt === null || isoInstant(value.lastUsedAt))) throw tokenReadError();
  return { id: value.id, formatVersion: 1, name: value.name, organizationId: value.organizationId, memberId: value.memberId,
    scopes: [...value.scopes] as ApiTokenScope[], createdAt: value.createdAt, expiresAt: value.expiresAt, revokedAt: value.revokedAt, lastUsedAt: value.lastUsedAt };
}

export type ApiTokenStartInput = Pick<ApiTokenReviewDto, "organizationId" | "name" | "scopes"> & { expiresAt?: string };
export type ApiTokenCreateInput = Pick<ApiTokenReviewDto, "intentId" | "name" | "scopes" | "expiresAt">;
export type ApiTokenAuthOutcome = { kind: "completed" | "mfaRequired" } | { kind: "googleNavigation"; url: string };
const publicTokenId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{21}[AQgw]$/.test(value);
function projectTokenReview(value: unknown): ApiTokenReviewDto {
  if (!record(value) || Object.hasOwn(value, "purpose") || !publicTokenId(value.intentId) || !identifier(value.organizationId)
    || typeof value.name !== "string" || !value.name.trim() || Array.from(value.name).length > API_TOKEN_LIMITS.maximumNameCharacters
    || /[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value.name)
    || !Array.isArray(value.scopes) || value.scopes.some(scope => typeof scope !== "string" || !TOKEN_SCOPES.has(scope))
    || new Set(value.scopes).size !== value.scopes.length || !isoInstant(value.expiresAt)
    || !["intent", "oauth", "mfa", "verified"].includes(value.phase as string)
    || (value.phase === "verified" ? !isoInstant(value.proofExpiresAt) : value.proofExpiresAt !== null)) throw tokenReadError();
  return { intentId: value.intentId, organizationId: value.organizationId, name: value.name,
    scopes: [...value.scopes] as ApiTokenScope[], expiresAt: value.expiresAt,
    phase: value.phase as ApiTokenReviewDto["phase"], proofExpiresAt: value.proofExpiresAt as string | null };
}
export type ApiTokenProgress = ApiTokenReviewDto | ApiTokenActionReviewDto;
function projectTokenProgress(value: unknown): ApiTokenProgress {
  if (!record(value) || !Object.hasOwn(value, "purpose")) return projectTokenReview(value);
  if (Object.keys(value).sort().join(",") !== "actionRequestId,phase,proofExpiresAt,purpose" || value.purpose !== "action"
    || !publicTokenId(value.actionRequestId) || !["intent", "oauth", "mfa", "verified"].includes(value.phase as string)
    || (value.phase === "verified" ? !isoInstant(value.proofExpiresAt) : value.proofExpiresAt !== null)) throw tokenReadError();
  return { purpose: "action", actionRequestId: value.actionRequestId, phase: value.phase as ApiTokenActionReviewDto["phase"], proofExpiresAt: value.proofExpiresAt as string | null };
}
const actionStates = new Set<string>(API_TOKEN_ACTION_REQUEST_STATES);
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
function projectActionApproval(value: unknown): ApiTokenActionApprovalDto {
  if (!record(value) || !exactKeys(value, ["id", "state", "operationId", "display", "createdAt", "expiresAt", "organization", "token", "selfDestructive"])
    || !publicTokenId(value.id) || typeof value.state !== "string" || !actionStates.has(value.state)
    || typeof value.operationId !== "string" || !Object.hasOwn(API_TOKEN_ACTION_OPERATIONS, value.operationId)
    || !record(value.display) || new TextEncoder().encode(JSON.stringify(value.display)).length > API_TOKEN_ACTION_PROOF_LIMITS.displayBytes
    || !isoInstant(value.createdAt) || !isoInstant(value.expiresAt) || typeof value.selfDestructive !== "boolean"
    || !record(value.organization) || !exactKeys(value.organization, ["id", "name"]) || !identifier(value.organization.id)
    || !(value.organization.name === null || typeof value.organization.name === "string")
    || !record(value.token) || !exactKeys(value.token, ["id", "name", "createdAt"]) || !publicTokenId(value.token.id)
    || typeof value.token.name !== "string" || !value.token.name.trim() || Array.from(value.token.name).length > API_TOKEN_LIMITS.maximumNameCharacters
    || !isoInstant(value.token.createdAt)) throw tokenReadError();
  return { id: value.id, state: value.state as ApiTokenActionApprovalDto["state"], operationId: value.operationId as ApiTokenActionApprovalDto["operationId"],
    display: structuredClone(value.display), createdAt: value.createdAt, expiresAt: value.expiresAt, selfDestructive: value.selfDestructive,
    organization: { id: value.organization.id, name: value.organization.name }, token: { id: value.token.id, name: value.token.name, createdAt: value.token.createdAt } };
}
function projectActionDetail(value: unknown, id: string): ApiTokenActionApprovalDetailDto {
  if (!record(value) || !exactKeys(value, ["request", "reauth"])) throw tokenReadError();
  const request = projectActionApproval(value.request);
  if (request.id !== id) throw tokenReadError();
  if (value.reauth === null) return { request, reauth: null };
  if (!record(value.reauth) || !exactKeys(value.reauth, ["phase", "expiresAt"])
    || !["intent", "oauth", "mfa", "verified"].includes(value.reauth.phase as string) || !isoInstant(value.reauth.expiresAt)) throw tokenReadError();
  return { request, reauth: { phase: value.reauth.phase as NonNullable<ApiTokenActionApprovalDetailDto["reauth"]>["phase"], expiresAt: value.reauth.expiresAt } };
}
function projectActionStatus(value: unknown, id: string): ApiTokenActionProofDto {
  if (!record(value) || !exactKeys(value, ["id", "state", "operationId", "expiresAt", "approvalPath"]) || value.id !== id
    || typeof value.state !== "string" || !actionStates.has(value.state) || typeof value.operationId !== "string"
    || !Object.hasOwn(API_TOKEN_ACTION_OPERATIONS, value.operationId) || !isoInstant(value.expiresAt)
    || value.approvalPath !== apiTokenActionApprovalPath(id)) throw tokenReadError();
  return { id, state: value.state as ApiTokenActionProofDto["state"], operationId: value.operationId as ApiTokenActionProofDto["operationId"], expiresAt: value.expiresAt, approvalPath: value.approvalPath };
}
function actionPath(id: string): string {
  if (!publicTokenId(id)) throw tokenReadError(400, "API_TOKEN_INVALID_INPUT");
  return `/api/account/action-proofs/${id}`;
}
async function tokenWrite<T>(path: string, method: "POST" | "PATCH" | "DELETE", body: unknown,
  status: number, project: ((value: unknown) => T) | null, signal?: AbortSignal): Promise<T> {
  try {
    const response = await fetch(path, { method, credentials: "include", cache: "no-store", signal,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    if (response.status !== status) {
      let body: unknown = null;
      try { body = await boundedTokenJson(response, 8192); } catch { /* fixed error only */ }
      throw tokenResponseError(response.status, body);
    }
    return project ? project(await boundedTokenJson(response, 64 * 1024)) : undefined as T;
  } catch (error) {
    throw tokenCaughtError(error);
  }
}
const TOKEN_AUTH_CODES = new Set(["SUBSCRIPTION_REQUIRED", "INVALID_EMAIL_OR_PASSWORD", "INVALID_PASSWORD", "INVALID_TWO_FACTOR_COOKIE", "INVALID_TWO_FACTOR_CODE", "INVALID_BACKUP_CODE", "INVALID_TOTP", ...TOKEN_CODES]);
function tokenAuthFailure(value: unknown): ApiError {
  const status = record(value) && typeof value.status === "number" && Number.isInteger(value.status) && value.status >= 400 && value.status <= 599 ? value.status : 0;
  const code = record(value) && typeof value.code === "string" && TOKEN_AUTH_CODES.has(value.code) ? value.code : null;
  return new ApiError("Verification couldn't be confirmed", code, status);
}
async function tokenAuth(operation: () => Promise<unknown>, google = false): Promise<ApiTokenAuthOutcome> {
  try {
    const result = await operation();
    if (!record(result) || result.error || !record(result.data)) throw tokenAuthFailure(record(result) ? result.error : null);
    if (google) {
      if (typeof result.data.url !== "string" || result.data.url.length > 16384 || result.data.redirect !== false) throw tokenAuthFailure(null);
      const url = new URL(result.data.url);
      if (url.protocol !== "https:" || url.hostname !== "accounts.google.com" || url.port || url.username || url.password || url.hash || url.pathname !== "/o/oauth2/v2/auth") throw tokenAuthFailure(null);
      return { kind: "googleNavigation", url: url.href };
    }
    return { kind: result.data.twoFactorRedirect === true ? "mfaRequired" : "completed" };
  } catch (error) { throw tokenAuthFailure(error); }
}
const tokenAuthOptions = (signal?: AbortSignal, accountId?: string) => ({
  headers: { "x-filestor-token-reauth": "1", ...(accountId ? { "x-filestor-google-account": accountId } : {}) },
  credentials: "include" as const, cache: "no-store" as const, signal, retry: 0,
});

function boardPath(boardId: string, rest = ""): string {
  return `/api/boards/${encodeURIComponent(boardId)}${rest}`;
}

function boardIssueSearch(query: BoardIssueQuery): string {
  const params = new URLSearchParams();
  if (query.states?.length) params.set("state", query.states.join(","));
  if (query.stateIds?.length) params.set("stateId", query.stateIds.join(","));
  if (query.priorities?.length) params.set("priority", query.priorities.join(","));
  if (query.assignee) params.set("assignee", query.assignee);
  if (query.archived) params.set("archived", "true");
  if (query.q) params.set("q", query.q);
  if (query.lastWorkedVia) params.set("lastWorkedVia", query.lastWorkedVia);
  if (query.awaitingInput) params.set("awaitingInput", "true");
  if (query.closedSince) params.set("closedSince", query.closedSince);
  if (query.prRollup) params.set("prRollup", query.prRollup);
  if (query.sort) params.set("sort", query.sort);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.cursor) params.set("cursor", query.cursor);
  const text = params.toString();
  return text ? `?${text}` : "";
}

import type {
  CreateIssueDatabaseInput, CreateTicketInput, IssueDatabase, IssueDirectory, Ticket, TicketLayout, TicketPage, TicketQuery,
  EditTicketInput, TicketEventPage, UpdateIssueDatabaseInput, ReplaceTicketStates,
  AcceptSuggestions, BoardBacklinks, TicketLinks, TicketLinkDelta,
} from "@filestor/shared/issues";

const databasePath = (db: string) => `/api/issue-databases/${encodeURIComponent(db)}`;
const ticketPath = (db: string, id: string) => databasePath(db) + "/tickets/" + encodeURIComponent(id);
function issueWrite(method: string, input: unknown, key: string) {
  return { method, body: JSON.stringify(input), headers: { "Idempotency-Key": key } };
}

function supportPath(scope: SupportScope | null, suffix = "", params: Record<string, string> = {}) {
  const query = new URLSearchParams(params);
  if (scope) {
    query.set("userId", scope.userId);
    query.set("staff", String(scope.staff));
  }
  return "/api/support/tickets" + suffix + (query.size ? "?" + query : "");
}

export const api = {
  support: {
    list: (scope: SupportScope, filter: SupportFilter, search: string, page: number, signal: AbortSignal) =>
      fetchJson<SupportPage>(supportPath(scope, "", { filter, search, page: String(page) }), { signal, cache: "no-store" }),
    read: (scope: SupportScope, number: number, signal: AbortSignal) =>
      fetchJson<SupportTicket>(supportPath(scope, "/" + number), { signal, cache: "no-store" }),
    lookup: (access: SupportLookup, signal: AbortSignal) =>
      fetchJson<SupportTicket>("/api/support/lookup", { method: "POST", body: JSON.stringify(access), signal }),
    create: (scope: SupportScope | null, body: FormData, signal: AbortSignal) =>
      fetchJson<SupportReceipt>(supportPath(scope), { method: "POST", body, signal }),
    edit: (scope: SupportScope, number: number, body: FormData, signal: AbortSignal) =>
      fetchApi(supportPath(scope, "/" + number), { method: "PATCH", body, signal }),
    reply: (scope: SupportScope, number: number, body: FormData, signal: AbortSignal) =>
      fetchApi(supportPath(scope, "/" + number + "/comments"), { method: "POST", body, signal }),
    status: (scope: SupportScope, number: number, status: SupportStatus, signal: AbortSignal) =>
      fetchApi(supportPath(scope, "/" + number + "/status"), { method: "PATCH", body: JSON.stringify({ status }), signal }),
    download: async (scope: SupportScope | null, number: number, id: string, access: SupportLookup | null, signal: AbortSignal) => {
      const body = access ? { guest: { email: access.email, token: access.token } } : {};
      const response = await fetchApi(supportPath(scope, "/" + number + "/files/" + encodeURIComponent(id)), {
        method: "POST", body: JSON.stringify(body), signal,
      });
      return response.blob();
    },
  },
  agentContext: {
    storage: (signal: AbortSignal) => fetchJson<ContextStorage>("/api/agent-context/storage", { signal, cache: "no-store" }),
    attach: async (expected: ContextOwner, rootId: string) => {
      await fetchApi("/api/agent-context/storage", { method: "POST", body: JSON.stringify({ expected, rootId }) });
    },
    detach: async (expected: ContextOwner, databaseId: string) => {
      await fetchApi(`/api/agent-context/storage/${encodeURIComponent(databaseId)}`, {
        method: "DELETE", body: JSON.stringify({ expected }),
      });
    },
    list: (signal: AbortSignal) => fetchJson<ContextList>("/api/agent-context", { signal, cache: "no-store" }),
    create: (expected: ContextOwner, entry: ContextInstruction) => fetchJson<ContextEntry>("/api/agent-context", {
      method: "POST", body: JSON.stringify({ expected, entry }),
    }),
    replace: (expected: ContextOwner, { id, revision }: ContextEntry, entry: ContextInstruction) =>
      fetchJson<ContextEntry>(`/api/agent-context/${encodeURIComponent(id)}`, {
        method: "PUT", body: JSON.stringify({ expected, revision, entry }),
      }),
    remove: async (expected: ContextOwner, { id, revision }: ContextEntry) => {
      await fetchApi(`/api/agent-context/${encodeURIComponent(id)}`, {
        method: "DELETE", body: JSON.stringify({ expected, revision }),
      });
    },
    team: {
      storage: (signal: AbortSignal) => fetchJson<TeamContextStorage>("/api/agent-context/team/storage", { signal, cache: "no-store" }),
      attach: async (expected: TeamContextExpected, rootId: string) => {
        await fetchApi("/api/agent-context/team/storage", { method: "POST", body: JSON.stringify({ expected, rootId }) });
      },
      detach: async (expected: TeamContextExpected, databaseId: string) => {
        await fetchApi(`/api/agent-context/team/storage/${encodeURIComponent(databaseId)}`, {
          method: "DELETE", body: JSON.stringify({ expected }),
        });
      },
      list: (signal: AbortSignal) => fetchJson<TeamContextList>("/api/agent-context/team", { signal, cache: "no-store" }),
      create: (expected: TeamContextExpected, entry: ContextInstruction) => fetchJson<TeamContextEntry>("/api/agent-context/team", {
        method: "POST", body: JSON.stringify({ expected, entry }),
      }),
      replace: (expected: TeamContextExpected, { id, revision }: ContextEntry, entry: ContextInstruction) =>
        fetchJson<TeamContextEntry>(`/api/agent-context/team/${encodeURIComponent(id)}`, {
          method: "PUT", body: JSON.stringify({ expected, revision, entry }),
        }),
      remove: async (expected: TeamContextExpected, { id, revision }: ContextEntry) => {
        await fetchApi(`/api/agent-context/team/${encodeURIComponent(id)}`, {
          method: "DELETE", body: JSON.stringify({ expected, revision }),
        });
      },
      policy: (expected: TeamContextExpected, policyRevision: string, mode: TeamContextMode) =>
        fetchJson<TeamContextStorage>("/api/agent-context/team/policy", {
          method: "PUT", body: JSON.stringify({ expected, policyRevision, mode }),
        }),
    },
  },
  issues: {
    links: (board: string, id: string, signal?: AbortSignal) =>
      fetchJson<TicketLinks>(boardPath(board, "/issues/" + encodeURIComponent(id) + "/linked-tickets"), { signal }),
    cardLinks: (board: string, ids: string[], signal?: AbortSignal) =>
      fetchJson<TicketLinks[]>(boardPath(board, "/linked-tickets?ids=" + encodeURIComponent(ids.join(","))), { signal }),
    saveLinks: (board: string, id: string, delta: TicketLinkDelta, key: string) =>
      fetchJson<{ issueId: string }>(boardPath(board, "/issues/" + encodeURIComponent(id) + "/linked-tickets"), issueWrite("POST", delta, key)),
    backlinks: (db: string, id: string, cursor?: string, signal?: AbortSignal) =>
      fetchJson<BoardBacklinks>(ticketPath(db, id) + "/board-issues" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""), { signal }),
    directory: (archived: boolean, signal?: AbortSignal) =>
      fetchJson<IssueDirectory>(`/api/issue-databases?archived=${archived}`, { signal }),
    create: (input: CreateIssueDatabaseInput, key: string) =>
      fetchJson<IssueDatabase>("/api/issue-databases", issueWrite("POST", input, key)),
    get: (db: string, signal?: AbortSignal) => fetchJson<IssueDatabase>(databasePath(db), { signal }),
    change: (db: string, input: UpdateIssueDatabaseInput, key: string) =>
      fetchJson<IssueDatabase>(databasePath(db), issueWrite("PATCH", input, key)),
    archiveDatabase: (db: string, archive: boolean, expectedSettingsRev: string, key: string) =>
      fetchJson<IssueDatabase>(databasePath(db) + (archive ? "/archive" : "/restore"), issueWrite("POST", { expectedSettingsRev }, key)),
    deleteDatabase: (db: string, expectedSettingsRev: string, key: string) =>
      fetchJson<{ id: string }>(databasePath(db), issueWrite("DELETE", { expectedSettingsRev }, key)),
    states: (db: string, input: ReplaceTicketStates, key: string) =>
      fetchJson<TicketLayout>(databasePath(db) + "/states", issueWrite("PUT", input, key)),
    layout: (db: string, signal?: AbortSignal) => fetchJson<TicketLayout>(databasePath(db) + "/layout", { signal }),
    tickets: (db: string, query: TicketQuery, signal?: AbortSignal) => {
      const params = new URLSearchParams();
      for (const [name, value] of Object.entries(query)) {
        if (value != null && String(value)) params.set(name, String(value));
      }
      return fetchJson<TicketPage>(databasePath(db) + "/tickets?" + params, { signal });
    },
    createTicket: (db: string, input: CreateTicketInput, key: string) =>
      fetchJson<Ticket>(databasePath(db) + "/tickets", issueWrite("POST", input, key)),
    ticket: (db: string, id: string, signal?: AbortSignal) => fetchJson<Ticket>(ticketPath(db, id), { signal }),
    edit: (db: string, id: string, input: EditTicketInput, key: string) =>
      fetchJson<Ticket>(ticketPath(db, id), issueWrite("PATCH", input, key)),
    archive: (db: string, id: string, archive: boolean, expectedArchiveRev: string, key: string) =>
      fetchJson<Ticket>(ticketPath(db, id) + (archive ? "/archive" : "/restore"), issueWrite("POST", { expectedArchiveRev }, key)),
    events: (db: string, id: string, cursor?: string, signal?: AbortSignal) =>
      fetchJson<TicketEventPage>(ticketPath(db, id) + "/activity" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""), { signal }),
    propose: (db: string, id: string, titles: string[], key: string) =>
      fetchJson<{ proposalId: string }>(ticketPath(db, id) + "/suggestions", issueWrite("POST", { titles }, key)),
    accept: (db: string, id: string, proposal: string, input: AcceptSuggestions, key: string) =>
      fetchJson<{ children: Record<string, string> }>(ticketPath(db, id) + "/suggestions/" + encodeURIComponent(proposal) + "/accept", issueWrite("POST", input, key)),
    comment: (db: string, id: string, body: string, key: string) =>
      fetchJson<{ id: string }>(ticketPath(db, id) + "/comments", issueWrite("POST", { body }, key)),
    changeComment: (db: string, id: string, comment: string, expectedBodyRev: string, body: string | null, key: string) =>
      fetchJson<{ id: string }>(ticketPath(db, id) + "/comments/" + encodeURIComponent(comment) + (body === null ? "/redact" : ""),
        body === null ? issueWrite("POST", { expectedBodyRev }, key) : issueWrite("PATCH", { expectedBodyRev, body }, key)),
  },
  /** The optional GitHub integration's connected accounts
   *  (docs/design/board-github.md § G1 contract). */
  github: {
    accounts: (cursor: string | null, signal?: AbortSignal) =>
      fetchJson<GitHubAccountPage>(`/api/integrations/github/accounts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { signal }),
    account: (accountId: string, signal?: AbortSignal) =>
      fetchJson<GitHubAccount>(`/api/integrations/github/accounts/${encodeURIComponent(accountId)}`, { signal }),
    check: (accountId: string) =>
      fetchJson<GitHubAccount>(`/api/integrations/github/accounts/${encodeURIComponent(accountId)}/check`, { method: "POST" }),
    repositories: (accountId: string, page: number, signal?: AbortSignal) =>
      fetchJson<GitHubRepositoryPage>(`/api/integrations/github/accounts/${encodeURIComponent(accountId)}/repositories?page=${page}`, { signal }),
    disconnect: async (accountId: string) => {
      await fetchApi(`/api/integrations/github/accounts/${encodeURIComponent(accountId)}`, { method: "DELETE" });
    },
    connect: (request: GitHubConnectRequest) =>
      fetchJson<GitHubConnectStart>("/api/integrations/github/connect", { method: "POST", body: JSON.stringify(request) }),
    flow: (flowId: string, signal?: AbortSignal) =>
      fetchJson<GitHubConnectFlow>(`/api/integrations/github/connect/${encodeURIComponent(flowId)}`, { signal }),
  },
  boards: {
    list: (params: { cursor?: string | null; archived?: boolean } = {}, signal?: AbortSignal) => {
      const search = new URLSearchParams();
      if (params.cursor) search.set("cursor", params.cursor);
      if (params.archived) search.set("archived", "true");
      const text = search.toString();
      return fetchJson<BoardPage>(`/api/boards${text ? `?${text}` : ""}`, { signal });
    },
    get: (boardId: string, signal?: AbortSignal) => fetchJson<Board>(boardPath(boardId), { signal }),
    create: (input: CreateBoardRequest, requestKey: string) =>
      fetchJson<Board>("/api/boards", { method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(input) }),
    /** Archive or restore a board (managers). */
    setArchived: (boardId: string, archived: boolean, expectedSettingsRev: string, requestKey: string) =>
      fetchJson<Board>(boardPath(boardId, archived ? "/archive" : "/restore"), { method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify({ expectedSettingsRev }) }),
    /** Delete an archived board (managers, docs/design/board-deletion.md). */
    remove: (boardId: string, expectedSettingsRev: string, requestKey: string) =>
      fetchJson<{ id: string }>(boardPath(boardId), { method: "DELETE", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify({ expectedSettingsRev }) }),
    /** The board's states in board order and its default view
     *  (docs/design/board-custom-states.md § API). */
    layout: (boardId: string, signal?: AbortSignal) => fetchJson<BoardLayout>(boardPath(boardId, "/layout"), { signal }),
    /** Managers: replaces the board's states in one change; answers the new layout. */
    replaceStates: (boardId: string, input: ReplaceBoardStatesRequest, requestKey: string) =>
      fetchJson<BoardLayout>(boardPath(boardId, "/states"), { method: "PUT", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(input) }),
    /** Managers: sets the board's default view; answers the new layout. */
    setDefaultView: (boardId: string, input: SetBoardDefaultViewRequest, requestKey: string) =>
      fetchJson<BoardLayout>(boardPath(boardId, "/default-view"), { method: "PUT", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(input) }),
    issues: (boardId: string, query: BoardIssueQuery, signal?: AbortSignal) =>
      fetchJson<BoardIssuePage>(boardPath(boardId, `/issues${boardIssueSearch(query)}`), { signal }),
    createIssue: (boardId: string, input: CreateBoardIssueRequest, requestKey: string) =>
      fetchJson<BoardIssue>(boardPath(boardId, "/issues"), { method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(input) }),
    moveIssue: (boardId: string, issueId: string, input: MoveBoardIssueRequest, requestKey: string) =>
      fetchJson<BoardIssue>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/move`), { method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(input) }),
    issue: (boardId: string, issueId: string, signal?: AbortSignal) =>
      fetchJson<BoardIssue>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}`), { signal }),
    patchIssue: (boardId: string, issueId: string, input: PatchBoardIssueRequest, requestKey: string) =>
      fetchJson<BoardIssue>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}`), { method: "PATCH", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(input) }),
    setIssueArchived: (boardId: string, issueId: string, archived: boolean, expectedArchiveRev: string, requestKey: string) =>
      fetchJson<BoardIssue>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/${archived ? "archive" : "restore"}`), { method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify({ expectedArchiveRev }) }),
    /** A board's GitHub imports (board-github.md § G2 contract). */
    githubBindings: (boardId: string, signal?: AbortSignal) =>
      fetchJson<GitHubBindingList>(boardPath(boardId, "/github/bindings"), { signal }),
    githubBinding: (boardId: string, bindingId: string, signal?: AbortSignal) =>
      fetchJson<GitHubBinding>(boardPath(boardId, `/github/bindings/${encodeURIComponent(bindingId)}`), { signal }),
    githubImportPreview: (boardId: string, request: GitHubImportPreviewRequest, signal?: AbortSignal) =>
      fetchJson<GitHubImportPreview>(boardPath(boardId, "/github/import-preview"), { method: "POST", body: JSON.stringify(request), signal }),
    githubImportStart: (boardId: string, request: GitHubImportStartRequest, requestKey: string) =>
      fetchJson<GitHubImportStart>(boardPath(boardId, "/github/imports"), { method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(request) }),
    /** G3c: Pause sync and Resume a continuous binding. */
    githubSyncControl: (boardId: string, bindingId: string, action: "pause" | "resume", requestKey: string) =>
      fetchJson<GitHubBinding>(boardPath(boardId, `/github/bindings/${encodeURIComponent(bindingId)}/${action}`), { method: "POST", headers: { "Idempotency-Key": requestKey } }),
    githubUnlink: async (boardId: string, bindingId: string, copies: GitHubUnlinkCopies, requestKey: string) => {
      await fetchApi(boardPath(boardId, `/github/bindings/${encodeURIComponent(bindingId)}?copies=${copies}`), { method: "DELETE", headers: { "Idempotency-Key": requestKey } });
    },
    /** A board issue's linked pull requests (board-work-tracking.md § 3.10, PRLINK L2). */
    issuePullRequests: (boardId: string, issueId: string, signal?: AbortSignal) =>
      fetchJson<BoardIssuePullRequestList>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/pull-requests`), { signal }),
    hidePullRequest: (boardId: string, prId: string, requestKey: string) =>
      fetchJson<BoardPullRequestHideResult>(boardPath(boardId, `/pull-requests/${encodeURIComponent(prId)}/hide`), { method: "POST", headers: { "Idempotency-Key": requestKey } }),
    comments: (boardId: string, issueId: string, cursor: string | null, signal?: AbortSignal) =>
      fetchJson<BoardCommentPage>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`), { signal }),
    createComment: (boardId: string, issueId: string, body: string, requestKey: string, intent: BoardCommentIntent = "comment") =>
      fetchJson<BoardComment>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/comments`), {
        method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(intent === "question" ? { body, intent } : { body }),
      }),
    /** Uploads one image (multipart) with its content digest; the server
     *  re-encodes it without metadata (docs/design/board-assets.md). */
    uploadAsset: async (boardId: string, issueId: string, file: Blob, name: string, sha256: string, requestKey: string, signal?: AbortSignal): Promise<BoardAsset> => {
      const form = new FormData();
      form.append("file", file, name);
      const res = await fetch(`${BASE_URL}${boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/assets`)}`, {
        method: "POST", credentials: "include", body: form, signal,
        headers: { "Idempotency-Key": requestKey, "Board-Image-Sha256": sha256 },
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: res.statusText }));
        const retryAfter = Number(res.headers.get("retry-after"));
        throw new ApiError(error.error || res.statusText, error.code ?? null, res.status, error.conflict, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null);
      }
      return res.json() as Promise<BoardAsset>;
    },
    /** The bounded upload-status read. */
    assetStatus: (boardId: string, issueId: string, assetId: string, signal?: AbortSignal) =>
      fetchJson<BoardAssetStatus>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/assets/${encodeURIComponent(assetId)}`), { signal }),
    /** An image's content address, authorized on every request (never a
     *  public or presigned URL). */
    assetContentUrl: (boardId: string, issueId: string, assetId: string) =>
      `${BASE_URL}${boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/assets/${encodeURIComponent(assetId)}/content`)}`,
    /** Mark answered: clears the issue's open question only while it is
     *  still `commentId` (409 BOARD_QUESTION_CHANGED for a newer one). */
    answerQuestion: (boardId: string, issueId: string, commentId: string, requestKey: string) =>
      fetchJson<BoardIssue>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/questions/${encodeURIComponent(commentId)}/answer`), {
        method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify({}),
      }),
    editComment: (boardId: string, issueId: string, commentId: string, body: string, expectedBodyRev: string, requestKey: string) =>
      fetchJson<BoardComment>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/comments/${encodeURIComponent(commentId)}`), { method: "PATCH", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify({ body, expectedBodyRev }) }),
    redactComment: (boardId: string, issueId: string, commentId: string, expectedBodyRev: string, requestKey: string) =>
      fetchJson<BoardComment>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/comments/${encodeURIComponent(commentId)}/redact`), { method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify({ expectedBodyRev }) }),
    issueActivity: (boardId: string, issueId: string, cursor: string | null, signal?: AbortSignal) =>
      fetchJson<BoardActivityPage>(boardPath(boardId, `/issues/${encodeURIComponent(issueId)}/activity${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`), { signal }),
    assignees: (boardId: string, params: { q?: string; cursor?: string | null } = {}, signal?: AbortSignal) => {
      const search = new URLSearchParams();
      if (params.q) search.set("q", params.q);
      if (params.cursor) search.set("cursor", params.cursor);
      const text = search.toString();
      return fetchJson<BoardAssigneePage>(boardPath(boardId, `/assignees${text ? `?${text}` : ""}`), { signal });
    },
    /** The board-wide activity feed, newest first (W2). */
    activity: (boardId: string, params: { origin?: BoardFeedItem["origin"]; cursor?: string | null } = {}, signal?: AbortSignal) => {
      const search = new URLSearchParams();
      if (params.origin) search.set("origin", params.origin);
      if (params.cursor) search.set("cursor", params.cursor);
      const text = search.toString();
      return fetchJson<BoardFeedPage>(boardPath(boardId, `/activity${text ? `?${text}` : ""}`), { signal });
    },
    /** Work counts for the base filters, each group failing alone (W2). */
    workSummary: (boardId: string, query: BoardIssueQuery, signal?: AbortSignal) =>
      fetchJson<BoardWorkSummary>(boardPath(boardId, `/work-summary${boardIssueSearch({ ...query, sort: undefined, cursor: undefined, lastWorkedVia: undefined, awaitingInput: undefined, prRollup: undefined })}`), { signal }),
    /** Copy into Board's review: parses one readable Kanban note. */
    noteCopyPreview: (input: NoteCopyPreviewRequest, signal?: AbortSignal) =>
      fetchJson<NoteCopyPreview>("/api/boards/note-copy/preview", { method: "POST", body: JSON.stringify(input), signal }),
    /** Copies the reviewed cards; the note itself never changes. */
    noteCopy: (boardId: string, input: NoteCopyRequest, requestKey: string) =>
      fetchJson<NoteCopyResult>(boardPath(boardId, "/note-copy"), { method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify(input) }),
  },
  actionApprovals: {
    // Root-only same-origin evidence survives the private approval document.
    progress: (signal?: AbortSignal) => tokenRead("/api/account/api-token-reauth", projectTokenProgress, signal, true),
    list: (signal?: AbortSignal): Promise<ApiTokenActionApprovalListDto> => tokenRead("/api/account/action-proofs", value => {
      if (!record(value) || !exactKeys(value, ["items"]) || !Array.isArray(value.items) || value.items.length > 50) throw tokenReadError();
      const items = value.items.map(projectActionApproval);
      if (new Set(items.map(item => item.id)).size !== items.length || items.some(item => !["pending", "approving", "approved"].includes(item.state))) throw tokenReadError();
      return { items };
    }, signal, true),
    get: async (id: string, signal?: AbortSignal) => tokenRead(actionPath(id), value => projectActionDetail(value, id), signal, true),
    start: async (id: string, signal?: AbortSignal): Promise<ApiTokenActionReviewDto> => tokenWrite(`${actionPath(id)}/reauth`, "POST", {}, 201, value => {
      const progress = projectTokenProgress(value);
      if (!("purpose" in progress) || progress.actionRequestId !== id) throw tokenReadError();
      return progress;
    }, signal),
    approve: async (id: string, signal?: AbortSignal) => tokenWrite(`${actionPath(id)}/approve`, "POST", {}, 200, value => projectActionStatus(value, id), signal),
    deny: async (id: string, revokeToken: boolean, signal?: AbortSignal) => {
      if (typeof revokeToken !== "boolean") throw tokenReadError(400, "API_TOKEN_INVALID_INPUT");
      return tokenWrite(`${actionPath(id)}/deny`, "POST", { revokeToken }, 200, value => projectActionStatus(value, id), signal);
    },
  },
  apiTokens: {
    start: (input: ApiTokenStartInput, signal?: AbortSignal) => tokenWrite("/api/account/api-token-reauth", "POST",
      { organizationId: input.organizationId, name: input.name, scopes: [...input.scopes], ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }) }, 201, projectTokenReview, signal),
    progress: (signal?: AbortSignal) => tokenRead("/api/account/api-token-reauth", projectTokenProgress, signal),
    review: (signal?: AbortSignal) => tokenRead("/api/account/api-token-reauth", projectTokenReview, signal),
    cancel: (input: ApiTokenCancelInput, signal?: AbortSignal): Promise<void> => tokenWrite("/api/account/api-token-reauth/cancel", "POST", { intentId: input.intentId }, 204, null, signal),
    create: (input: ApiTokenCreateInput, signal?: AbortSignal): Promise<ApiTokenCreateDto> => tokenWrite("/api/account/api-tokens", "POST",
      { intentId: input.intentId, name: input.name, scopes: [...input.scopes], expiresAt: input.expiresAt }, 201, value => {
        if (!record(value) || typeof value.token !== "string" || !/^fst_pat_v1_[A-Za-z0-9_-]{21}[AQgw]\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value.token)) throw tokenReadError();
        const metadata = projectApiToken(value.metadata);
        if (value.token.slice(11, 33) !== metadata.id) throw tokenReadError();
        return { token: value.token, metadata };
      }, signal),
    rename: (id: string, name: string, signal?: AbortSignal): Promise<ApiTokenMetadataDto> => {
      if (!publicTokenId(id)) return Promise.reject(tokenReadError(400, "API_TOKEN_INVALID_INPUT"));
      return tokenWrite(`/api/account/api-tokens/${encodeURIComponent(id)}`, "PATCH", { name }, 200, projectApiToken, signal);
    },
    revoke: (id: string, signal?: AbortSignal): Promise<void> => {
      if (!publicTokenId(id)) return Promise.reject(tokenReadError(400, "API_TOKEN_INVALID_INPUT"));
      return tokenWrite(`/api/account/api-tokens/${encodeURIComponent(id)}`, "DELETE", undefined, 204, null, signal);
    },
    password: (email: string, password: string, signal?: AbortSignal) => tokenAuth(() => authClient.signIn.email({ email, password, fetchOptions: tokenAuthOptions(signal) })),
    google: (accountId: string, signal?: AbortSignal) => identifier(accountId)
      ? tokenAuth(() => authClient.signIn.social({ provider: "google", disableRedirect: true, fetchOptions: tokenAuthOptions(signal, accountId) }), true)
      : Promise.reject(tokenAuthFailure(null)),
    totp: (code: string, signal?: AbortSignal) => tokenAuth(() => authClient.twoFactor.verifyTotp({ code, fetchOptions: tokenAuthOptions(signal) })),
    backup: (code: string, signal?: AbortSignal) => tokenAuth(() => authClient.twoFactor.verifyBackupCode({ code, fetchOptions: tokenAuthOptions(signal) })),
    methods: (signal?: AbortSignal) => tokenRead("/api/auth/config", value => {
      if (!record(value) || typeof value.authEnabled !== "boolean" || typeof value.googleAuthEnabled !== "boolean") throw tokenReadError();
      return { authEnabled: value.authEnabled, googleAuthEnabled: value.googleAuthEnabled };
    }, signal),
    accounts: (signal?: AbortSignal): Promise<ApiTokenLinkedAccount[]> => tokenRead("/api/auth/list-accounts", value => {
      if (!Array.isArray(value)) throw tokenReadError();
      const ids = new Set<string>();
      return value.map((row): ApiTokenLinkedAccount => {
        if (!record(row) || !identifier(row.id) || !identifier(row.providerId) || ids.has(row.id)) throw tokenReadError();
        ids.add(row.id);
        // Linked row identity and provider only: never cache raw provider account,
        // user, token, credential, OAuth scope or timestamp fields.
        return { id: row.id, providerId: row.providerId };
      });
    }, signal),
    list: (cursor: string | null = null, signal?: AbortSignal, limit = 50): Promise<ApiTokenListDto> => {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor !== null && (typeof cursor !== "string" || !cursor || cursor.length > 8192))) return Promise.reject(tokenReadError(400, "API_TOKEN_INVALID_INPUT"));
      const params = new URLSearchParams({ limit: String(limit) });
      if (cursor !== null) params.set("cursor", cursor);
      return tokenRead(`/api/account/api-tokens?${params}`, value => {
        if (!record(value) || !Array.isArray(value.items) || value.items.length > limit || !(value.nextCursor === null || (typeof value.nextCursor === "string" && value.nextCursor.length > 0 && value.nextCursor.length <= 8192))) throw tokenReadError();
        return { items: value.items.map(projectApiToken), nextCursor: value.nextCursor };
      }, signal);
    },
    organizations: (signal?: AbortSignal) => tokenRead("/api/auth/organization/list", value => {
      if (!Array.isArray(value)) throw tokenReadError();
      return value.map((row): ApiTokenWorkspaceOption => {
        if (!record(row) || !identifier(row.id) || typeof row.name !== "string" || !row.name.trim() || row.name.length > 1024) throw tokenReadError();
        return { id: row.id, name: row.name };
      });
    }, signal),
    contextMode: (organizationId: string, signal?: AbortSignal): Promise<TeamContextMode | null> => {
      if (!identifier(organizationId)) return Promise.reject(tokenReadError(400, "API_TOKEN_INVALID_INPUT"));
      return tokenRead(`/api/account/api-token-context?${new URLSearchParams({ organizationId })}`, value => {
        if (!record(value) || !(value.mode === null || value.mode === "optional" || value.mode === "required")) throw tokenReadError();
        return value.mode;
      }, signal);
    },
    role: (organizationId: string, signal?: AbortSignal): Promise<OrganizationRole> => {
      if (!identifier(organizationId)) return Promise.reject(tokenReadError(400, "API_TOKEN_INVALID_INPUT"));
      return tokenRead(`/api/auth/organization/get-active-member-role?${new URLSearchParams({ organizationId })}`, value => {
        if (!record(value) || !["viewer", "editor", "admin", "owner"].includes(value.role as string)) throw tokenReadError();
        return value.role as OrganizationRole;
      }, signal);
    },
    config: (signal?: AbortSignal) => tokenRead("/api/auth/config", value => {
      if (!record(value) || typeof value.authEnabled !== "boolean") throw tokenReadError();
      return { authEnabled: value.authEnabled };
    }, signal),
  },
  auth: {
    config: () => fetchJson<AuthConfig>("/api/auth/config"),
  },
  passwordReset: {
    /** J/5 password reset with the explicit "Revoke all API tokens" choice
     *  (docs/design/api-token-password-reset-recovery.md). The backend
     *  answers only after one transaction committed the new password and,
     *  when selected, the revocation. Errors carry Better Auth's code. */
    recover: async (body: PasswordResetRecoveryRequest): Promise<Pick<PasswordResetRecoveryResponse, "apiTokensRevoked">> => {
      const res = await fetch(`${BASE_URL}/api/auth${PASSWORD_RESET_RECOVERY_PATH}`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: body.token, newPassword: body.newPassword, revokeAllApiTokens: body.revokeAllApiTokens } satisfies PasswordResetRecoveryRequest),
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const message = record(data) && typeof data.message === "string" ? data.message
          : record(data) && typeof data.error === "string" ? data.error : "Failed to reset password";
        throw new ApiError(message, record(data) && typeof data.code === "string" ? data.code : null, res.status);
      }
      if (!record(data) || data.status !== true || typeof data.apiTokensRevoked !== "boolean") {
        throw new ApiError("Unexpected password reset response", null, res.status);
      }
      return { apiTokensRevoked: data.apiTokensRevoked };
    },
  },
  setup: {
    status: () => fetchJson<{ needsSetup: boolean }>("/api/setup/status"),
    create: (body: { organizationName: string; username: string; password: string; email: string; setupToken: string }) =>
      fetchJson<{ user: unknown; organization: OrganizationSummary }>("/api/setup", { method: "POST", body: JSON.stringify(body) }),
    finalize: (body: { organizationName: string; setupToken: string }) =>
      fetchJson<{ user: unknown; organization: OrganizationSummary }>("/api/setup/finalize", { method: "POST", body: JSON.stringify(body) }),
  },
  /** Fetch presentational details for an invitation before the user
   *  accepts. The id is itself a long random UUID delivered to the
   *  invited email, so possession serves as proof of intent — no auth
  *  required. Used by the accept page to show "Join <Workspace>" copy. */
  getInvitation: (id: string) =>
    fetchJson<
      | { error: string }
      | {
          id: string;
          email: string;
          role: string;
          organizationName: string;
          status: "pending" | "accepted" | "rejected" | "canceled" | "expired";
          expiresAt: string | null;
        }
    >(`/api/invitation/${encodeURIComponent(id)}`),
  /** Create the invited account. `token` is the acceptance secret from the
   *  emailed link (SEC-02); the backend answers 403 without it. */
  acceptInvitation: (body: InvitationAcceptRequest) =>
    fetchJson<InvitationAcceptResponse>(INVITATION_ACCEPT_PATH, { method: "POST", body: JSON.stringify(body) }),
  /** OAuth-path acceptance. The user just signed in via Google; this
   *  call validates the live session's email against the invitation
   *  email (strict match) and creates the org membership. Server returns
   *  workspace name + role for the welcome screen. */
  acceptInvitationOAuth: (body: { invitationId: string }) =>
    fetchJson<{ ok: true; organizationName: string; role: string } | { error: string }>("/api/accept-invitation/oauth", { method: "POST", body: JSON.stringify(body) }),
  signup: {
    /** Send an 8-character verification code to `email`. The `name` is stored
     *  alongside the pending user so it survives the wizard's steps. Throws
     *  with a friendly message if the server can't dispatch (e.g. Cloudflare
     *  Worker not configured, or the email already belongs to a real user). */
    sendVerification: (email: string, name: string) =>
      fetchJson<{ ok: true }>("/api/signup/send-verification", {
        method: "POST",
        body: JSON.stringify({ email, name }),
      }),
    /** Check the code. On success returns the one-time signup token that
     *  step 3's signup must present via the X-Signup-Token header. */
    verifyCode: (email: string, code: string) =>
      fetchJson<{ token: string }>("/api/signup/verify-code", {
        method: "POST",
        body: JSON.stringify({ email, code }),
      }),
    createEmailIntent: (body: { email: string; name: string; password: string; signupToken: string }) =>
      fetchJson<{ intentToken: string }>("/api/signup/intent/email", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    getIntent: (intentToken: string) =>
      fetchJson<{
        email: string;
        name: string;
        provider: "email" | "google";
        plan: "individual" | "team" | null;
        status: string;
      }>(`/api/signup/intent/${encodeURIComponent(intentToken)}`),
    complete: (body: { sessionId: string; intentToken: string }) =>
      fetchJson<{
        ok: true;
        email: string;
        name: string;
        plan: "individual" | "team" | null;
        /** Signup finished but no session was issued for this
         *  (pre-existing) account — send the user to /login. */
        requiresLogin?: boolean;
      }>("/api/signup/complete", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    /** Call Better Auth's /api/auth/sign-up/email directly so we can attach
     *  the X-Signup-Token header (Better Auth's SDK doesn't expose per-call
     *  custom headers). Mirrors the SDK's response shape. */
    signUp: async (params: { email: string; password: string; name: string; signupToken: string }) => {
      const res = await fetch(`${BASE_URL}/api/auth/sign-up/email`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Signup-Token": params.signupToken,
        },
        body: JSON.stringify({
          email: params.email,
          password: params.password,
          name: params.name,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: res.statusText }));
        return { error: { message: data.error ?? data.message ?? res.statusText } as { message: string } };
      }
      return { error: null };
    },
  },
  org: {
    list: () =>
      fetchJson<OrganizationSummary[]>("/api/auth/organization/list"),
    getActive: () =>
      fetchJson<ActiveOrganization | null>("/api/auth/organization/get-full-organization"),
    create: (body: { name: string; slug: string }) =>
      fetchJson<ActiveOrganization>("/api/auth/organization/create", { method: "POST", body: JSON.stringify(body) }),
    update: (body: { organizationId?: string; data: { name?: string; slug?: string; logo?: string | null } }) =>
      fetchJson<OrganizationSummary>("/api/auth/organization/update", { method: "POST", body: JSON.stringify(body) }),
    setActive: (organizationId: string | null) =>
      fetchJson<unknown>("/api/auth/organization/set-active", {
        method: "POST",
        body: JSON.stringify({ organizationId }),
      }),
    listMembers: () =>
      fetchJson<{ members: OrganizationMember[]; total: number; }>("/api/auth/organization/list-members"),
    inviteMember: (body: { email: string; role: Exclude<OrganizationRole, "owner"> }) =>
      fetchJson<OrganizationInvitation>("/api/auth/organization/invite-member", { method: "POST", body: JSON.stringify(body) }),
    listInvitations: () =>
      fetchJson<OrganizationInvitationListItem[]>("/api/auth/organization/list-invitations"),
    cancelInvitation: (invitationId: string) =>
      fetchJson<OrganizationInvitation>("/api/auth/organization/cancel-invitation", {
        method: "POST",
        body: JSON.stringify({ invitationId }),
      }),
    updateMemberRole: (body: { memberId: string; role: Exclude<OrganizationRole, "owner"> | "owner" }) =>
      fetchJson<OrganizationMember>("/api/auth/organization/update-member-role", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    removeMember: (memberIdOrEmail: string) =>
      fetchJson<{ member: OrganizationMember }>("/api/auth/organization/remove-member", {
        method: "POST",
        body: JSON.stringify({ memberIdOrEmail }),
      }),
    transferOwnership: (memberId: string, password: string) =>
      fetchJson<{ ok: true }>("/api/organization/transfer-ownership", {
        method: "POST",
        body: JSON.stringify({ memberId, password }),
      }),
    getPlan: () =>
      fetchJson<{ plan: "individual" | "team" }>("/api/organization/plan"),
    setPlan: (plan: "individual" | "team") =>
      fetchJson<{ ok: true; plan: "individual" | "team" }>("/api/organization/plan", {
        method: "PUT",
        body: JSON.stringify({ plan }),
      }),
  },
  stripe: {
    /** Whether the backend has STRIPE_SECRET_KEY + both price IDs set.
     *  When false, the signup wizard skips the payment step entirely and
     *  /organization hides the billing card. */
    config: () =>
      fetchJson<{ enabled: boolean }>("/api/stripe/config"),
    /** Start a Stripe Checkout Session (ui_mode: "elements") for the
     *  active org + selected plan. Returns its `client_secret`, which the
     *  signup wizard feeds into `<CheckoutElementsProvider>` from
     *  `@stripe/react-stripe-js/checkout`. Requires an authenticated
     *  session — call AFTER api.signup.signUp() so the backend can resolve
     *  the org from the session and create/reuse a Stripe customer for it. */
    checkoutSession: (body: { plan: "individual" | "team" }) =>
      fetchJson<{ clientSecret: string }>("/api/stripe/checkout-session", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    /** Anonymous (no-auth) variant for the signup wizard's step 4. The
     *  Better Auth account does NOT exist yet — payment must succeed
     *  before account/session creation. The intent token proves either
     *  email-code verification or Google identity proof. */
    checkoutSessionForSignup: (body: {
      intentToken: string;
      plan: "individual" | "team";
    }) =>
      fetchJson<{ clientSecret: string; sessionId: string }>("/api/stripe/checkout-session-signup", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    /** Second leg of the new-signup payment flow: links the paid
     *  anonymous Checkout Session to the freshly-created org. Auth
     *  required — called AFTER api.signup.signUp() so the session
     *  cookie identifies the just-auto-provisioned org. */
    attachSignupSession: (body: { sessionId: string }) =>
      fetchJson<{ ok: true }>("/api/stripe/attach-signup-session", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    /** Current subscription snapshot for the active org. Used by the
     *  organization page billing card. Restricted to owners/admins on the
     *  backend; the response intentionally omits raw Stripe customer /
     *  subscription identifiers (low-sensitivity but useful for pretexts). */
    subscription: () =>
      fetchJson<StripeSubscriptionResponse>("/api/stripe/subscription"),
    /** Swap the active subscription's plan tier in place. Downgrade is
     *  rejected by the backend with 409 if `memberCount > 1`. */
    changePlan: (body: BillingPlanInput) =>
      fetchJson<BillingPlanChangeResult>("/api/stripe/change-plan", {
        method: "POST",
        body: JSON.stringify(body),
      })
        .then((res) => {
          // Same origin check `portalSession` applies — this response carries
          // a Portal URL the caller navigates to, so it needs the identical
          // guard rather than trusting that the backend's
          // `assertStripePortalUrl` ran.
          if (res.ok === false) assertStripePortalUrl(res.portalUrl);
          return res;
        }),
    cancelScheduledDowngrade: () =>
      fetchJson<CancelDowngradeResult>("/api/stripe/cancel-scheduled-downgrade", { method: "POST" }),
    /** A true checkout hint can follow a provider update whose local mirror
     * failed. Preserve the result for deliberate reconciliation; never
     * automatically repeat the mutation or initiate Checkout from this hint. */
    reactivateSubscription: () =>
      fetchJson<ReactivateSubscriptionResult>("/api/stripe/reactivate-subscription", { method: "POST" }),
    /** One-click in-app cancel. Flips Stripe's `cancel_at_period_end: true`;
     *  the customer keeps access through `currentPeriodEnd` and the
     *  webhook-driven refund logic runs in the background. */
    cancelSubscription: () =>
      fetchJson<CancelSubscriptionResult>("/api/stripe/cancel-subscription", { method: "POST" }),
    /** Recent invoices for the active org's Stripe customer. Each entry
     *  includes a Stripe-hosted invoice URL the user can click through to
     *  see line items, refunds, and download a PDF. */
    transactions: () =>
      fetchJson<
        | { enabled: false }
        | {
            enabled: true;
            transactions: Array<{
              id: string;
              date: string;
              amountPaid: number;
              amountRefunded: number;
              currency: string;
              status: string;
              description: string;
              hostedInvoiceUrl: string | null;
              invoicePdfUrl: string | null;
            }>;
          }
      >("/api/stripe/transactions"),
    /** Open a Stripe Customer Portal session and return its URL — caller
     *  navigates to it. Defense-in-depth: only return the URL if it's
     *  actually a Stripe-hosted Portal address. Stripe owns the response,
     *  but a misconfigured backend or a future server bug shouldn't be
     *  able to turn this endpoint into an open redirect. */
    portalSession: () =>
      fetchJson<{ url: string }>("/api/stripe/portal-session", { method: "POST" })
        .then((body) => {
          assertStripePortalUrl(body.url);
          return body;
        }),
  },
  roots: {
    list: () =>
      fetchJson<StorageRoot[]>("/api/roots"),
    bootstrap: () =>
      fetchJson<{ canManage: boolean; roots: StorageRoot[] }>("/api/roots/bootstrap"),
    create: (body: CreateRootBody) =>
      fetchJson<StorageRoot>("/api/roots", { method: "POST", body: JSON.stringify(body) }),
    delete: (id: string) =>
      fetchJson<{ ok: true }>(`/api/roots/${encodeURIComponent(id)}`, { method: "DELETE" }),
    /** Flip a root's read-access policy. "restricted" turns on
     *  ACL gating; "open" is the legacy org-wide-reads mode. */
    updateReadMode: (id: string, readMode: "open" | "restricted") =>
      fetchJson<{ ok: true; readMode: "open" | "restricted" }>(`/api/roots/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ readMode }),
      }),
    /** Read current bucket versioning state. `supported: false` means
     *  the root is agent-backed OR the provider's S3 API rejects
     *  versioning calls (notably Cloudflare R2, which doesn't implement
     *  bucket versioning at all and 501s on PutBucketVersioning). When
     *  unsupported because of provider limits, the backend includes a
     *  `reason` string the UI can render so the admin knows why. */
    getVersioning: (id: string) =>
      fetchJson<{
          supported: boolean;
          status: "Enabled" | "Suspended" | "Disabled";
          reason?: string;
        }>(`/api/roots/${encodeURIComponent(id)}/versioning`),
    /** Enable or suspend bucket versioning. S3 has no real "disable" —
     *  Suspended retains existing version history but stops creating
     *  new versions. */
    setVersioning: (id: string, enabled: boolean) =>
      fetchJson<{ ok: true; status: "Enabled" | "Suspended" }>(`/api/roots/${encodeURIComponent(id)}/versioning`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      }),
    /** Probe the bucket's CORS configuration. Tells the UI whether the
     *  bucket allows the app's origin to issue GET previews. `supported:
     *  false` for agent-backed roots (no CORS concept). `configured:
     *  false` means there are no CORS rules at all on the bucket;
     *  `matchesAppOrigin: false` means rules exist but none cover this
     *  app's origin + GET. `reason` is present when the bucket-level
     *  probe failed AND any object-level fallback didn't give a clean
     *  answer either. `source` reports which probe answered: `bucket`
     *  is the GetBucketCors path (full rule visibility), `object` is
     *  the fallback OPTIONS preflight (browser-truth but only sees the
     *  Allow-Origin header). */
    getCors: (id: string) =>
      fetchJson<{
          supported: boolean;
          configured?: boolean;
          matchesAppOrigin?: boolean;
          expectedOrigin: string;
          configuredOrigins?: string[];
          matchedRuleId?: string | null;
          source?: "bucket" | "object";
          reason?: string;
        }>(`/api/roots/${encodeURIComponent(id)}/cors`),
  },
  agents: {
    list: () =>
      fetchJson<StorageAgent[]>("/api/agents"),
    /** The tunnel hostname is mandatory (docs/design/agent-tunnel-mandatory.md). */
    create: (body: { name: string; tunnelHostname: string }) =>
      fetchJson<{
          id: string;
          enrollToken: string;
          tunnelHostname: string;
          tunnelKey: string;
        }>("/api/agents", { method: "POST", body: JSON.stringify(body) }),
    delete: (id: string) =>
      fetchJson<{ ok: true }>(`/api/agents/${encodeURIComponent(id)}`, { method: "DELETE" }),
    setTunnel: (id: string, body: { action: "enable" | "rotate" | "disable"; hostname?: string }) =>
      fetchJson<{ ok: true; tunnelKey?: string }>(`/api/agents/${encodeURIComponent(id)}/tunnel`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    /** The newest stable build per platform, for the enrollment card's
     *  installers. Owners and admins (FIX-3). */
    installers: () =>
      fetchJson<AgentInstallerRelease[]>("/api/agents/installers"),
  },
  groups: {
    list: () =>
      fetchJson<Group[]>("/api/groups"),
    create: (name: string) =>
      fetchJson<GroupCreated>("/api/groups", { method: "POST", body: JSON.stringify({ name }) }),
    delete: (id: string) =>
      fetchJson<{ ok: true }>(`/api/groups/${encodeURIComponent(id)}`, { method: "DELETE" }),
    listMembers: (id: string) =>
      fetchJson<GroupMember[]>(`/api/groups/${encodeURIComponent(id)}/members`),
    addMember: (id: string, userId: string) =>
      fetchJson<{ ok: true }>(`/api/groups/${encodeURIComponent(id)}/members`, {
        method: "POST",
        body: JSON.stringify({ userId }),
      }),
    removeMember: (id: string, userId: string) =>
      fetchJson<{ ok: true }>(`/api/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" }),
    listAcls: (id: string) =>
      fetchJson<GroupAcl[]>(`/api/groups/${encodeURIComponent(id)}/acl`),
    /** Grant the group READ access to `path` ("" = whole root). Grants
     *  never confer write access — that comes from the member's org role. */
    setAcl: (id: string, rootId: string, path: string = "") =>
      fetchJson<{ ok: true }>(`/api/groups/${encodeURIComponent(id)}/acl`, {
        method: "PUT",
        body: JSON.stringify({ rootId, path }),
      }),
    removeAcl: (id: string, rootId: string, path: string = "") =>
      fetchJson<{ ok: true }>(`/api/groups/${encodeURIComponent(id)}/acl`, {
        method: "DELETE",
        body: JSON.stringify({ rootId, path }),
      }),
  },
  admin: {
    listUsers: (filter: AdminUserFilter, page: number, signal: AbortSignal) =>
      fetchJson<AdminUserPage>(`/api/admin/users?filter=${filter}&page=${page}`, { signal, cache: "no-store" }),
    userCounts: (signal: AbortSignal) =>
      fetchJson<AdminUserCounts>("/api/admin/user-counts", { signal, cache: "no-store" }),
  },
  agentReleases: {
    list: () =>
      fetchJson<AgentRelease[]>("/api/agent-releases"),
    // `releaseNotes` is optional on the wire (t.Optional(t.String())) — omit
    // it rather than sending null, which the route rejects with 422.
    create: (body: Omit<AgentRelease, "id" | "publishedAt" | "releaseNotes"> & { releaseNotes?: string }) =>
      fetchJson<AgentRelease>("/api/agent-releases", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    delete: (id: string) =>
      fetchJson<{ ok: true }>(`/api/agent-releases/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },
  files: {
    list: (path: string, sort = "name", order = "asc") =>
      fetchJson<FileEntry[]>(`/api/files?path=${encodeURIComponent(path)}&sort=${sort}&order=${order}`),
    /** `signal` lets React Query abort a page whose query was cancelled. */
    listPage: (path: string, sort = "name", order = "asc", cursor: string | null = null, limit = 200, init: { signal?: AbortSignal } = {}) => {
      const cursorQuery = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
      return fetchJson<DirectoryPage>(
        `/api/files/page?path=${encodeURIComponent(path)}&sort=${sort}&order=${order}&limit=${limit}${cursorQuery}`,
        init.signal ? { signal: init.signal } : {},
      );
    },
    /** `signal` lets a caller (Home's recent-item checks) abort the read. */
    info: (path: string, init: { signal?: AbortSignal } = {}) =>
      fetchJson<FileEntry>(`/api/files/info?path=${encodeURIComponent(path)}`, init.signal ? { signal: init.signal } : {}),
    content: (path: string, opts: { inline?: boolean; signal?: AbortSignal } = {}) => {
      // inline=1 tells the backend to stream the bytes itself instead of
      // 302-redirecting to a presigned R2/S3 URL. Required by the client-side
      // Office renderers — a credentialed fetch can't follow a redirect to an
      // origin that lacks credentialed-CORS headers.
      const qs = opts.inline ? "&inline=1" : "";
      return fetchApi(`/api/files/content?path=${encodeURIComponent(path)}${qs}`, opts.signal ? { signal: opts.signal } : {});
    },
    /** Absolute /api/files/content URL. Embedded resources must request the
     *  inline stream so credentialed fetches do not follow a redirect to a
     *  cross-origin presigned URL; top-level navigation can use the default
     *  redirect fast path. */
    contentUrl: (path: string, opts: { inline?: boolean } = {}) =>
      `${BASE_URL}/api/files/content?path=${encodeURIComponent(path)}${opts.inline ? "&inline=1" : ""}`,
    preview: (path: string) =>
      fetchJson<{ type: "text" | "image" | "metadata"; content: string | null }>(`/api/files/preview?path=${encodeURIComponent(path)}`),
    /** Server-side conversion of Office docs (pptx, doc, xls, ppt) to a PDF
     *  the browser can render inline. Returns a Response whose body is a PDF
     *  blob; throws "Preview unavailable: <reason>" if LibreOffice isn't
     *  installed on the backend or the conversion fails. */
    previewPdf: (path: string) =>
      fetchApi(`/api/files/preview-pdf?path=${encodeURIComponent(path)}`),
    create: (body: CreateEntryRequest) =>
      fetchJson<FileEntry>("/api/files/create", { method: "POST", body: JSON.stringify(body) }),
    rename: (body: RenameEntryRequest) =>
      fetchJson<FileEntry>("/api/files/rename", { method: "PUT", body: JSON.stringify(body) }),
    move: (body: MoveEntryRequest) =>
      fetchJson<FileEntry>("/api/files/move", { method: "PUT", body: JSON.stringify(body) }),
    copy: (body: { sourcePath: string; targetDir: string }) =>
      fetchJson<FileEntry>("/api/files/copy", { method: "PUT", body: JSON.stringify(body) }),
    delete: (body: { path: string }) =>
      fetchJson<{ ok: true }>("/api/files/delete", { method: "DELETE", body: JSON.stringify(body) }),
    /** Bulk delete. Server processes each path independently and returns
     *  a per-path success flag — partial failures are normal (denied
     *  paths get ok:false, "Forbidden"). Caller should refresh on success
     *  AND re-show errors for the ok:false entries. */
    bulkDelete: (paths: string[]) =>
      fetchJson<{
        results: Array<{ path: string; ok: boolean; error?: string }>;
      }>("/api/files/bulk-delete", {
        method: "POST",
        body: JSON.stringify({ paths }),
      }),
    upload: (targetDir: string, file: File, opts?: { exclusive?: boolean; signal?: AbortSignal }) => {
      const form = new FormData();
      form.append("targetDir", targetDir);
      form.append("file", file);
      if (opts?.exclusive) form.append("exclusive", "true");
      return fetchJson<FileEntry>("/api/files/upload", { method: "POST", body: form, signal: opts?.signal });
    },
    updateText: (path: string, content: string) =>
      fetchJson<FileEntry>("/api/files/text", {
        method: "PUT",
        body: JSON.stringify({ path, content }),
      }),
    /** List every version of a file (newest first). Returns `[]` for
     *  agent-backed paths (versioning not supported) or for buckets that
     *  never had versioning enabled. */
    versions: (path: string) =>
      fetchJson<{
        // `supported: false` means the path's root provider doesn't
        // support native versioning (agent backend). Caller should
        // render the "not available" state without inspecting an
        // error message.
        supported: boolean;
        versions: FileVersion[];
      }>(`/api/files/versions?path=${encodeURIComponent(path)}`),
    /** Restore an old version of a file to the current key. Copies the
     *  old VersionId to a new current version; original stays in history. */
    restore: (path: string, versionId: string) =>
      fetchJson<{ ok: true }>("/api/files/restore", {
        method: "POST",
        body: JSON.stringify({ path, versionId }),
      }),
    /** Undelete: remove the top delete marker, exposing the previous
     *  version as current. */
    undelete: (path: string) =>
      fetchJson<{ ok: true }>("/api/files/undelete", {
        method: "POST",
        body: JSON.stringify({ path }),
      }),
  },
  shares: {
    /** Create a public share link for an R2/S3 file. `expiresInSeconds`
     *  must be one of 3600/86400/604800/2592000/null — null = never. */
    create: (path: string, expiresInSeconds: number | null) =>
      fetchJson<ShareSummary>("/api/shares", {
        method: "POST",
        body: JSON.stringify({ path, expiresInSeconds }),
      }),
    /** Links I created in the active organization — share links and
     *  published pages (`kind` tells them apart) — newest first. Includes
     *  revoked and expired rows. Exempt from the session billing check, so
     *  it answers while a workspace is lapsed
     *  (docs/design/share-revocation-billing-exempt.md). */
    listMine: (signal?: AbortSignal) =>
      fetchJson<{ shares: ShareSummary[] }>("/api/shares", { signal }),
    /** Every link in the active organization, including other and departed
     *  members' links. Session owners and admins only (403 otherwise);
     *  billing-exempt like `listMine`. */
    listOrganization: (signal?: AbortSignal) =>
      fetchJson<{ shares: ShareSummary[] }>("/api/shares?scope=organization", { signal }),
    /** Active (not-revoked, not-expired) links of either kind on a path,
     *  by anyone in the workspace — the Share & publish dialog's list.
     *  Needs write access and is billing-gated. */
    forPath: (path: string, signal?: AbortSignal) =>
      fetchJson<{ shares: ShareSummary[] }>(`/api/shares/for-path?path=${encodeURIComponent(path)}`, { signal }),
    /** Revoke a link of either kind: its creator or a workspace manager may
     *  (404 for anyone else, and for an unknown or already-revoked id).
     *  Billing-exempt like the listings. */
    revoke: (id: string) =>
      fetchJson<{ ok: true }>(`/api/shares/${encodeURIComponent(id)}`, { method: "DELETE" }),
    /** Public token info — used by the /share/[token] page. No auth
     *  required (the token in the URL is the only credential). `size`
     *  is a live HEAD against the share's original root and is `null`
     *  when the object can't be HEAD'd (deleted, root unhealthy, etc.). */
    info: (token: string) =>
      fetchJson<{ filename: string; size: number | null; expiresAt: string | null }>(`/api/share/${encodeURIComponent(token)}/info`),
    /** Absolute download URL for the public page's Download button.
     *  Top-level navigation here so the browser follows the 302 to
     *  R2 without CORS getting involved. */
    downloadUrl: (token: string) =>
      `${BASE_URL}/api/share/${encodeURIComponent(token)}/download`,
  },
  notes: {
    /** Vault-wide markdown link index for the notes workspace. Returns
     *  every `.md` file in the root with its raw outbound wikilinks + tags;
     *  resolution / backlinks / graph are computed client-side. Pass
     *  `forceRefresh` to bypass the server's short-lived cache after a
     *  notes-UI write. */
    graph: (rootId: string, opts: { forceRefresh?: boolean } = {}) => {
      const params = new URLSearchParams({ rootId });
      if (opts.forceRefresh) params.set("forceRefresh", "1");
      return fetchJson<NotesGraphResponse>(`/api/notes/graph?${params}`);
    },
  },
  publish: {
    /** Publish a Markdown note as a public web page. Returns the one-time
     *  secret canonical URL plus the durable pretty URL. */
    create: (path: string, expiresInSeconds: number | null) =>
      fetchJson<PublishedPageCreated>("/api/publish", {
        method: "POST",
        body: JSON.stringify({ path, expiresInSeconds }),
      }),
    /** My published pages (newest first) + my publishing handle + template. */
    listMine: (signal?: AbortSignal) =>
      fetchJson<PublishOwnPages>("/api/publish", { signal }),
    revoke: (id: string) =>
      fetchJson<{ ok: true }>(`/api/publish/${encodeURIComponent(id)}`, { method: "DELETE" }),
    /** My publishing handle (or null) + site-wide template. */
    getProfile: () =>
      fetchJson<PublishProfileResponse>("/api/publish/profile"),
    /** Set/change my publishing handle. 409 if taken, 400 if malformed. */
    setSlug: (slug: string) =>
      fetchJson<PublishProfileResponse>("/api/publish/profile", {
        method: "PUT",
        body: JSON.stringify({ slug }),
      }),
    /** Save or clear my verified custom publishing domain. */
    setCustomDomain: (domain: string | null) =>
      fetchJson<PublishProfileResponse>("/api/publish/domain", {
        method: "PUT",
        body: JSON.stringify({ domain }),
      }),
    /** Re-check the DNS TXT record for my custom publishing domain. */
    verifyCustomDomain: () =>
      fetchJson<PublishProfileResponse>("/api/publish/domain/verify", { method: "POST" }),
    /** Re-check Cloudflare custom-hostname routing/certificate status. */
    refreshCustomDomainRouting: () =>
      fetchJson<PublishProfileResponse>("/api/publish/domain/refresh", { method: "POST" }),
    /** Save my site-wide published-page template. 400 if malformed. */
    setTemplate: (template: PublishTemplate) =>
      fetchJson<PublishProfileResponse>("/api/publish/template", {
        method: "PUT",
        body: JSON.stringify(template),
      }),
    /** Public render payload by canonical token. No auth. */
    content: (token: string) =>
      fetchJson<PublishPageContent>(`/api/publish/${encodeURIComponent(token)}`),
    /** Public render payload by pretty alias. No auth. */
    contentBySlug: (slug: string, note: string) =>
      fetchJson<PublishPageContent>(`/api/publish/by-slug/${encodeURIComponent(slug)}/${encodeURIComponent(note)}`),
    /** Public render payload by verified custom domain. No auth. */
    contentByDomain: (domain: string, note: string) =>
      fetchJson<PublishPageContent>(`/api/publish/by-domain/${encodeURIComponent(domain)}/${encodeURIComponent(note)}`),
    /** Absolute inline-asset URL (token form) for embedding in the rendered
     *  page. `relPath` is the note-relative asset path as authored. */
    assetUrl: (token: string, relPath: string) =>
      `${BASE_URL}/api/publish/${encodeURIComponent(token)}/asset?path=${encodeURIComponent(relPath)}${publishedImageType(relPath) ? "&image=1" : ""}`,
    /** Absolute inline-asset URL (pretty-alias form). */
    assetUrlBySlug: (slug: string, note: string, relPath: string) =>
      `${BASE_URL}/api/publish/by-slug/${encodeURIComponent(slug)}/${encodeURIComponent(note)}/asset?path=${encodeURIComponent(relPath)}${publishedImageType(relPath) ? "&image=1" : ""}`,
    /** Absolute inline-asset URL (verified custom-domain form). */
    assetUrlByDomain: (domain: string, note: string, relPath: string) =>
      `${BASE_URL}/api/publish/by-domain/${encodeURIComponent(domain)}/${encodeURIComponent(note)}/asset?path=${encodeURIComponent(relPath)}${publishedImageType(relPath) ? "&image=1" : ""}`,
  },
  search: {
    /** `signal` lets a ViewModel abort a superseded or abandoned query. */
    query: (q: string, rootId?: string, path?: string, init: { signal?: AbortSignal } = {}) => {
      const params = new URLSearchParams({ q });
      if (rootId) params.set("rootId", rootId);
      if (path) params.set("path", path);
      return fetchJson<SearchResult[]>(`/api/search?${params}`, init.signal ? { signal: init.signal } : {});
    },
    status: () =>
      fetchJson<IndexStatus[]>("/api/search/status"),
    reindex: (rootId: string) =>
      fetchJson<{ ok: true; accepted: true; alreadyRunning: boolean }>("/api/search/reindex", { method: "POST", body: JSON.stringify({ rootId }) }),
  },
  audit: {
    /** List audit-log events for the active org. Owner/admin only — the
     *  endpoint 403s for everyone else. `before` is the cursor for the
     *  next page (oldest event's createdAt from the current page). */
    list: (params: { actor?: string; action?: string; since?: string; before?: string; beforeId?: string; limit?: number }) => {
      const q = new URLSearchParams();
      if (params.actor) q.set("actor", params.actor);
      if (params.action) q.set("action", params.action);
      if (params.since) q.set("since", params.since);
      if (params.before) q.set("before", params.before);
      if (params.beforeId) q.set("beforeId", params.beforeId);
      if (params.limit) q.set("limit", String(params.limit));
      return fetchJson<{ rows: AuditEvent[]; total: number }>(`/api/audit-log?${q.toString()}`);
    },
    getRetention: () =>
      fetchJson<{ retentionDays: number }>("/api/admin/audit-settings"),
    setRetention: (retentionDays: number) =>
      fetchJson<{ retentionDays: number }>("/api/admin/audit-settings", {
        method: "PATCH",
        body: JSON.stringify({ retentionDays }),
      }),
  },
};

// Pure helper re-exported by name. Views may import contentUrl directly;
// check-layer-imports allows only the explicit contentUrl/isStripeHostedUrl
// bindings from this module. Other runtime calls belong in ViewModels.
export const contentUrl = api.files.contentUrl;
