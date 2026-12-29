// Agent lifecycle use-cases. All `agent` table access goes through
// AgentRepositoryPort; live-socket lifecycle (online check, kick) goes
// through AgentConnection. Enroll-token hashing and secret comparison
// stay in service — they're domain logic, not persistence.
import type { AgentWithPendingEnrollment } from "../types";
import { randomToken } from "../utils/crypto";
import { AUDIT_ACTIONS } from "./audit.service";
import { DomainError, NotFoundError, ValidationError } from "./errors";
import type { RequestContext } from "./request-context";
import type {
  AgentConnection,
  AgentHello,
  AgentRepositoryPort,
  AgentTunnelPort,
  AgentUnitOfWork,
} from "./agent-ports";

const ENROLL_SECRET_BYTES = 32;
const AGENT_SECRET_BYTES = 32;

async function hashToken(token: string): Promise<string> {
  const data = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Buffer.from(digest).toString("hex");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

/** Constant-time `enroll` decoy hash. Used when the agentId row is
 *  missing or already-consumed so the same hash-and-compare path
 *  executes regardless — a remote attacker can't distinguish
 *  "unknown agentId" from "wrong token" via timing.
 *
 *  64 zero hex chars match the shape of a real sha256 hex hash but
 *  decode to a state no real enrollment hash will ever produce
 *  (sha256("") = e3b0..., not all-zero). */
const DUMMY_HASH = "0".repeat(64);

export type AgentsContext = RequestContext;

export interface AgentServiceDeps {
  repo: AgentRepositoryPort;
  /** Agent-delete transaction — agent-backed roots + the agent row. */
  tx: AgentUnitOfWork;
  connection: AgentConnection;
  /** Tunnel credential issuance — createAgent requires it (the tunnel is
   *  mandatory at enrollment) and fails closed without it. Optional so
   *  ws-only consumers (tickets, authenticate) don't need to wire it. */
  tunnel?: AgentTunnelPort;
}

/** FIX-81: an identical hello within this window is not written again. */
export const HELLO_COALESCE_MS = 10 * 60 * 1000;

interface HelloState {
  /** The newest hello not yet written; a newer one replaces it. */
  pending: AgentHello | null;
  /** The write loop, while one runs. */
  running: Promise<void> | null;
  /** What was last written, and when. */
  written: { key: string; at: number } | null;
}

export class AgentService {
  /** Per-agent hello coalescing (FIX-81, docs/design/fix-81-agent-hello-bounds.md). */
  private readonly hellos = new Map<string, HelloState>();
  private lastHelloPrune = 0;

  constructor(private deps: AgentServiceDeps, private readonly now: () => number = Date.now) {}

  async create(organizationId: string, name: string): Promise<{ id: string; enrollToken: string }> {
    const { row, enrollToken } = await this.newAgentRow(organizationId, name);
    await this.deps.repo.insert(row);
    return { id: row.id, enrollToken };
  }

  private async newAgentRow(organizationId: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Name is required");

    const id = crypto.randomUUID();
    const enrollToken = randomToken(ENROLL_SECRET_BYTES);
    const row = {
      id,
      organizationId,
      name: trimmed,
      enrollSecretHash: await hashToken(enrollToken),
      agentSecretHash: null,
      lastSeenAt: null,
      createdAt: new Date(),
      revokedAt: null,
    };
    return { row, enrollToken: `${id}.${enrollToken}` };
  }

  /** Route-facing use-case: create the agent with its tunnel, then audit.
   *  The Cloudflare Tunnel is mandatory at enrollment
   *  (docs/design/agent-tunnel-mandatory.md): a missing or malformed
   *  hostname is refused before any write, and the agent row and its tunnel
   *  credentials commit in one transaction — either both exist or neither. */
  async createAgent(
    ctx: AgentsContext,
    name: string,
    tunnelHostname: string,
  ): Promise<{ id: string; enrollToken: string; tunnelKey: string; tunnelHostname: string }> {
    try {
      const tunnel = this.deps.tunnel;
      if (!tunnel) throw new Error("Tunnel service is not configured");
      const credentials = tunnel.issueCredentials(tunnelHostname);
      const { row, enrollToken } = await this.newAgentRow(ctx.organizationId, name);
      await this.deps.tx.run(async ({ agents }) => {
        await agents.insert(row);
        // tunnel_key is an encryptedText column: the repository write
        // encrypts it, exactly as a later enable/rotate does.
        const stored = await agents.setTunnelCredentials(
          row.id,
          row.organizationId,
          credentials.tunnelHostname,
          credentials.tunnelKey,
        );
        if (!stored) throw new Error("Failed to store the agent's tunnel credentials");
      });
      void ctx.audit({
        action: AUDIT_ACTIONS.AgentCreate,
        targetType: "agent",
        targetId: row.id,
        metadata: { name, withTunnel: true },
      });
      void ctx.audit({
        action: AUDIT_ACTIONS.AgentTunnelEnable,
        targetType: "agent",
        targetId: row.id,
        metadata: { hostname: credentials.tunnelHostname },
      });
      return { id: row.id, enrollToken, ...credentials };
    } catch (e) {
      if (e instanceof DomainError) throw e;
      throw new ValidationError((e as Error).message);
    }
  }

  /** Route-facing use-case: 404 on missing agent, then delete + audit. */
  /** `boundDelete`: see RootService.deleteRoot (J/4.2 A.11). It runs the same
   *  two statements as `delete` (roots by agent, then the agent) in one
   *  transaction; the connection kick follows either way. */
  async deleteAgent(ctx: AgentsContext, agentId: string, boundDelete?: () => Promise<void>): Promise<void> {
    const agent = await this.deps.repo.findById(agentId, ctx.organizationId);
    if (!agent) throw new NotFoundError("Agent not found");
    if (boundDelete) {
      await boundDelete();
      this.deps.connection.kick(agentId, "deleted");
    } else await this.delete(agentId, ctx.organizationId);
    void ctx.audit({
      action: AUDIT_ACTIONS.AgentDelete,
      targetType: "agent",
      targetId: agentId,
      metadata: { name: agent.name },
    });
  }

  async findById(id: string, organizationId?: string) {
    return this.deps.repo.findById(id, organizationId);
  }

  async listByOrganization(organizationId: string): Promise<AgentWithPendingEnrollment[]> {
    const rows = await this.deps.repo.listByOrganization(organizationId);
    return rows.map((row) => ({
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      lastSeenAt: row.lastSeenAt?.getTime() ?? null,
      createdAt: row.createdAt.getTime(),
      revokedAt: row.revokedAt?.getTime() ?? null,
      currentVersion: row.currentVersion ?? null,
      currentOs: row.currentOs ?? null,
      currentArch: row.currentArch ?? null,
      reportedUpdateChannel: row.reportedUpdateChannel ?? null,
      reportedAutoUpdate: row.reportedAutoUpdate ?? null,
      lastUpdateCheckAt: row.lastUpdateCheckAt?.getTime() ?? null,
      lastUpdateAppliedAt: row.lastUpdateAppliedAt?.getTime() ?? null,
      hasPendingEnrollment: row.enrollSecretHash !== null && row.agentSecretHash === null,
      online: this.deps.connection.isOnline(row.id),
      // The signing key (`tunnel_key`) is intentionally NOT returned — it
      // was shown exactly once when the admin enabled the tunnel.
      tunnelHostname: row.tunnelHostname ?? null,
    }));
  }

  /** Records what the agent reports on connect. The update policy is the
   *  agent's own and is stored for display only (SEC-18b).
   *
   *  Coalesced per agent (FIX-81): at most one write runs at a time, a hello
   *  arriving meanwhile replaces any still waiting (the newest wins), and a
   *  hello identical to the last one written within HELLO_COALESCE_MS is not
   *  written again. Reconnect storms therefore cost at most one write in
   *  flight per agent, not one per frame. */
  recordHello(agentId: string, info: AgentHello): Promise<void> {
    this.pruneIdleHellos();
    let state = this.hellos.get(agentId);
    if (!state) {
      state = { pending: null, running: null, written: null };
      this.hellos.set(agentId, state);
    }
    state.pending = info;
    if (state.running) return state.running;
    const loop = async (s: HelloState) => {
      // A failed write never abandons a newer hello waiting behind it
      // (Codex review on #814); the loop rejects only when its last write
      // failed.
      let failure: { error: unknown } | null = null;
      while (s.pending) {
        const next = s.pending;
        s.pending = null;
        const key = JSON.stringify([next.version, next.os, next.arch, next.updateChannel, next.autoUpdate]);
        const at = this.now();
        if (s.written && s.written.key === key && at - s.written.at < HELLO_COALESCE_MS) { failure = null; continue; }
        try {
          await this.deps.repo.recordHello(agentId, next);
          s.written = { key, at };
          failure = null;
        } catch (error) {
          failure = { error };
        }
      }
      if (failure) throw failure.error;
    };
    state.running = loop(state).finally(() => { state!.running = null; });
    return state.running;
  }

  /** Drops coalescing state no write can use any more: an idle agent whose
   *  last write is past HELLO_COALESCE_MS (Codex review on #814), so the map
   *  holds roughly the agents that connected within the window. Runs at most
   *  once per window. */
  private pruneIdleHellos(): void {
    const now = this.now();
    if (now - this.lastHelloPrune < HELLO_COALESCE_MS) return;
    this.lastHelloPrune = now;
    for (const [agentId, state] of this.hellos) {
      if (state.running || state.pending) continue;
      if (!state.written || now - state.written.at >= HELLO_COALESCE_MS) this.hellos.delete(agentId);
    }
  }

  async markUpdateCheck(agentId: string): Promise<void> {
    await this.deps.repo.markUpdateCheck(agentId);
  }

  async markUpdateApplied(agentId: string): Promise<void> {
    await this.deps.repo.markUpdateApplied(agentId);
  }

  async delete(id: string, organizationId: string): Promise<void> {
    // Cascade: any `provider:"agent"` storage roots that reference this
    // agent must be removed first or they become orphaned (every file op
    // would 503 with no obvious cause). Both deletes run in one
    // transaction; each repository writes only its own table.
    await this.deps.tx.run(async ({ agents, roots }) => {
      await roots.deleteByAgent(id, organizationId);
      await agents.deleteById(id, organizationId);
    });
    this.deps.connection.kick(id, "deleted");
    // A deleted agent never reports again (FIX-81); an in-flight write
    // keeps its own reference and finishes harmlessly against no row.
    this.hellos.delete(id);
  }

  /**
   * Completes the enrollment handshake. Returns the long-lived agent secret
   * on success.
   *
   * Two callers presenting the same valid token concurrently used to both
   * succeed: each computed `agentSecretHash` and wrote it, with the second
   * write silently overwriting the first. To prevent that, the UPDATE is
   * now gated by `enrollSecretHash = <the hash we just verified>` and uses
   * `.returning()` — exactly one caller flips the row, the other gets zero
   * rows back and fails.
   */
  async enroll(combinedToken: string): Promise<{ agentId: string; agentSecret: string }> {
    const sep = combinedToken.indexOf(".");
    if (sep <= 0) throw new Error("Invalid enrollment token");
    const agentId = combinedToken.slice(0, sep);
    const token = combinedToken.slice(sep + 1);

    const row = await this.deps.repo.findActiveById(agentId);

    // Constant-time path (audit finding 3.1): always run the hash +
    // compare even when the row is missing / already consumed, so a
    // remote attacker can't probe agent UUID validity by timing.
    // The dummy hash has the same shape as a real one but compares
    // against an attacker-implausible target so the equal-time check
    // always returns false on the "not found" branches.
    const expectedHash = row?.enrollSecretHash ?? DUMMY_HASH;
    const candidateHash = await hashToken(token);
    const compareOk = timingSafeEqualHex(candidateHash, expectedHash);
    if (!row || !row.enrollSecretHash || row.agentSecretHash || !compareOk) {
      throw new Error("Invalid or already-consumed enrollment token");
    }

    const agentSecret = randomToken(AGENT_SECRET_BYTES);
    const agentSecretHash = await hashToken(agentSecret);

    const consumed = await this.deps.repo.consumeEnrollment(
      agentId,
      row.enrollSecretHash,
      agentSecretHash,
    );
    if (!consumed) {
      // Another caller consumed the token between our SELECT and UPDATE.
      throw new Error("Invalid or already-consumed enrollment token");
    }

    return { agentId, agentSecret };
  }

  /** Validates an agent connecting on the WebSocket. Returns the matching agent row if valid. */
  async authenticate(agentId: string, presentedSecret: string): Promise<{ id: string; organizationId: string } | null> {
    const row = await this.deps.repo.findActiveById(agentId);
    if (!row || !row.agentSecretHash) return null;
    const presentedHash = await hashToken(presentedSecret);
    if (!timingSafeEqualHex(presentedHash, row.agentSecretHash)) return null;
    return { id: row.id, organizationId: row.organizationId };
  }

  async isConnectionAllowed(agentId: string): Promise<{ id: string; organizationId: string } | null> {
    const row = await this.deps.repo.findActiveById(agentId);
    if (!row?.agentSecretHash) return null;
    return { id: row.id, organizationId: row.organizationId };
  }

  async touchLastSeen(agentId: string): Promise<void> {
    await this.deps.repo.touchLastSeen(agentId);
  }
}
