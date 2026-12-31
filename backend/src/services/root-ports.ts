// Ports owned by the roots slice. Services depend on these interfaces;
// the Drizzle implementations live in db/repositories/ and import them
// via `import type` (the only service→repository edge the layer rules
// allow, and it points the other way).
import type { Root, RootProvider, RootReadMode } from "../types";
import type { ReadableScopes } from "./acl.service";

/** Values for a new root row — credential fields carry plaintext here;
 *  the encryptedText column encrypts on insert. */
export interface RootInsert {
  id: string;
  organizationId: string;
  name: string;
  provider: RootProvider;
  path: string;
  r2Bucket: string | null;
  r2Endpoint: string | null;
  r2AccessKeyId: string | null;
  r2SecretAccessKey: string | null;
  r2Prefix: string | null;
  s3Region: string | null;
  agentId: string | null;
  agentRootPath: string | null;
  readMode: RootReadMode;
  createdAt: Date;
}

export type RootOccupancy = "in_use_by_boards" | "in_use_by_issue_databases" | "in_use_by_agent_context";

export interface RootRepository {
  findById(id: string, organizationId?: string): Promise<Root | null>;
  listByOrganization(organizationId: string): Promise<Root[]>;
  /** Every r2/s3 root in the DB — used by the boot versioning backfill. */
  listObjectStorage(): Promise<Root[]>;
  insert(root: RootInsert): Promise<void>;
  deleteById(id: string, organizationId: string): Promise<void>;
  /** Restrictive foreign keys also guard the concurrent creation case. */
  deleteIfUnused(id: string, organizationId: string): Promise<"deleted" | RootOccupancy>;
  occupancy(id: string, organizationId: string): Promise<RootOccupancy | null>;
  /** Deletes every root in the org that references `agentId` — the
   *  agent-delete cascade (AgentUnitOfWork). */
  deleteByAgent(agentId: string, organizationId: string): Promise<void>;
  setReadMode(id: string, organizationId: string, mode: RootReadMode): Promise<void | "team_context">;
}

/** One-method port for createAgentRoot's tenancy/enrollment gate. The
 *  full AgentRepository lands in slice 4; roots only needs this read. */
export interface AgentLookup {
  findEnrollableAgent(
    agentId: string,
    organizationId: string,
  ): Promise<{ revokedAt: Date | null; agentSecretHash: string | null } | null>;
}

/** Per-caller read scopes for `listVisibleRoots`/`bootstrap`. AclService
 *  implements it; it consumes RootService itself, so the composition
 *  root injects it behind a thunk (same cycle-break as bucketStorage). */
export interface ReadableScopesPort {
  getReadableScopes(
    organizationId: string,
    userId: string,
    roleName: string,
    knownRoots?: Root[],
  ): Promise<ReadableScopes>;
}

// ---- Bucket-storage port -------------------------------------------------
// The subset of R2StorageService the roots use-cases orchestrate
// (versioning + the CORS diagnostic probe). Structural shapes mirror the
// AWS SDK fields the adapter already returns.

export interface BucketCorsRule {
  ID?: string;
  AllowedOrigins?: string[];
  AllowedMethods?: string[];
}

export interface BucketCorsCheck {
  configured: boolean;
  matches: boolean;
  matchedRule: BucketCorsRule | null;
}

export interface BucketCorsProbe {
  reachable: boolean;
  matchesAppOrigin: boolean;
  allowOriginHeader: string | null;
  status: number | null;
}

export interface BucketStoragePort {
  /** Enable versioning at root creation — best-effort: provider
   *  NotImplemented responses are swallowed, other failures are logged
   *  and swallowed too (root-create must not fail over it). */
  setVersioningBestEffort(root: Root): Promise<void>;
  setVersioning(root: Root, enable: boolean): Promise<void>;
  getVersioningStatus(root: Root): Promise<"Enabled" | "Suspended" | "Disabled">;
  getCorsRules(root: Root): Promise<BucketCorsRule[] | null>;
  checkCorsForOrigin(rules: BucketCorsRule[] | null, origin: string): BucketCorsCheck;
  probeCorsAtObjectLevel(root: Root, origin: string): Promise<BucketCorsProbe>;
}
