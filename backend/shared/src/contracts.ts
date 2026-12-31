export type OrganizationRole = "viewer" | "editor" | "admin" | "owner";

export type RootProvider = "r2" | "s3" | "agent";
export type RootReadMode = "open" | "restricted";

export type FileType = "file" | "directory" | "symlink";
export type SortField = "name" | "size" | "modified" | "type";
export type SortOrder = "asc" | "desc";

export interface FileEntry {
  name: string;
  path: string;
  type: FileType;
  size: number;
  modifiedAt: number;
  mimeType: string | null;
  permissions: string;
}

export interface CreateEntryRequest {
  parentPath: string;
  name: string;
  type: "file" | "directory";
  /** Protect an existing folder marker too. File creation is always exclusive. */
  exclusive?: boolean;
}

/** Request destination protection on servers supporting exclusive relocation. */
export interface RenameEntryRequest {
  path: string;
  newName: string;
  exclusive?: boolean;
}

export interface MoveEntryRequest {
  sourcePath: string;
  targetDir: string;
  exclusive?: boolean;
}

export interface DirectoryPage {
  entries: FileEntry[];
  /** Opaque provider cursor. Null means the directory is exhausted. */
  nextCursor: string | null;
}

/** Provider-neutral object-version metadata returned by the file API. */
export interface FileVersion {
  versionId: string;
  lastModified: number;
  size: number;
  isCurrent: boolean;
  isDeleteMarker: boolean;
  etag: string | null;
}

export interface SearchResult {
  filePath: string;
  fileName: string;
  snippet: string;
  score: number;
  size: number;
  modifiedAt: number;
  mimeType: string | null;
  rootId: string;
}

export interface IndexStatus {
  orgId: string;
  rootId: string;
  rootName: string;
  /** Indexed files in the whole root. null when the caller holds only
   *  prefix grants on a restricted root — the whole-root count would
   *  disclose the size of paths they can't read. */
  fileCount: number | null;
  lastIndexedAt: number | null;
  indexing: boolean;
}

export type { ApiTokenMetadataDto, ApiTokenListDto, ApiTokenCreateDto, ApiTokenReviewDto } from "./api-tokens";

/** Shape returned by `GET /api/stripe/subscription`. The Plan +
 *  Billing cards on `/billing` consume this as a single shared snapshot
 *  fetched once at the page level (see `frontend/app/(app)/billing/page.tsx`). */
export type StripeSubscriptionResponse =
  | { enabled: false }
  | {
      enabled: true;
      hasCustomer: boolean;
      hasSubscription: boolean;
      subscriptionStatus: string | null;
      currentPeriodEnd: string | null;
      cancelAtPeriodEnd: boolean;
      scheduledDowngrade: boolean;
      scheduledDowngradeEffectiveAt: string | null;
      /** Current plan tier from `metadata.plan`. Drives the
       *  Upgrade/Downgrade button on the Plan card. */
      plan: "individual" | "team";
      /** All members on the org (owner + invited). The Plan card uses
       *  `memberCount > 1` to gate Team → Individual downgrades. */
      memberCount: number;
    };


// Management response contracts shared by HTTP presenters and the API model.

export type AuditEvent = {
  id: string;
  organizationId: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  /** ISO-8601 timestamp string (Postgres TIMESTAMPTZ over JSON). */
  createdAt: string;
};

export type OrganizationSummary = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  logo?: string | null;
  metadata?: unknown;
};

export type StorageRoot = {
  id: string;
  organizationId: string;
  name: string;
  provider: RootProvider;
  path: string;
  // Credential fields (access-key ID + secret) are write-only: clients
  // send them when creating a root but the backend never returns them.
  r2Bucket: string | null;
  r2Endpoint: string | null;
  r2Prefix: string | null;
  s3Region: string | null;
  agentId: string | null;
  agentRootPath: string | null;
  /** "open" = legacy org-wide reads, "restricted" = ACL-gated via group
   *  grants. See migration 0017 + AclService.getReadableScopes. */
  readMode: "open" | "restricted";
  createdAt: number;
};

export type ShareSummary = {
  id: string;
  filePath: string;
  filename: string;
  /** The row's link kind: `download` = a share link to the file's bytes;
   *  `page` = a note published to the web. The list endpoints return both
   *  kinds, so a client that shows only share links filters on this. */
  kind: "download" | "page";
  /** Cleartext token — non-null ONLY on the response from `create()`.
   *  As of the P2c security pass, tokens are hashed at rest; list
   *  endpoints can no longer recover the cleartext, so both fields
   *  are null for previously-created shares. */
  token: string | null;
  /** Absolute URL including the public-download host. Safe to copy/
   *  paste. Same null semantics as `token` — present only when
   *  returned by `create()`. */
  url: string | null;
  /** Short prefix of the stored hash (6 hex chars). Surfaced on list
   *  responses so the dialog can show "Share abcdef…" for identification
   *  even though the full URL is no longer recoverable. */
  tokenPrefix: string;
  createdAt: string;
  createdByUserId: string;
  /** ISO 8601 timestamp. `null` = never expires. */
  expiresAt: string | null;
  /** ISO 8601 timestamp. Non-null means the share was manually revoked
   *  (takes precedence over expiresAt). */
  revokedAt: string | null;
  accessCount: number;
  lastAccessedAt: string | null;
};

/** A note published as a public web page. The pretty `/publish/<slug>/<note>`
 *  URL (`prettyUrl`) is durable and shown in the list; the secret canonical
 *  `/p/<token>` URL (`url`/`token`) is only present on the create response. */
export type PublishedPage = {
  id: string;
  filePath: string;
  filename: string;
  pageSlug: string | null;
  prettyUrl: string | null;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  accessCount: number;
};

export type Group = {
  id: string;
  organizationId: string;
  name: string;
  createdAt: number;
  memberCount: number;
  aclCount: number;
};

/** Group creation has no list-only aggregate counts. */
export type GroupCreated = Omit<Group, "memberCount" | "aclCount">;

/** `GET /api/groups/:id/members` rows: one member of a group. */
export type GroupMember = {
  userId: string;
  userName: string | null;
  userEmail: string | null;
  createdAt: number;
};

/** `GET /api/groups/:id/acl` rows: one read grant of a group. */
export type GroupAcl = {
  rootId: string;
  rootName: string | null;
  /** Folder path within the root the grant applies to. "" = whole root. */
  path: string;
  /** Grants are read-scope only; always "viewer" (migration 0034's CHECK). */
  permission: "viewer";
  createdAt: number;
};

/** The agent receives one untagged binary message per write. */
export const AGENT_UPLOAD_MAX_BYTES = 32 * 1024 * 1024;

/** `GET /api/auth/config`: the public auth and upload settings. */
export type AuthConfig = {
  authEnabled: boolean;
  googleAuthEnabled: boolean;
  /** Effective server upload cap (`MAX_UPLOAD_BYTES`, default 25 MiB). */
  maxUploadBytes: number;
};

/** `GET /api/agents` rows: a workspace's storage agent. */
export type StorageAgent = {
  id: string;
  organizationId: string;
  name: string;
  lastSeenAt: number | null;
  createdAt: number;
  revokedAt: number | null;
  currentVersion: string | null;
  currentOs: string | null;
  currentArch: string | null;
  /** The agent's own update policy as last reported (read-only, SEC-18b). */
  reportedUpdateChannel: string | null;
  reportedAutoUpdate: boolean | null;
  lastUpdateCheckAt: number | null;
  lastUpdateAppliedAt: number | null;
  hasPendingEnrollment: boolean;
  online: boolean;
  /** Downloads of files served by this agent bypass the backend via this
   *  Cloudflare Tunnel hostname. Required at enrollment; null only for an
   *  agent enrolled before that rule or whose tunnel an admin disabled as
   *  an emergency fallback (downloads then stream through the backend). The
   *  tunnel signing key is never returned. */
  tunnelHostname: string | null;
};

/** A 503 for a lost in-flight request. The write outcome is unknown. */
export const AGENT_DISCONNECTED = "AGENT_DISCONNECTED";

export const ADMIN_USER_FILTERS = ["total", "withWorkspace", "withoutWorkspace"] as const;
export type AdminUserFilter = typeof ADMIN_USER_FILTERS[number];
export type AdminUserPage = {
  users: { name: string; email: string; workspaceCount: number }[];
  hasMore: boolean;
};

export type AdminUserCounts = {
  total: number;
  withWorkspace: number;
  withoutWorkspace: number;
};

/** `GET`/`POST /api/agent-releases`: one release of the platform's signed
 *  agent catalog. */
export type AgentRelease = {
  id: string;
  version: string;
  channel: string;
  os: string;
  arch: string;
  url: string;
  sha256: string;
  ed25519Signature: string;
  mandatory: boolean;
  releaseNotes: string | null;
  publishedAt: number;
};

/** `POST /api/roots` body as the API model sends it: one variant per
 *  provider. The route accepts a flat superset (every provider field
 *  optional) and maps it per provider; credentials are write-only. */
export type CreateRootBody =
  | {
      name: string;
      provider: "r2";
      bucket: string;
      endpoint: string;
      accessKeyId: string;
      secretAccessKey: string;
      prefix?: string;
    }
  | {
      name: string;
      provider: "s3";
      bucket: string;
      region: string;
      accessKeyId: string;
      secretAccessKey: string;
      endpoint?: string;
      prefix?: string;
    }
  | {
      name: string;
      provider: "agent";
      agentId: string;
      agentRootPath: string;
    };

/** `POST /api/publish`: the created page, with its one-time secret canonical
 *  URL (`token`, `url`), shown only in this response. */
export type PublishedPageCreated = PublishedPage & { token: string; url: string };

/** Site-wide look of a user's published pages. */
export type PublishTemplate = {
  siteTitle: string | null;
  theme: "minimal" | "docs" | "blog" | "book" | "hugo-book" | "magazine" | "card";
  accent: string | null;
  font: "sans" | "serif";
  colorScheme: "auto" | "light" | "dark";
  showFooter: boolean;
};

/** The publishing profile (`/api/publish/profile`, `/domain`, `/template`). */
export type PublishProfileResponse = {
  slug: string | null;
  template: PublishTemplate;
  customDomain: string | null;
  customDomainVerifiedAt: string | null;
  customDomainVerificationRecord: string | null;
  customDomainVerificationValue: string | null;
  customDomainRoutable: boolean;
  customDomainCnameTarget: string | null;
  customDomainRoutingStatus: string | null;
  customDomainSslStatus: string | null;
  customDomainRoutingLastCheckedAt: string | null;
  customDomainRoutingError: string | null;
  customDomainProviderOwnershipRecord: { name: string; value: string } | null;
};

/** `GET /api/publish`: the caller's profile and their published pages. */
export type PublishOwnPages = PublishProfileResponse & { pages: PublishedPage[] };

/** Public render payload for a published page. */
export type PublishPageContent = {
  title: string;
  markdown: string;
  expiresAt: string | null;
  template: PublishTemplate;
};

export const CONTEXT_TYPES = ["notes", "files", "issues", "boards"] as const;
export type ContextType = typeof CONTEXT_TYPES[number];
export const CONTEXT_MAX_PRIORITY = 2_147_483_647;
export const CONTEXT_MAX_LENGTH = 500;

export interface ContextOwner {
  userId: string;
  organizationId: string;
}

export interface ContextInstruction {
  type: ContextType;
  priority: number;
  instruction: string;
}

export interface ContextEntry extends ContextInstruction {
  id: string;
  revision: string;
}

export interface ContextStorage extends ContextOwner {
  storage: { databaseId: string; rootId: string } | null;
  canManage: boolean;
}
export interface ContextList extends ContextOwner {
  attached: boolean;
  items: ContextEntry[];
}
export * from "./support";

export type TeamContextMode = "optional" | "required";
export interface TeamContextExpected extends ContextOwner { databaseId: string | null }
export interface TeamContextEntry extends ContextEntry { updatedAt: string; updatedBy: string | null }
export interface TeamContextList {
  organizationId: string;
  attached: boolean;
  databaseId: string | null;
  items: TeamContextEntry[];
}
export interface TeamContextStorage extends ContextStorage {
  policy: { mode: TeamContextMode; policyRevision: string; suspended: boolean } | null;
}
export type ContextSource = "team" | "personal";
export const CONTEXT_LIST_BYTES = 32_256;
export function contextBytes(items: ContextInstruction[], source: ContextSource) {
  return new TextEncoder().encode(JSON.stringify(items.map(({ type, priority, instruction }) =>
    ({ source, type, priority, instruction })))).length;
}
