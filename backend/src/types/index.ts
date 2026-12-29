import type {
  FileEntry,
  FileVersion,
  FileType,
  IndexStatus,
  RootProvider,
  RootReadMode,
  SearchResult,
  SortField,
  SortOrder,
} from "@filestor/shared/contracts";

export type {
  DirectoryPage,
  FileEntry,
  FileVersion,
  FileType,
  IndexStatus,
  RootProvider,
  RootReadMode,
  SearchResult,
  SortField,
  SortOrder,
} from "@filestor/shared/contracts";

/** Supported storage backends. Local-disk roots were removed once the
 *  filestor-agent took over on-device storage — file ops only run against
 *  remote buckets or the agent process now. */
/** Per-root read-access policy. "open" preserves the legacy org-wide
 *  read semantics; "restricted" turns on ACL gating via group_acl
 *  grants. See migration 0017 and `AclService.getReadableScopes`. */
export interface Root {
  id: string;
  organizationId: string;
  name: string;
  provider: RootProvider;
  path: string;
  // Bucket / endpoint / credential fields are shared by both R2 and S3 roots
  // (both speak the S3 protocol). Column names kept as `r2_*` for backward
  // compatibility with the deployed schema.
  r2Bucket: string | null;
  r2Endpoint: string | null;
  r2AccessKeyId: string | null;
  r2SecretAccessKey: string | null;
  r2Prefix: string | null;
  s3Region: string | null;
  // Used by provider="agent". agentRootPath is absolute on the agent's host.
  agentId: string | null;
  agentRootPath: string | null;
  readMode: RootReadMode;
  createdAt: number;
}

// Strips BOTH halves of the object-storage credential pair: the secret
// (obviously) and the access-key ID — org members have no use for either,
// and the storage UI only ever collects them as form input, never displays.
export type PublicRoot = Omit<Root, "r2SecretAccessKey" | "r2AccessKeyId">;

export type CreateRootInput =
  | {
      provider: "r2";
      bucket: string;
      endpoint: string;
      accessKeyId: string;
      secretAccessKey: string;
      prefix?: string;
    }
  | {
      provider: "s3";
      bucket: string;
      region: string;
      accessKeyId: string;
      secretAccessKey: string;
      // Optional — for S3-compatible services (MinIO, etc.). Empty/omitted
      // means AWS standard endpoint derived from region.
      endpoint?: string;
      prefix?: string;
    }
  | {
      provider: "agent";
      agentId: string;
      agentRootPath: string;
    };

export interface Agent {
  id: string;
  organizationId: string;
  name: string;
  // Only populated for the brief enrollment window. Hashed in DB; the
  // application-layer Agent type carries only `id` + the metadata UI needs.
  lastSeenAt: number | null;
  createdAt: number;
  revokedAt: number | null;
  currentVersion: string | null;
  currentOs: string | null;
  currentArch: string | null;
  /** The agent's own update policy as it last reported it (SEC-18b);
   *  read-only, null until the agent's first hello. */
  reportedUpdateChannel: string | null;
  reportedAutoUpdate: boolean | null;
  lastUpdateCheckAt: number | null;
  lastUpdateAppliedAt: number | null;
}

export type AgentWithPendingEnrollment = Agent & {
  hasPendingEnrollment: boolean;
  online: boolean;
  tunnelHostname: string | null;
};

export interface AgentRelease {
  id: string;
  version: string;       // semver, e.g. "1.4.2"
  channel: string;       // "stable" | "beta" | custom
  os: string;            // "linux" | "darwin" | "windows"
  arch: string;          // "amd64" | "arm64"
  url: string;           // public HTTPS URL to the binary (CDN/GitHub Releases/S3)
  sha256: string;        // hex-encoded SHA-256 of the binary
  ed25519Signature: string; // base64-encoded signature of the binary by the publishing key
  mandatory: boolean;
  releaseNotes: string | null;
  publishedAt: number;
}

export interface AgentReleaseInput {
  version: string;
  channel?: string;
  os: string;
  arch: string;
  url: string;
  sha256: string;
  ed25519Signature: string;
  mandatory?: boolean;
  releaseNotes?: string;
}

export interface ListOptions {
  sort: SortField;
  order: SortOrder;
}
