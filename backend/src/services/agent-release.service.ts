// AgentRelease use-cases — input validation, semver ordering, the
// operator platform-authority gate, and the agent-facing update check stay here;
// all `agent_release` access delegates to AgentReleaseRepositoryPort.
import { compareSemver } from "@filestor/shared/semver";
import { hasPlatformAuthority, type PlatformScope } from "../security";
import { CredentialPolicyError } from "./api-token-access-policy.service";
import { ApiTokenActionProofError } from "./api-token-action-proof.service";
import type { ApiTokenActionReviewedState } from "./api-token-action-proof-ports";
import type { AgentRelease, AgentReleaseInput } from "../types";
import type {
  AgentReleaseRecord,
  AgentReleaseRepositoryPort,
  AgentReleaseUnitOfWork,
} from "./agent-ports";
import { DomainError, ForbiddenError, ValidationError } from "./errors";
import { requirePlatformOwner } from "./platform-owner-policy";
import type { RequestContext } from "./request-context";
import type { PlatformActionProofAuditEvent, PlatformOperationAuditPort } from "./security-audit-ports";
import { RELEASE_INPUT_MESSAGES, effectiveReleaseChannel, releaseChannelError, releaseIdError, releaseInputError } from "../utils/agent-release-input";
import { releaseTargetPreStateIds, releaseTuplePreStateIds } from "../utils/agent-release-prestate";
import { auditArtifactSha256, opaqueAuditValue } from "../utils/platform-audit-values";

// Coalesce `last_update_check_at` writes per agent. A polling fleet generates
// roughly one manifest GET per agent per hour; we don't need a DB write on
// every one of those. Update at most once every COALESCE_INTERVAL_MS in memory.
const COALESCE_INTERVAL_MS = 5 * 60 * 1000;
const lastCheckWrittenAt = new Map<string, number>();

function shouldWriteCheck(agentId: string): boolean {
  const now = Date.now();
  const last = lastCheckWrittenAt.get(agentId) ?? 0;
  if (now - last < COALESCE_INTERVAL_MS) return false;
  lastCheckWrittenAt.set(agentId, now);
  return true;
}

/** The per-agent stamp checkForUpdate writes — AgentService satisfies it
 *  structurally (it owns the `agent` row). The update channel and the
 *  auto-update decision are the agent's own (SEC-18b): the channel arrives
 *  in the agent's query and auto-update never reaches the server. */
export interface AgentUpdateCheckPort {
  markUpdateCheck(agentId: string): Promise<void>;
}

/** Result of an agent's manifest poll — shaped onto the wire by
 *  presenters/agent-release.presenter.ts. */
export interface UpdateCheckResult {
  channel: string;
  /** Newest release for the agent's channel/os/arch; null when none. */
  latest: AgentRelease | null;
  /** `latest` is strictly newer than the agent's reported version. */
  hasUpdate: boolean;
}

export class AgentReleaseService {
  /** `agents` is optional so catalog-only consumers (seeding, tests)
   *  don't need to wire it; checkForUpdate requires it. */
  constructor(
    private repo: AgentReleaseRepositoryPort,
    private agents?: AgentUpdateCheckPort,
    /** K/1b: the write transaction of a bound (reviewed) token publish or
     *  delete only. Session writes never use it. */
    private readonly releaseTx: AgentReleaseUnitOfWork | null = null,
    /** K/1b: the platform audit sink for committed token mutations only
     *  (§8). Session mutations emit nothing, as before. */
    private readonly platformAudit: PlatformOperationAuditPort | null = null,
  ) {}

  async create(input: AgentReleaseInput): Promise<AgentRelease> {
    const row = this.validatedRow(input);
    await this.repo.insert(row);
    return this.toRelease(row);
  }

  /** The K/1 release-input rules (decision 28, both principals; the first
   *  failing rule's message is the 400), then the row as it is stored. */
  private validatedRow(input: AgentReleaseInput): AgentReleaseRecord {
    const error = releaseInputError(input);
    if (error !== null) throw new ValidationError(error);
    return {
      id: crypto.randomUUID(),
      version: input.version,
      channel: effectiveReleaseChannel(input.channel),
      os: input.os,
      arch: input.arch,
      url: input.url,
      sha256: input.sha256.toLowerCase(),
      ed25519Signature: input.ed25519Signature,
      mandatory: input.mandatory ? "true" : "false",
      releaseNotes: input.releaseNotes ?? null,
      publishedAt: new Date(),
    };
  }

  async findLatest(channel: string, os: string, arch: string): Promise<AgentRelease | null> {
    const rows = await this.repo.listByChannelOsArch(channel, os, arch);
    if (rows.length === 0) return null;
    rows.sort((a, b) => compareSemver(b.version, a.version));
    return this.toRelease(rows[0]);
  }

  /** The newest stable release per os/arch: what an enrollment installer
   *  downloads (FIX-3, docs/design/fix-3-agent-installers.md). The caller
   *  is anyone who may create an agent; the route enforces `roots:manage`.
   *  The full catalog stays platform-only (`listReleases`). */
  async listInstallerReleases(): Promise<AgentRelease[]> {
    const stable = effectiveReleaseChannel(undefined);
    const newest = new Map<string, AgentReleaseRecord>();
    for (const row of await this.repo.listAll()) {
      if (row.channel !== stable) continue;
      const key = `${row.os}/${row.arch}`;
      const current = newest.get(key);
      if (!current || compareSemver(row.version, current.version) > 0) newest.set(key, row);
    }
    return [...newest.values()].map((row) => this.toRelease(row));
  }

  async list(): Promise<AgentRelease[]> {
    const rows = await this.repo.listAll();
    return rows.map((r) => this.toRelease(r));
  }

  async delete(id: string): Promise<void> {
    await this.repo.deleteById(id);
  }

  /** Agent-facing manifest check (`GET /api/agent-releases/latest`).
   *  The caller has already authenticated the agent by its headers.
   *  Order is load-bearing: policy lookup, coalesced check stamp, then
   *  the release lookup — the stamp lands even when no release exists. */
  async checkForUpdate(
    agentId: string,
    query: { os: string; arch: string; channel: string; currentVersion?: string },
  ): Promise<UpdateCheckResult> {
    if (!this.agents) throw new Error("Agent update-check port is not configured");
    // The agent's pinned channel, exactly as a release stores one.
    const channel = query.channel;
    if (channel !== effectiveReleaseChannel(channel) || releaseChannelError(channel) !== null) {
      throw new ValidationError(RELEASE_INPUT_MESSAGES.channel);
    }

    if (shouldWriteCheck(agentId)) {
      await this.agents.markUpdateCheck(agentId);
    }

    const latest = await this.findLatest(channel, query.os, query.arch);
    return {
      channel,
      latest,
      hasUpdate: latest
        ? AgentReleaseService.isNewer(latest.version, query.currentVersion ?? null)
        : false,
    };
  }

  // Operator-facing use-cases. Agent releases are a platform-level
  // concern (the operator's signed-binary catalog), not a per-org one —
  // platform authority only: `isAppAdmin` for a session, and for an API
  // token `isTokenPlatformAdmin` with the route's platform scope (K/1
  // §5.1). ForbiddenError → 403 via the global mapper.

  async listReleases(ctx: RequestContext): Promise<AgentRelease[]> {
    this.assertPlatformAuthority(ctx, "platform:releases:read");
    return this.list();
  }

  /** Any publish failure surfaces as 400 with its message — validation
   *  errors are ValidationErrors already; anything else (e.g. the insert)
   *  is wrapped to keep the route's historical catch-all 400. A token
   *  publish runs only with the reviewed-state verifier of a redeemed
   *  approval (K/1 §6.2); any other token request is refused before any read
   *  or write (§6.4), exactly as J/4.6 narrowed the H/2/H/3 guards. */
  async publishRelease(ctx: RequestContext, input: AgentReleaseInput, reviewed?: ApiTokenActionReviewedState): Promise<AgentRelease> {
    if (ctx.principal?.kind === "apiToken") {
      if (reviewed?.operationId !== "agentReleases.publish") throw new CredentialPolicyError("ACTION_REAUTH_REQUIRED");
      this.assertPlatformAuthority(ctx, "platform:releases:manage");
      return this.publishReviewed(ctx, input, reviewed);
    }
    this.assertPlatformAuthority(ctx, "platform:releases:manage");
    try {
      return await this.create(input);
    } catch (e) {
      if (e instanceof DomainError) throw e;
      throw new ValidationError((e as Error).message);
    }
  }

  /** The ID bound of decision 33 is answered before any lock, read or
   *  delete, for both principals. A token delete runs only with its
   *  verifier, under the same guard as publish. */
  async deleteRelease(ctx: RequestContext, id: string, reviewed?: ApiTokenActionReviewedState): Promise<void> {
    const token = ctx.principal?.kind === "apiToken";
    if (token && reviewed?.operationId !== "agentReleases.delete") throw new CredentialPolicyError("ACTION_REAUTH_REQUIRED");
    this.assertPlatformAuthority(ctx, "platform:releases:manage");
    const invalid = releaseIdError(id);
    if (invalid !== null) throw new ValidationError(invalid);
    if (token) return this.deleteReviewed(ctx, id, reviewed!);
    await this.delete(id);
  }

  // --- K/1b bound (reviewed) token mutations -------------------------------
  // docs/design/api-token-platform-authority.md §6.2–§6.3. The approval is
  // already redeemed, so the reviewed pre-state is re-verified in the same
  // transaction as the write: owner FOR SHARE (stored role and ban,
  // decision 11), the catalog table lock, the pre-state read through the one
  // pure helper the impact read also uses, verify, and only then the write.
  // Every refusal rolls the whole transaction back and emits nothing; the
  // platform event follows the commit.

  private reviewedTransaction(): AgentReleaseUnitOfWork {
    // Unreachable in production (no composition supplies a verifier); a
    // missing adapter is a definite "not executed" refusal.
    if (!this.releaseTx) throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    return this.releaseTx;
  }

  private async publishReviewed(ctx: RequestContext, input: AgentReleaseInput, reviewed: ApiTokenActionReviewedState): Promise<AgentRelease> {
    const userId = ctx.user.id;
    // The same derivation as the descriptor's impact query.
    const query = { channel: effectiveReleaseChannel(input.channel), os: input.os, arch: input.arch, sha256: String(input.sha256).toLowerCase() };
    const row = await this.reviewed(() => this.reviewedTransaction().run(async ({ releases }) => {
      requirePlatformOwner(await releases.lockOwnerForShare(userId), userId);
      await releases.lockCatalog();
      const state = await releases.readTuplePreState(query);
      reviewed.verify(releaseTuplePreStateIds(query, state.tuple, state.sameHash));
      const created = this.validatedRow(input);
      await releases.insert(created);
      return created;
    }));
    this.emitPlatform(ctx, { action: "platform.operation", outcome: "success", permission: "platform:releases:manage", actionProof: true,
      operationId: "agentReleases.publish", subject: auditSubject(row) });
    return this.toRelease(row);
  }

  private async deleteReviewed(ctx: RequestContext, id: string, reviewed: ApiTokenActionReviewedState): Promise<void> {
    const userId = ctx.user.id;
    const deleted = await this.reviewed(() => this.reviewedTransaction().run(async ({ releases }) => {
      requirePlatformOwner(await releases.lockOwnerForShare(userId), userId);
      await releases.lockCatalog();
      const state = await releases.readTargetPreState(id);
      reviewed.verify(releaseTargetPreStateIds(id, state.target, state.tuple));
      // Reviewed absent and still absent: the session path's idempotent
      // success, with nothing written or audited (decision 9).
      if (!state.target) return null;
      const rows = await releases.deleteReturning(id);
      // Under the table lock exactly the reviewed row is removed, or nothing.
      if (rows.length !== 1) throw new ApiTokenActionProofError("ACTION_PROOF_IMPACT_CHANGED");
      return rows[0]!;
    }));
    if (deleted) {
      this.emitPlatform(ctx, { action: "platform.operation", outcome: "success", permission: "platform:releases:manage", actionProof: true,
        operationId: "agentReleases.delete", subject: auditSubject(deleted) });
    }
  }

  /** Domain and proof refusals keep their meaning; any other failure of a
   *  reviewed write (the transaction rolled back) is a bounded 503. */
  private async reviewed<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (error) {
      if (error instanceof DomainError || error instanceof ApiTokenActionProofError || error instanceof CredentialPolicyError) throw error;
      throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    }
  }

  /** §8: one platform-audience event after the commit, best effort, token
   *  path only; never `ctx.audit` (no org row). */
  private emitPlatform(ctx: RequestContext, event: PlatformActionProofAuditEvent): void {
    const principal = ctx.principal;
    if (principal?.kind !== "apiToken") return;
    try {
      const emit = this.platformAudit?.bindPlatform({ userId: ctx.user.id, principal: { kind: "apiToken", tokenId: principal.tokenId } }, "app_admin");
      if (emit) Promise.resolve(emit(event)).catch(() => { /* Audit delivery never affects the operation. */ });
    } catch { /* Audit delivery never affects the operation. */ }
  }

  static isNewer(latest: string, current: string | null): boolean {
    if (!current) return true;
    return compareSemver(latest, current) > 0;
  }

  private assertPlatformAuthority(ctx: RequestContext, scope: PlatformScope): void {
    if (!hasPlatformAuthority(ctx, scope)) throw new ForbiddenError("Forbidden");
  }

  private toRelease(row: AgentReleaseRecord): AgentRelease {
    return {
      id: row.id,
      version: row.version,
      channel: row.channel,
      os: row.os,
      arch: row.arch,
      url: row.url,
      sha256: row.sha256,
      ed25519Signature: row.ed25519Signature,
      mandatory: row.mandatory === "true",
      releaseNotes: row.releaseNotes,
      publishedAt: row.publishedAt.getTime(),
    };
  }
}

/** Decision 23: the bounded subject of a committed publish or delete. */
function auditSubject(row: Pick<AgentReleaseRecord, "id" | "version" | "sha256">) {
  return { id: opaqueAuditValue(row.id), version: opaqueAuditValue(row.version), artifactSha256: auditArtifactSha256(row.sha256) };
}

export const __forTests = {
  compareSemver,
  shouldWriteCheck,
  resetCoalesceState: () => lastCheckWrittenAt.clear(),
};
