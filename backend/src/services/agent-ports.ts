// Narrow ports for the agents slice. Each is a structural slice the
// production adapters satisfy (DrizzleAgentRepository / the in-memory
// agent registry); tests substitute fakes — same pattern as
// root-ports.ts / files-ports.ts.
import type { AgentRequest, AgentResponse } from "./agent-registry.service";
import type { RootRepository } from "./root-ports";
import type { UnitOfWork } from "./unit-of-work";
// Consumers of AgentConnection (agent-tree / agent-storage) take the wire
// types from here alongside the port itself.
export type { AgentRequest, AgentResponse };

/** Raw `agent` table row as the service layer needs it — mirrors the
 *  schema columns but is owned here so services never import db/. */
export interface AgentRecord {
  id: string;
  organizationId: string;
  name: string;
  enrollSecretHash: string | null;
  agentSecretHash: string | null;
  lastSeenAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
  currentVersion: string | null;
  currentOs: string | null;
  currentArch: string | null;
  reportedUpdateChannel: string | null;
  reportedAutoUpdate: boolean | null;
  lastUpdateCheckAt: Date | null;
  lastUpdateAppliedAt: Date | null;
  tunnelHostname: string | null;
  tunnelKey: string | null;
}

/** What an agent reports about itself on connect. The update policy is the
 *  agent's own (SEC-18b); null when a hello carried no valid value. */
export interface AgentHello {
  version: string;
  os: string;
  arch: string;
  updateChannel: string | null;
  autoUpdate: boolean | null;
}

/** Sole writer/reader of `agent` columns (M3): lifecycle, enrollment,
 *  reported state, and tunnel credentials all route through here. */
export interface AgentRepositoryPort {
  insert(row: {
    id: string;
    organizationId: string;
    name: string;
    enrollSecretHash: string | null;
    agentSecretHash: string | null;
    lastSeenAt: Date | null;
    createdAt: Date;
    revokedAt: Date | null;
  }): Promise<void>;
  findById(id: string, organizationId?: string): Promise<AgentRecord | null>;
  findActiveById(id: string, organizationId?: string): Promise<AgentRecord | null>;
  listByOrganization(organizationId: string): Promise<AgentRecord[]>;
  recordHello(agentId: string, info: AgentHello): Promise<void>;
  markUpdateCheck(agentId: string): Promise<void>;
  markUpdateApplied(agentId: string): Promise<void>;
  /** Deletes the org-scoped `agent` row only. The agent-backed roots
   *  go through RootRepository.deleteByAgent in the same
   *  AgentUnitOfWork — see AgentService.delete. */
  deleteById(id: string, organizationId: string): Promise<void>;
  /** Compare-and-swap consume of an enrollment token: flips
   *  `enrollSecretHash` → `agentSecretHash` only when the row still
   *  carries `expectedEnrollHash` and no agent secret yet. Exactly one
   *  of N racing enrollments succeeds. */
  consumeEnrollment(
    agentId: string,
    expectedEnrollHash: string,
    agentSecretHash: string,
  ): Promise<boolean>;
  touchLastSeen(agentId: string): Promise<void>;
  /** Tunnel column writes (M3) — AgentTunnelService delegates here. */
  setTunnelCredentials(
    agentId: string,
    organizationId: string,
    tunnelHostname: string,
    tunnelKey: string,
  ): Promise<boolean>;
  clearTunnelCredentials(agentId: string, organizationId: string): Promise<boolean>;
}

/** UnitOfWork bundle for agent delete: the agent's `provider:"agent"`
 *  roots and the `agent` row go in one transaction. `root.agent_id`
 *  carries no FK, so this is the only orphan guard — an orphaned root
 *  would 503 every file op. Each repository stays the sole writer of
 *  its own table (M3). */
export type AgentUnitOfWork = UnitOfWork<{
  agents: AgentRepositoryPort;
  roots: RootRepository;
}>;

export interface AgentReleaseRecord {
  id: string;
  version: string;
  channel: string;
  os: string;
  arch: string;
  url: string;
  sha256: string;
  ed25519Signature: string;
  mandatory: string;
  releaseNotes: string | null;
  publishedAt: Date;
}

export interface AgentReleaseRepositoryPort {
  insert(row: Omit<AgentReleaseRecord, never>): Promise<void>;
  /** All releases for a channel/os/arch — semver ordering happens in the
   *  service (shared compareSemver, not SQL). */
  listByChannelOsArch(channel: string, os: string, arch: string): Promise<AgentReleaseRecord[]>;
  listAll(): Promise<AgentReleaseRecord[]>;
  deleteById(id: string): Promise<void>;
}

/** K/1b handler-time owner recheck (decision 11): the stored platform role
 *  and ban of the redeemed token's user, read `FOR SHARE`. */
export interface PlatformOwnerFacts {
  readonly id: string;
  readonly appRole: string | null;
  readonly banned: boolean | null;
  readonly banExpires: Date | null;
}

/** K/1b raw release pre-state rows (utils/agent-release-prestate.ts maps them
 *  to keys). Every value is the full stored value. */
export interface AgentReleaseTuplePreState {
  readonly tuple: ReadonlyArray<{ id: string; version: string }>;
  readonly sameHash: ReadonlyArray<{ id: string; version: string; channel: string; os: string; arch: string }>;
}
export interface AgentReleaseTargetPreState {
  readonly target: { id: string; version: string; channel: string; os: string; arch: string; url: string; sha256: string; mandatory: string } | null;
  readonly tuple: ReadonlyArray<{ id: string; version: string }>;
}

/** K/1b bound (reviewed) token publish/delete: one write transaction in the
 *  §6.5 order owner `FOR SHARE` → `agent_release` SHARE ROW EXCLUSIVE →
 *  reads → write. Locks are mechanical; the service verifies and decides. */
export interface AgentReleaseTransactionPort {
  lockOwnerForShare(userId: string): Promise<PlatformOwnerFacts | null>;
  /** `LOCK TABLE agent_release IN SHARE ROW EXCLUSIVE MODE`: self-exclusive,
   *  blocks every catalog insert/delete until commit, never a plain SELECT. */
  lockCatalog(): Promise<void>;
  readTuplePreState(query: { channel: string; os: string; arch: string; sha256: string }): Promise<AgentReleaseTuplePreState>;
  readTargetPreState(id: string): Promise<AgentReleaseTargetPreState>;
  insert(row: AgentReleaseRecord): Promise<void>;
  /** `DELETE … WHERE id = $id RETURNING`: the deleted rows. */
  deleteReturning(id: string): Promise<AgentReleaseRecord[]>;
}
export type AgentReleaseUnitOfWork = UnitOfWork<{ releases: AgentReleaseTransactionPort }>;

/**
 * Live-connection surface over the in-memory agent registry (M4).
 * AgentStorageService / agent-tree (RPC) and AgentService (lifecycle)
 * consume this port instead of importing callAgent/isAgentOnline/
 * kickAgent directly; the registry keeps those functions for its
 * implementation (RegistryAgentConnection) only — enforced by
 * scripts/check-layer-imports.mjs. The WebSocket transport owner
 * (agent-ws.routes) uses the registry's transport hooks instead.
 */
export interface AgentConnection {
  call(
    agentId: string,
    req: AgentRequest,
    options?: { timeoutMs?: number; body?: Uint8Array },
  ): Promise<AgentResponse>;
  isOnline(agentId: string): boolean;
  kick(agentId: string, reason?: string): void;
}

/** Tunnel credential issuance — AgentTunnelService satisfies it.
 *  AgentService consumes it at enrollment and persists the credentials with
 *  the agent row in one AgentUnitOfWork transaction, so no agent is ever
 *  created without its mandatory tunnel (docs/design/agent-tunnel-mandatory.md). */
export interface AgentTunnelPort {
  /** Normalizes the hostname (AgentTunnelHostnameError on a blank or
   *  malformed one) and mints a fresh signing key. No persistence. */
  issueCredentials(tunnelHostname: string): { tunnelHostname: string; tunnelKey: string };
}
