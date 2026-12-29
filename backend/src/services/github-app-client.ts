// Transport adapter for the deployment's one GitHub App
// (docs/design/board-github.md § G1 contract, § G2 contract;
// docs/design/board-work-tracking.md § 3.8a for the pull request reads; its
// GitHub issue reads went with imports, board-github-imports-removed.md). It talks only to the fixed
// origins below, never follows redirects, bounds every request (body
// included), and parses responses with closed validators. Tokens are never
// stored, logged or put in an error. Constructed only at composition roots.
import { createSign } from "node:crypto";
import type { GitHubAppConfig } from "./github-app-config";
import {
  GITHUB_REQUIRED_PERMISSIONS, GitHubProviderError,
  type GitHubAppPort, type GitHubInstallation, type GitHubPermissionLevel, type GitHubPermissionName,
  type GitHubCheckRun, type GitHubCommitStatus, type GitHubCountedPage, type GitHubPullRequestSummary, type GitHubListPage, type GitHubNotModified,
  type GitHubPullRequest, type GitHubRepository, type GitHubRepositoryDetail, type GitHubRepositoryPage, type GitHubReview, type GitHubUserRef, type GitHubValidated,
} from "./board-github-ports";

const WEB_ORIGIN = "https://github.com";
const API_ORIGIN = "https://api.github.com";
const API_VERSION = "2022-11-28";
const USER_AGENT = "filestor-board";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
/** List pages (pull requests, reviews, checks and statuses). */
const MAX_LIST_BODY_BYTES = 16 * 1024 * 1024;
const PER_PAGE = 100;
/** `GET /user/installations` pages read before giving up (1,000 installations). */
const MAX_USER_INSTALLATION_PAGES = 10;
const MAX_REPOSITORY_PAGE = 1_000;
/** Installation tokens live an hour; refresh five minutes early. */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
/** App JWTs: issued 60 s in the past for clock skew, valid 9 minutes, reused for 5. */
const JWT_LIFETIME_S = 540;
const JWT_REUSE_MS = 5 * 60_000;

/** GitHub's field name for each permission the Board integration requests. */
const PERMISSION_FIELDS: Record<GitHubPermissionName, string> = {
  issues: "issues", pullRequests: "pull_requests", checks: "checks", statuses: "statuses", metadata: "metadata",
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const invalid = (): never => { throw new GitHubProviderError("invalid_response"); };
const int = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : invalid());
const str = (v: unknown, max = 512): string => (typeof v === "string" && v.length > 0 && v.length <= max ? v : invalid());
const bool = (v: unknown): boolean => (typeof v === "boolean" ? v : invalid());
const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : invalid());

function parseInstallation(body: unknown): GitHubInstallation {
  if (!isObject(body) || !isObject(body.account)) return invalid();
  const type = body.account.type;
  if (type !== "User" && type !== "Organization") return invalid();
  const selection = body.repository_selection;
  if (selection !== "all" && selection !== "selected") return invalid();
  const granted = isObject(body.permissions) ? body.permissions : invalid();
  const permissions = {} as Record<GitHubPermissionName, GitHubPermissionLevel>;
  for (const name of GITHUB_REQUIRED_PERMISSIONS) {
    const level = granted[PERMISSION_FIELDS[name]];
    permissions[name] = level === "read" || level === "write" ? level : "none";
  }
  const suspended = body.suspended_at;
  if (suspended !== null && suspended !== undefined && typeof suspended !== "string") return invalid();
  return {
    id: int(body.id),
    appId: int(body.app_id),
    account: { id: int(body.account.id), login: str(body.account.login, 100), type },
    repositorySelection: selection,
    permissions,
    suspendedAt: typeof suspended === "string" ? suspended : null,
  };
}

function parseRepository(v: unknown): GitHubRepository {
  if (!isObject(v)) return invalid();
  const htmlUrl = str(v.html_url, 300);
  // Only GitHub's own repository pages: the UI links to it.
  if (!htmlUrl.startsWith(`${WEB_ORIGIN}/`)) return invalid();
  return { id: int(v.id), name: str(v.name, 100), fullName: str(v.full_name, 200), private: bool(v.private), archived: bool(v.archived), htmlUrl };
}

const text = (v: unknown, max: number): string => (typeof v === "string" && v.length <= max ? v : invalid());
const nullableText = (v: unknown, max: number): string | null => (v === null || v === undefined ? null : text(v, max));
const date = (v: unknown): Date => {
  const at = Date.parse(str(v, 64));
  return Number.isFinite(at) ? new Date(at) : invalid();
};
const nullableDate = (v: unknown): Date | null => (v === null || v === undefined ? null : date(v));
const webUrl = (v: unknown): string => {
  const url = str(v, 512);
  return url.startsWith(`${WEB_ORIGIN}/`) ? url : invalid();
};
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) && v.length <= max ? v : invalid());

function parseRepositoryDetail(v: unknown): GitHubRepositoryDetail {
  if (!isObject(v) || !isObject(v.owner)) return invalid();
  return { ...parseRepository(v), nodeId: str(v.node_id, 100), ownerLogin: str(v.owner.login, 100), hasIssues: bool(v.has_issues) };
}

/** A user reference; GitHub sends null for a deleted ("ghost") account. */
function parseUser(v: unknown): GitHubUserRef | null {
  if (v === null || v === undefined) return null;
  if (!isObject(v)) return invalid();
  return { id: int(v.id), login: str(v.login, 100) };
}

/** A list's fixed parameters, plus the page parameters GitHub's `next` link
 *  may add. A page token is the query of a `next` link that passed this. */
const PAGE_PARAMS: Record<string, RegExp> = { page: /^[1-9][0-9]{0,5}$/, after: /^[A-Za-z0-9_.%=-]{1,256}$/ };

function pageQuery(fixed: Record<string, string>, token: string | null): string {
  const params = new URLSearchParams(fixed);
  if (token === null) return params.toString();
  const given = new URLSearchParams(token);
  const seen = new Set<string>();
  for (const [key, value] of given) {
    if (seen.has(key)) return invalid();
    seen.add(key);
    if (key in fixed) {
      if (fixed[key] !== value) return invalid();
    } else if (PAGE_PARAMS[key]?.test(encodeURIComponent(value))) {
      params.set(key, value);
    } else {
      return invalid();
    }
  }
  return params.toString();
}

/** The next page's token, from a `rel="next"` link on the same list. */
function nextToken(link: string | null, path: string, fixed: Record<string, string>): string | null {
  if (!link) return null;
  for (const part of link.split(",")) {
    const match = /^\s*<([^>]{1,2048})>\s*;\s*rel="next"\s*$/.exec(part);
    if (!match) continue;
    let url: URL;
    try {
      url = new URL(match[1]);
    } catch {
      return invalid();
    }
    if (url.origin !== API_ORIGIN || url.pathname !== path || url.hash) return invalid();
    const token = url.search.slice(1);
    pageQuery(fixed, token);
    return token;
  }
  return null;
}

// P1a: pull request validators (board-work-tracking.md § 3.8a). Raw values
// stay raw; the service closes sets and applies stored lengths.
const SHA = /^[0-9a-f]{40}$/;
const nullableCount = (v: unknown): number | null => (v === null || v === undefined ? null : count(v));

function parsePullRequest(v: unknown): GitHubPullRequest {
  if (!isObject(v) || !isObject(v.head) || !isObject(v.base) || !isObject(v.base.repo)) return invalid();
  const state = v.state === "open" || v.state === "closed" ? v.state : invalid();
  const sha = str(v.head.sha, 40);
  if (!SHA.test(sha)) return invalid();
  return {
    id: int(v.id), nodeId: str(v.node_id, 100), number: int(v.number), title: text(v.title, 4_096), htmlUrl: webUrl(v.html_url),
    state, draft: v.draft === undefined ? false : bool(v.draft), mergedAt: nullableDate(v.merged_at),
    headLabel: str(v.head.label, 1_024), headSha: sha, baseRef: str(v.base.ref, 1_024), baseRepositoryId: int(v.base.repo.id),
    author: parseUser(v.user), mergedBy: parseUser(v.merged_by),
    commits: nullableCount(v.commits), additions: nullableCount(v.additions), deletions: nullableCount(v.deletions), changedFiles: nullableCount(v.changed_files),
    mergeableState: nullableText(v.mergeable_state, 32),
    requestedReviewers: list(v.requested_reviewers ?? [], 100).map((r) => parseUser(r) ?? invalid()),
    requestedTeams: list(v.requested_teams ?? [], 100).map((t) => (isObject(t) ? { slug: str(t.slug, 100) } : invalid())),
    createdAt: date(v.created_at), updatedAt: date(v.updated_at), closedAt: nullableDate(v.closed_at),
  };
}

/** P2b-3: the listing's fields reconciliation compares. */
function parsePullRequestSummary(v: unknown): GitHubPullRequestSummary {
  if (!isObject(v) || !isObject(v.head)) return invalid();
  const state = v.state === "open" || v.state === "closed" ? v.state : invalid();
  const sha = str(v.head.sha, 40);
  if (!SHA.test(sha)) return invalid();
  return {
    nodeId: str(v.node_id, 100), number: int(v.number), state, draft: v.draft === undefined ? false : bool(v.draft),
    mergedAt: nullableDate(v.merged_at), headSha: sha, updatedAt: date(v.updated_at),
  };
}

function parseReview(v: unknown): GitHubReview {
  if (!isObject(v)) return invalid();
  return { id: int(v.id), author: parseUser(v.user), state: str(v.state, 32), submittedAt: nullableDate(v.submitted_at) };
}

function parseCheckRun(v: unknown): GitHubCheckRun {
  if (!isObject(v)) return invalid();
  const app = v.app === null || v.app === undefined ? null : isObject(v.app) ? nullableText(v.app.slug, 100) : invalid();
  return {
    id: int(v.id), name: str(v.name, 1_024), status: str(v.status, 32), conclusion: nullableText(v.conclusion, 32),
    appSlug: app, detailsUrl: nullableText(v.details_url, 8_192), completedAt: nullableDate(v.completed_at),
  };
}

function parseStatus(v: unknown): GitHubCommitStatus {
  if (!isObject(v)) return invalid();
  return { context: str(v.context, 1_024), state: str(v.state, 32), targetUrl: nullableText(v.target_url, 8_192) };
}

function retryAt(headers: Headers, now: number): Date | null {
  const after = Number(headers.get("retry-after"));
  if (Number.isFinite(after) && after > 0) return new Date(now + after * 1_000);
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return new Date(reset * 1_000);
  return null;
}

/** Maps a non-success answer to a typed failure. */
function failure(status: number, headers: Headers, now: number): GitHubProviderError {
  const exhausted = headers.get("x-ratelimit-remaining") === "0" || headers.has("retry-after");
  if (status === 429 || (status === 403 && exhausted)) return new GitHubProviderError("rate_limited", status, retryAt(headers, now));
  if (status === 401) return new GitHubProviderError("unauthorized", status);
  if (status === 403) return new GitHubProviderError("forbidden", status);
  // 410 Gone: a deleted issue (G3c) is as absent as a missing one.
  if (status === 404 || status === 410) return new GitHubProviderError("not_found", status);
  if (status >= 500) return new GitHubProviderError("unavailable", status);
  return new GitHubProviderError("invalid_response", status);
}

const b64url = (data: string | Buffer) => Buffer.from(data).toString("base64url");

/** Waits for `work` unless this caller's `signal` aborts first; the work
 *  itself carries on for anyone else waiting on it. */
function untilAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(new GitHubProviderError("unavailable"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new GitHubProviderError("unavailable"));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export class GitHubAppClient implements GitHubAppPort {
  readonly appId: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly requestTimeoutMs: number;
  private jwtCache: { value: string; reuseUntil: number } | null = null;
  private readonly tokens = new Map<number, { token: string; refreshAt: number }>();
  private readonly minting = new Map<number, Promise<string>>();

  constructor(private readonly config: GitHubAppConfig, opts: { fetchImpl?: typeof fetch; now?: () => number; requestTimeoutMs?: number } = {}) {
    this.appId = config.appId;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  installUrl(state: string): string {
    return `${WEB_ORIGIN}/apps/${this.config.slug}/installations/new?state=${encodeURIComponent(state)}`;
  }

  async getInstallation(installationId: number, signal?: AbortSignal): Promise<GitHubInstallation> {
    const body = await this.call(`${API_ORIGIN}/app/installations/${int(installationId)}`, { headers: { authorization: `Bearer ${this.appJwt()}` } }, signal);
    return parseInstallation(body);
  }

  async exchangeUserCode(code: string, signal?: AbortSignal): Promise<string> {
    const body = await this.call(`${WEB_ORIGIN}/login/oauth/access_token`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ client_id: this.config.clientId, client_secret: this.config.clientSecret, code }),
    }, signal);
    // A refused code is a 200 carrying `error` (recorded: bad_verification_code).
    if (!isObject(body) || typeof body.error === "string") throw new GitHubProviderError("authorization_failed");
    return str(body.access_token, 512);
  }

  async listUserInstallationIds(userToken: string, signal?: AbortSignal): Promise<Set<number>> {
    const ids = new Set<number>();
    for (let page = 1; page <= MAX_USER_INSTALLATION_PAGES; page++) {
      const body = await this.call(`${API_ORIGIN}/user/installations?per_page=${PER_PAGE}&page=${page}`, { headers: { authorization: `Bearer ${userToken}` } }, signal);
      if (!isObject(body) || !Array.isArray(body.installations)) return invalid();
      const total = count(body.total_count);
      for (const item of body.installations) {
        if (!isObject(item)) return invalid();
        if (int(item.app_id) === this.appId) ids.add(int(item.id));
      }
      if (page * PER_PAGE >= total || body.installations.length === 0) break;
    }
    return ids;
  }

  async revokeUserToken(userToken: string): Promise<void> {
    const basic = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString("base64");
    await this.call(`${API_ORIGIN}/applications/${encodeURIComponent(this.config.clientId)}/token`, {
      method: "DELETE",
      headers: { authorization: `Basic ${basic}`, "content-type": "application/json" },
      body: JSON.stringify({ access_token: userToken }),
    }, undefined, { expectEmpty: true }).catch(() => undefined);
  }

  async listInstallationRepositories(installationId: number, page: number, signal?: AbortSignal): Promise<GitHubRepositoryPage> {
    if (!Number.isSafeInteger(page) || page < 1 || page > MAX_REPOSITORY_PAGE) throw new GitHubProviderError("invalid_response");
    const { body } = await this.withInstallationToken(installationId, `${API_ORIGIN}/installation/repositories?per_page=${PER_PAGE}&page=${page}`, signal);
    if (!isObject(body) || !Array.isArray(body.repositories)) return invalid();
    const totalCount = count(body.total_count);
    const repositories = body.repositories.map(parseRepository);
    return { repositories, totalCount, nextPage: page * PER_PAGE < totalCount && repositories.length > 0 ? page + 1 : null };
  }

  async getRepository(installationId: number, repositoryId: number, signal?: AbortSignal): Promise<GitHubRepositoryDetail> {
    const { body } = await this.withInstallationToken(installationId, `${API_ORIGIN}/repositories/${int(repositoryId)}`, signal);
    return parseRepositoryDetail(body);
  }

  /** A GET with the installation's token; a cached token revoked early is
   *  dropped and minted once more. */
  private async withInstallationToken(installationId: number, url: string, signal?: AbortSignal, maxBytes = MAX_BODY_BYTES, etag: string | null = null,
  ): Promise<{ body: unknown; headers: Headers; notModified: boolean }> {
    const send = async () => {
      const headers: Record<string, string> = { authorization: `Bearer ${await this.installationToken(installationId, signal)}` };
      if (etag) headers["if-none-match"] = etag;
      return this.request(url, { headers }, signal, { maxBytes, conditional: etag !== null });
    };
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof GitHubProviderError) || error.kind !== "unauthorized") throw error;
      this.tokens.delete(installationId);
      return send();
    }
  }

  async getPullRequest(installationId: number, repositoryId: number, number: number, etag: string | null = null, signal?: AbortSignal): Promise<GitHubValidated<GitHubPullRequest> | GitHubNotModified> {
    const answer = await this.withInstallationToken(installationId, `${API_ORIGIN}/repositories/${int(repositoryId)}/pulls/${int(number)}`, signal, MAX_BODY_BYTES, etag);
    if (answer.notModified) return { notModified: true };
    return { notModified: false, value: parsePullRequest(answer.body), etag: answer.headers.get("etag") };
  }

  async listPullRequestsUpdated(installationId: number, repositoryId: number, page: string | null, etag: string | null = null, signal?: AbortSignal): Promise<GitHubValidated<GitHubListPage<GitHubPullRequestSummary>> | GitHubNotModified> {
    const path = `/repositories/${int(repositoryId)}/pulls`;
    return this.conditionalPage(installationId, path, { state: "all", sort: "updated", direction: "desc", per_page: "100" }, page, etag, signal,
      (body) => ({ items: list(body, 100).map(parsePullRequestSummary) }));
  }

  async listPullRequestReviews(installationId: number, repositoryId: number, number: number, page: string | null, etag: string | null = null, signal?: AbortSignal): Promise<GitHubValidated<GitHubListPage<GitHubReview>> | GitHubNotModified> {
    const path = `/repositories/${int(repositoryId)}/pulls/${int(number)}/reviews`;
    return this.conditionalPage(installationId, path, { per_page: "100" }, page, etag, signal, (body) => ({ items: list(body, 100).map(parseReview) }));
  }

  async listCheckRuns(installationId: number, repositoryId: number, sha: string, page: string | null, etag: string | null = null, signal?: AbortSignal): Promise<GitHubValidated<GitHubCountedPage<GitHubCheckRun>> | GitHubNotModified> {
    if (!SHA.test(sha)) return invalid();
    const path = `/repositories/${int(repositoryId)}/commits/${sha}/check-runs`;
    return this.conditionalPage(installationId, path, { filter: "latest", per_page: "100" }, page, etag, signal, (body) => {
      if (!isObject(body)) return invalid();
      return { items: list(body.check_runs, 100).map(parseCheckRun), totalCount: count(body.total_count) };
    });
  }

  async listCommitStatuses(installationId: number, repositoryId: number, sha: string, page: string | null, etag: string | null = null, signal?: AbortSignal): Promise<GitHubValidated<GitHubCountedPage<GitHubCommitStatus>> | GitHubNotModified> {
    if (!SHA.test(sha)) return invalid();
    // GitHub's own next links use the /status/{sha} form.
    const path = `/repositories/${int(repositoryId)}/status/${sha}`;
    return this.conditionalPage(installationId, path, { per_page: "100" }, page, etag, signal, (body) => {
      if (!isObject(body)) return invalid();
      return { items: list(body.statuses, 100).map(parseStatus), totalCount: count(body.total_count) };
    });
  }

  /** A conditional page of a REST list, with its etag and next token. */
  private async conditionalPage<T>(installationId: number, path: string, fixed: Record<string, string>, page: string | null, etag: string | null,
    signal: AbortSignal | undefined, parse: (body: unknown) => T): Promise<GitHubValidated<T & { next: string | null }> | GitHubNotModified> {
    const answer = await this.withInstallationToken(installationId, `${API_ORIGIN}${path}?${pageQuery(fixed, page)}`, signal, MAX_LIST_BODY_BYTES, etag);
    if (answer.notModified) return { notModified: true };
    return { notModified: false, value: { ...parse(answer.body), next: nextToken(answer.headers.get("link"), path, fixed) }, etag: answer.headers.get("etag") };
  }

  /** A cached installation token, minted at most once at a time. The shared
   *  mint has its own timeout and no caller's signal; each waiter stops on
   *  its own signal without affecting the others. */
  private async installationToken(installationId: number, signal?: AbortSignal): Promise<string> {
    const cached = this.tokens.get(installationId);
    if (cached && cached.refreshAt > this.now()) return cached.token;
    let minted = this.minting.get(installationId);
    if (!minted) {
      minted = this.mint(installationId);
      this.minting.set(installationId, minted);
      const shared = minted;
      void shared.catch(() => undefined).finally(() => { if (this.minting.get(installationId) === shared) this.minting.delete(installationId); });
    }
    return untilAborted(minted, signal);
  }

  private async mint(installationId: number): Promise<string> {
    const body = await this.call(`${API_ORIGIN}/app/installations/${int(installationId)}/access_tokens`, {
      method: "POST", headers: { authorization: `Bearer ${this.appJwt()}` },
    });
    if (!isObject(body)) return invalid();
    const token = str(body.token, 512);
    const expiresAt = Date.parse(str(body.expires_at, 64));
    if (!Number.isFinite(expiresAt)) return invalid();
    this.tokens.set(installationId, { token, refreshAt: expiresAt - TOKEN_REFRESH_MARGIN_MS });
    return token;
  }

  private appJwt(): string {
    const now = this.now();
    if (this.jwtCache && this.jwtCache.reuseUntil > now) return this.jwtCache.value;
    const issued = Math.floor(now / 1_000) - 60;
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat: issued, exp: issued + JWT_LIFETIME_S, iss: String(this.appId) }))}`;
    const value = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(this.config.privateKey).toString("base64url")}`;
    this.jwtCache = { value, reuseUntil: now + JWT_REUSE_MS };
    return value;
  }

  /** One bounded request: timeout and the caller's signal cover the body
   *  read; redirects are refused; non-JSON or oversized bodies are invalid. */
  private async call(url: string, init: RequestInit, signal?: AbortSignal, options: { expectEmpty?: boolean } = {}): Promise<unknown> {
    return (await this.request(url, init, signal, options)).body;
  }

  private async request(url: string, init: RequestInit, signal?: AbortSignal, options: { expectEmpty?: boolean; maxBytes?: number; conditional?: boolean } = {}): Promise<{ body: unknown; headers: Headers; notModified: boolean }> {
    const maxBytes = options.maxBytes ?? MAX_BODY_BYTES;
    const timeout = AbortSignal.timeout(this.requestTimeoutMs);
    const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
    const headers = new Headers(init.headers);
    if (!headers.has("accept")) headers.set("accept", "application/vnd.github+json");
    headers.set("x-github-api-version", API_VERSION);
    headers.set("user-agent", USER_AGENT);
    let res: Response;
    let bytes: ArrayBuffer;
    try {
      res = await this.fetchImpl(url, { ...init, headers, signal: combined, redirect: "manual" });
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) throw new GitHubProviderError("invalid_response", res.status);
      bytes = await res.arrayBuffer();
    } catch (error) {
      if (error instanceof GitHubProviderError) throw error;
      throw new GitHubProviderError("unavailable");
    }
    // A conditional read's 304 is an answer, not a failure.
    if (res.status === 304 && options.conditional) return { body: null, headers: res.headers, notModified: true };
    if (res.status < 200 || res.status >= 300) throw failure(res.status, res.headers, this.now());
    if (options.expectEmpty) return { body: null, headers: res.headers, notModified: false };
    if (bytes.byteLength > maxBytes) throw new GitHubProviderError("invalid_response", res.status);
    try {
      return { body: JSON.parse(new TextDecoder().decode(bytes)), headers: res.headers, notModified: false };
    } catch {
      throw new GitHubProviderError("invalid_response", res.status);
    }
  }
}
