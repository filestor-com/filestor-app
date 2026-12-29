// GitHub account connect flow (docs/design/board-github.md § G1 contract).
// A flow is bound to the user and workspace that started it by the hash of a
// random state. No URL value establishes a connection: GitHub's own list of
// the returning user's installations decides it, and only the starting user,
// still a workspace admin or owner in the same workspace, can complete it.
import { createHash, randomBytes } from "node:crypto";
import { GITHUB_ACCOUNT_LIMIT, type GitHubConnectErrorCode, type GitHubConnectReturn, type GitHubConnectStatus } from "@filestor/shared/board-github";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { BoardError } from "./board-errors";
import { installationFacts, liveGitHubManager, requireGitHubManager } from "./board-github-facts";
import {
  GitHubProviderError,
  type GitHubAppPort, type GitHubConnectFlowRecord, type GitHubConnectFlowRepository, type GitHubTransaction, type GitHubUnitOfWork,
} from "./board-github-ports";
import type { BoardAuditRequest } from "./board-ports";
import type { RequestContext } from "./request-context";

const FLOW_TTL_MS = 10 * 60_000;
/** Ended and expired flows are deleted after a day. */
const FLOW_RETENTION_MS = 24 * 60 * 60_000;
/** A flow still finishing this long after its expiry was interrupted. */
const FINISHING_GRACE_MS = 2 * 60_000;
const STATE = /^[A-Za-z0-9_-]{43}$/;
const INSTALLATION_ID = /^[1-9][0-9]{0,15}$/;

export interface GitHubCallbackInput {
  code?: string;
  state?: string;
  installationId?: string;
  setupAction?: string;
}

export interface GitHubConnectUrls {
  /** The server-built page a callback returns to; the flow ID only when the
   *  returning user started the flow. */
  returnUrl(returnTo: GitHubConnectReturn, flowId: string | null): string;
}

type Outcome = { status: Exclude<GitHubConnectStatus, "pending" | "finishing">; errorCode?: GitHubConnectErrorCode; accountId?: string };

const hashState = (state: string) => createHash("sha256").update(state).digest("hex");

/** The flow error a GitHub failure during the callback becomes. */
function providerOutcome(error: unknown): Outcome {
  if (error instanceof GitHubProviderError) {
    switch (error.kind) {
      case "rate_limited": return { status: "failed", errorCode: "GITHUB_RATE_LIMITED" };
      case "authorization_failed":
      case "unauthorized": return { status: "failed", errorCode: "GITHUB_AUTHORIZATION_FAILED" };
      case "not_found":
      case "forbidden": return { status: "failed", errorCode: "GITHUB_INSTALLATION_NOT_ACCESSIBLE" };
      default: return { status: "failed", errorCode: "GITHUB_UNAVAILABLE" };
    }
  }
  console.error("GitHub connect callback failed", error instanceof Error ? error.name : "unknown error");
  return { status: "failed", errorCode: "GITHUB_UNAVAILABLE" };
}

export class BoardGitHubConnectService {
  private readonly now: () => Date;

  constructor(private readonly deps: {
    github: GitHubAppPort | null;
    uow: GitHubUnitOfWork;
    flows: GitHubConnectFlowRepository;
    urls: GitHubConnectUrls;
    now?: () => Date;
  }) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Starts a flow and returns where the browser goes next, in the same tab. */
  async start(ctx: RequestContext, returnTo: GitHubConnectReturn): Promise<{ flowId: string; authorizeUrl: string }> {
    requireGitHubManager(ctx);
    const github = this.github();
    const state = randomBytes(32).toString("base64url");
    const flowId = crypto.randomUUID();
    const now = this.now();
    await this.deps.uow.run(async (tx) => {
      if (!await liveGitHubManager(tx, ctx)) throw new BoardError("BOARD_FORBIDDEN");
      await tx.flows.prune(new Date(now.getTime() - FLOW_RETENTION_MS));
      await tx.flows.insert({
        id: flowId, organizationId: ctx.organizationId, userId: ctx.user.id, stateHash: hashState(state), returnTo,
        expiresAt: new Date(now.getTime() + FLOW_TTL_MS),
      });
    });
    return { flowId, authorizeUrl: github.installUrl(state) };
  }

  /** The flow's status, once, for the page the callback returned to. Only
   *  the starting user in the same workspace can read it. */
  async status(ctx: RequestContext, flowId: string): Promise<GitHubConnectFlowRecord> {
    requireGitHubManager(ctx);
    const flow = await this.deps.flows.find(flowId);
    if (!flow || flow.organizationId !== ctx.organizationId || flow.userId !== ctx.user.id) throw new BoardError("BOARD_GITHUB_FLOW_NOT_FOUND");
    const now = this.now().getTime();
    const expiry = flow.status === "pending" && flow.expiresAt.getTime() <= now
      ? { from: "pending" as const, outcome: { status: "expired", errorCode: "GITHUB_CONNECT_EXPIRED" } satisfies Outcome }
      : flow.status === "finishing" && flow.expiresAt.getTime() + FINISHING_GRACE_MS <= now
        ? { from: "finishing" as const, outcome: { status: "failed", errorCode: "GITHUB_UNAVAILABLE" } satisfies Outcome }
        : null;
    if (!expiry) return flow;
    await this.deps.flows.finish(flow.id, expiry.from, expiry.outcome);
    return (await this.deps.flows.find(flow.id)) ?? flow;
  }

  /** Handles GitHub's return and answers the server-built URL to redirect
   *  to. `ctx` is null when the request has no usable session. */
  async callback(ctx: RequestContext | null, input: GitHubCallbackInput, request: BoardAuditRequest): Promise<string> {
    const fallback = this.deps.urls.returnUrl("settings", null);
    if (!input.state || !STATE.test(input.state)) return fallback;
    const flow = await this.deps.flows.findByStateHash(hashState(input.state));
    if (!flow) return fallback;
    const ownFlow = ctx !== null && ctx.user.id === flow.userId;
    const back = this.deps.urls.returnUrl(flow.returnTo, ownFlow ? flow.id : null);
    // A flow already claimed or ended belongs to the callback that took it:
    // a replay, from any session, does nothing.
    if (flow.status !== "pending") return back;
    // Another user, no session, or another active workspace: a pending flow
    // ends, and only while it is still pending.
    if (!ownFlow || ctx.organizationId !== flow.organizationId) {
      await this.deps.flows.finish(flow.id, "pending", { status: "failed", errorCode: "GITHUB_CONNECT_IDENTITY_CHANGED" });
      return back;
    }
    if (flow.expiresAt.getTime() <= this.now().getTime()) {
      await this.deps.flows.finish(flow.id, "pending", { status: "expired", errorCode: "GITHUB_CONNECT_EXPIRED" });
      return back;
    }
    // A replayed callback finds the flow already taken and does nothing.
    if (!await this.deps.flows.claim(flow.id)) return back;
    let outcome: Outcome | null;
    try {
      outcome = await this.complete(ctx, flow, input, request);
    } catch (error) {
      outcome = providerOutcome(error);
    }
    if (outcome) await this.deps.flows.finish(flow.id, "finishing", outcome);
    return back;
  }

  /** Verifies the installation and connects it. Returns the outcome to
   *  record, or null when the account transaction already recorded it. */
  private async complete(ctx: RequestContext, flow: GitHubConnectFlowRecord, input: GitHubCallbackInput, request: BoardAuditRequest): Promise<Outcome | null> {
    if (input.setupAction === "request") return { status: "requested" };
    if (!input.installationId || !INSTALLATION_ID.test(input.installationId)) return { status: "canceled" };
    // Without the user-authorization code nothing proves who installed it.
    if (!input.code || input.code.length > 512) return { status: "failed", errorCode: "GITHUB_AUTHORIZATION_FAILED" };
    const github = this.github();
    const installationId = Number(input.installationId);
    const userToken = await github.exchangeUserCode(input.code);
    let accessible: Set<number>;
    try {
      accessible = await github.listUserInstallationIds(userToken);
    } finally {
      await github.revokeUserToken(userToken);
    }
    if (!accessible.has(installationId)) return { status: "failed", errorCode: "GITHUB_INSTALLATION_NOT_ACCESSIBLE" };
    const installation = await github.getInstallation(installationId);
    if (installation.appId !== github.appId || installation.id !== installationId) return { status: "failed", errorCode: "GITHUB_APP_MISMATCH" };
    const facts = installationFacts(installation, this.now());
    return this.deps.uow.run(async (tx): Promise<Outcome | null> => {
      if (!await liveGitHubManager(tx, ctx)) return { status: "failed", errorCode: "GITHUB_CONNECT_FORBIDDEN" };
      await tx.accounts.lockOrganization(ctx.organizationId);
      const existing = await tx.accounts.findByInstallation(ctx.organizationId, installationId);
      if (!existing && await tx.accounts.count(ctx.organizationId) >= GITHUB_ACCOUNT_LIMIT) {
        return { status: "failed", errorCode: "GITHUB_ACCOUNT_LIMIT" };
      }
      const account = await tx.accounts.upsert(ctx.organizationId, facts, ctx.user.id);
      await this.audit(tx, ctx, request, account.id, installationId);
      if (!await tx.flows.finish(flow.id, "finishing", { status: "completed", accountId: account.id })) throw new Error("connect flow changed while finishing");
      return null;
    });
  }

  private async audit(tx: GitHubTransaction, ctx: RequestContext, request: BoardAuditRequest, accountId: string, installationId: number) {
    await tx.audit.insert({
      id: crypto.randomUUID(), createdAt: this.now(), organizationId: ctx.organizationId, actorUserId: ctx.user.id,
      actorRole: ctx.member.role, action: AUDIT_ACTIONS.BoardGitHubAccountConnect, targetType: "github_account", targetId: accountId,
      metadata: principalAuditMetadata(ctx, { installationId }), ipAddress: request.ipAddress, userAgent: request.userAgent,
    });
  }

  private github(): GitHubAppPort {
    if (!this.deps.github) throw new BoardError("BOARD_GITHUB_DISABLED");
    return this.deps.github;
  }
}
