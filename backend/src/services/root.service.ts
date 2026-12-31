import type { CreateRootInput, Root, RootReadMode } from "../types";
import { isDisallowedHost } from "../security/network";
import { canonicalAgentPath } from "./agent-storage.service";
import { hasDotDotSegment, isReservedRelativePath, joinStoragePath, relativeToRoot } from "@filestor/shared/paths";
import { hasPermission } from "../permissions";
import { AUDIT_ACTIONS } from "./audit.service";
import { ForbiddenError, NotFoundError, RootInUseByAgentContextError, RootInUseByBoardsError, RootInUseByIssueDatabasesError, ValidationError } from "./errors";
import {
  isAccessDeniedError,
  isCanonicalObjectStoragePath,
  VersioningNotSupportedError,
} from "./object-storage";
import type { RootResolver } from "./root-resolver";
import type {
  AgentLookup,
  BucketCorsCheck,
  BucketCorsProbe,
  BucketCorsRule,
  BucketStoragePort,
  ReadableScopesPort,
  RootInsert,
  RootRepository,
} from "./root-ports";
import type { RequestContext } from "./request-context";

// ---- Route-facing result unions ------------------------------------------
// Services return discriminated unions instead of throwing transport
// errors; presenters map them to the wire DTOs.

export type VersioningCheckResult =
  | { kind: "unsupported-provider" }
  | { kind: "status"; status: "Enabled" | "Suspended" | "Disabled" }
  | { kind: "disabled"; reason: string }
  | { kind: "failure" };

export type VersioningUpdateResult =
  | { kind: "ok"; enabled: boolean }
  | { kind: "unsupported"; message: string; code: string }
  | { kind: "failure" };

export type CorsCheckResult =
  | { kind: "unsupported" }
  | { kind: "bucket"; rules: BucketCorsRule[] | null; check: BucketCorsCheck }
  | { kind: "bucket-error" }
  | { kind: "object"; probe: BucketCorsProbe };

export interface RootServiceDeps {
  rootRepository: RootRepository;
  agentLookup: AgentLookup;
  /** Bucket-storage adapter for versioning/CORS orchestration. Accepts
   *  the adapter or a thunk — the production wiring is circular
   *  (R2StorageService consumes RootResolver implemented by this class),
   *  so index.ts passes `() => r2StorageService` to break construction
   *  order. */
  bucketStorage: BucketStoragePort | (() => BucketStoragePort);
  /** Read-scope source for `listVisibleRoots`/`bootstrap`. Thunk allowed
   *  for the same reason: AclService is constructed from this class. */
  readableScopes: ReadableScopesPort | (() => ReadableScopesPort);
}

/** GET /api/roots/bootstrap payload (domain shape; the controller maps
 *  `roots` through the presenter). */
export interface RootsBootstrap {
  canManage: boolean;
  roots: Root[];
}

const GENERIC_STORAGE_ERROR = "Storage root operation failed. Check the root settings and credentials.";

export class RootService implements RootResolver {
  // Every dep is required — an omitted one is a compile-time error at
  // the composition root, not a first-use throw (cf. FileSystemService,
  // PR #160).
  private readonly rootRepository: RootRepository;
  private readonly agentLookup: AgentLookup;
  private readonly bucketStorage: BucketStoragePort | (() => BucketStoragePort);
  private readonly readableScopes: ReadableScopesPort | (() => ReadableScopesPort);

  constructor(deps: RootServiceDeps) {
    this.rootRepository = deps.rootRepository;
    this.agentLookup = deps.agentLookup;
    this.bucketStorage = deps.bucketStorage;
    this.readableScopes = deps.readableScopes;
  }

  private bucket(): BucketStoragePort {
    return typeof this.bucketStorage === "function" ? this.bucketStorage() : this.bucketStorage;
  }

  private scopes(): ReadableScopesPort {
    return typeof this.readableScopes === "function" ? this.readableScopes() : this.readableScopes;
  }

  private normalizeS3Endpoint(endpoint: string, { allowEmpty = false }: { allowEmpty?: boolean } = {}): string {
    const trimmed = endpoint.trim();
    if (!trimmed) {
      if (allowEmpty) return "";
      throw new Error("Endpoint is required");
    }
    const url = new URL(trimmed);
    if (url.protocol !== "https:") {
      throw new Error("Endpoint must use https");
    }
    if (isDisallowedHost(url.hostname)) {
      throw new Error("Endpoint host is not allowed");
    }
    url.pathname = "";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  }

  private normalizeBucketPrefix(prefix = ""): string {
    return prefix.trim().replace(/^\/+|\/+$/g, "");
  }

  private bucketPath(scheme: "r2" | "s3", bucket: string, prefix = ""): string {
    const cleanPrefix = this.normalizeBucketPrefix(prefix);
    return cleanPrefix ? `${scheme}://${bucket}/${cleanPrefix}` : `${scheme}://${bucket}`;
  }

  // ------------------------------------------------------------------
  // Use-cases (route-facing: take RequestContext, enforce permissions,
  // emit audit, return domain objects or result unions)
  // ------------------------------------------------------------------

  /** Caller must hold roots:manage. Defense in depth: the controllers
   *  also pass `permission: { roots: ["manage"] }` to authenticate() so
   *  the role check runs BEFORE the billing gate (403 wins over 402/503,
   *  the pre-refactor precedence); this assert keeps the use-case safe
   *  for any caller that skips that pre-gate. */
  private assertCanManageRoots(ctx: RequestContext): void {
    if (!hasPermission(ctx.member.role, { roots: ["manage"] })) {
      throw new ForbiddenError();
    }
  }

  /** Roots visible to the caller: open roots always; restricted roots
   *  only when the user has a group ACL grant. Admins/editors/owners get
   *  `{ kind: "all" }` from the scope service and see everything —
   *  viewers don't see ghost roots in the sidebar. */
  async listVisibleRoots(
    ctx: Pick<RequestContext, "organizationId" | "user" | "member">,
  ): Promise<Root[]> {
    const roots = await this.listByOrganization(ctx.organizationId);
    const scopes = await this.scopes().getReadableScopes(ctx.organizationId, ctx.user.id, ctx.member.role, roots);
    if (scopes.kind === "all") return roots;
    const visible = new Set<string>([
      ...scopes.openRoots,
      ...scopes.restrictedRoots.map((r) => r.rootId),
    ]);
    return roots.filter((r) => visible.has(r.id));
  }

  /** GET /api/roots/bootstrap — visible roots plus whether the caller may
   *  manage them (drives the /storage UI's admin affordances). */
  async bootstrap(ctx: Pick<RequestContext, "organizationId" | "user" | "member">): Promise<RootsBootstrap> {
    const roots = await this.listVisibleRoots(ctx);
    return { canManage: hasPermission(ctx.member.role, { roots: ["manage"] }), roots };
  }

  /** POST /api/roots — create + best-effort versioning enable + audit.
   *  Validation failures from `create` are masked behind the generic
   *  storage error exactly as the route used to do — the wire never
   *  learned which field was wrong. */
  async createRoot(ctx: RequestContext, name: string, input: CreateRootInput): Promise<Root> {
    this.assertCanManageRoots(ctx);
    let root: Root;
    try {
      root = await this.create(ctx.organizationId, name, input);
    } catch (e) {
      console.warn("Root creation failed", { err: e instanceof Error ? e.message : String(e) });
      throw new ValidationError(GENERIC_STORAGE_ERROR);
    }
    // Only S3 supports bucket versioning. R2 object credentials should
    // never need bucket administration permissions to connect a root.
    if (root.provider === "s3") {
      await this.bucket().setVersioningBestEffort(root);
    }
    void ctx.audit({
      action: AUDIT_ACTIONS.RootCreate,
      targetType: "root",
      targetId: root.id,
      metadata: { name, provider: input.provider },
    });
    return root;
  }

  /** `boundDelete` is supplied only for a redeemed API-token action proof
   *  that bound the cascade it reviewed (J/4.2 A.11): it replaces the delete
   *  statement with one that runs only while that bound still holds. Every
   *  other caller passes nothing and keeps this exact path. */
  async deleteRoot(ctx: RequestContext, id: string, boundDelete?: () => Promise<void>): Promise<void> {
    this.assertCanManageRoots(ctx);
    const target = await this.findById(id, ctx.organizationId);
    if (!target) throw new NotFoundError("Root not found");
    // Keep the reviewed action-proof statement intact. Its restrictive
    // foreign keys also protect the gap between the preflight and delete.
    const result = boundDelete
      ? await this.rootRepository.occupancy(id, ctx.organizationId)
      : await this.rootRepository.deleteIfUnused(id, ctx.organizationId);
    if (result === "in_use_by_agent_context") throw new RootInUseByAgentContextError();
    if (result === "in_use_by_boards") throw new RootInUseByBoardsError();
    if (result === "in_use_by_issue_databases") throw new RootInUseByIssueDatabasesError();
    if (boundDelete) await boundDelete();
    void ctx.audit({
      action: AUDIT_ACTIONS.RootDelete,
      targetType: "root",
      targetId: id,
      metadata: { name: target.name, provider: target.provider },
    });
  }

  /** Flip a root's read-access policy. Admins/editors are unaffected
   *  (they bypass ACL via `canWriteFiles`/`canReadPath` short-circuits);
   *  viewers lose access to any path their group ACLs don't cover the
   *  next time they hit a read route. See `AclService.getReadableScopes`. */
  async updateReadMode(ctx: RequestContext, id: string, mode: RootReadMode): Promise<void> {
    this.assertCanManageRoots(ctx);
    const target = await this.findById(id, ctx.organizationId);
    if (!target) throw new NotFoundError("Root not found");
    await this.setReadMode(id, ctx.organizationId, mode);
    void ctx.audit({
      action: AUDIT_ACTIONS.RootReadModeChange,
      targetType: "root",
      targetId: id,
      metadata: { from: target.readMode, to: mode },
    });
  }

  /** GET /:id/versioning — R2/S3 only; agent roots report unsupported. */
  async getVersioning(ctx: RequestContext, id: string): Promise<VersioningCheckResult> {
    this.assertCanManageRoots(ctx);
    const target = await this.findById(id, ctx.organizationId);
    if (!target) throw new NotFoundError("Root not found");
    if (target.provider !== "r2" && target.provider !== "s3") {
      return { kind: "unsupported-provider" };
    }
    try {
      return { kind: "status", status: await this.bucket().getVersioningStatus(target) };
    } catch (err) {
      if (err instanceof VersioningNotSupportedError) {
        // Surface the unsupported state with the reason so the UI can
        // explain why instead of hiding the toggle silently.
        return { kind: "disabled", reason: err.message };
      }
      if (isAccessDeniedError(err)) {
        // Object-RW-only R2 tokens can't call GetBucketVersioning —
        // report unsupported with a reason rather than erroring.
        return {
          kind: "disabled",
          reason: "Access Denied — API token lacks bucket-read permission",
        };
      }
      console.warn("Root versioning status failed", {
        err: err instanceof Error ? err.message : String(err),
      });
      return { kind: "failure" };
    }
  }

  /** PATCH /:id/versioning — R2/S3 only. */
  async updateVersioning(ctx: RequestContext, id: string, enabled: boolean): Promise<VersioningUpdateResult> {
    this.assertCanManageRoots(ctx);
    const target = await this.findById(id, ctx.organizationId);
    if (!target) throw new NotFoundError("Root not found");
    if (target.provider !== "r2" && target.provider !== "s3") {
      throw new ValidationError("Version history is only available for R2/S3 storage");
    }
    try {
      await this.bucket().setVersioning(target, enabled);
      void ctx.audit({
        action: AUDIT_ACTIONS.RootVersioningChange,
        targetType: "root",
        targetId: id,
        metadata: { enabled, provider: target.provider },
      });
      return { kind: "ok", enabled };
    } catch (err) {
      if (err instanceof VersioningNotSupportedError) {
        return { kind: "unsupported", message: err.message, code: err.code };
      }
      console.warn("Root versioning update failed", {
        err: err instanceof Error ? err.message : String(err),
      });
      return { kind: "failure" };
    }
  }

  /** GET /:id/cors — bucket-rule inspection first, falling back to an
   *  object-level OPTIONS preflight when the API token can't read bucket
   *  metadata (common for Object R/W-only R2 tokens). */
  async checkCors(ctx: RequestContext, id: string, expectedOrigin: string): Promise<CorsCheckResult> {
    this.assertCanManageRoots(ctx);
    const target = await this.findById(id, ctx.organizationId);
    if (!target) throw new NotFoundError("Root not found");
    if (target.provider !== "r2" && target.provider !== "s3") {
      return { kind: "unsupported" };
    }
    try {
      const rules = await this.bucket().getCorsRules(target);
      const check = this.bucket().checkCorsForOrigin(rules, expectedOrigin);
      return { kind: "bucket", rules, check };
    } catch (err) {
      // Only fall back for permission denials — a NoSuchBucket or
      // network blowup is the real signal and must surface rather than
      // being masked by the object probe.
      if (!isAccessDeniedError(err)) {
        console.warn("Root CORS policy lookup failed", {
          err: err instanceof Error ? err.message : String(err),
        });
        return { kind: "bucket-error" };
      }
      const probe = await this.bucket().probeCorsAtObjectLevel(target, expectedOrigin);
      return { kind: "object", probe };
    }
  }

  // ------------------------------------------------------------------
  // Domain operations (consumed by other services and by the use-cases
  // above — signatures unchanged from the pre-refactor service)
  // ------------------------------------------------------------------

  /** Create a new storage root. After the local-storage removal in
   *  migration 0015, the provider must be one of "r2" | "s3" | "agent" —
   *  there is no longer a default fallback. */
  async create(organizationId: string, name: string, input: CreateRootInput): Promise<Root> {
    if (input.provider === "r2" || input.provider === "s3") {
      return this.createS3Compatible(organizationId, name, input);
    }
    if (input.provider === "agent") {
      return this.createAgentRoot(organizationId, name, input);
    }
    // Exhaustiveness — TypeScript will flag a missing branch above if a new
    // provider variant is added without updating this code path.
    const _exhaustive: never = input;
    throw new Error(`Unsupported provider: ${JSON.stringify(_exhaustive)}`);
  }

  private async createAgentRoot(
    organizationId: string,
    name: string,
    input: Extract<CreateRootInput, { provider: "agent" }>
  ): Promise<Root> {
    const agentId = input.agentId.trim();
    // Canonicalize: `/foo/`, `/foo//bar/`, `/foo/./bar`, and `/foo/bar`
    // all reduce to `/foo/bar`. Downstream code compares
    // `absolutePath.startsWith(rootPath + "/")`, which silently fails
    // when the stored prefix has its own trailing slash, `.` segment,
    // or doubled slashes. Reject `..` BEFORE canonicalizing so we don't
    // accept inputs that posix.normalize would silently resolve into a
    // shorter path (e.g. `/srv/foo/..` → `/srv`).
    const trimmed = input.agentRootPath.trim();
    if (!trimmed.startsWith("/")) {
      throw new Error("agentRootPath must be an absolute path");
    }
    if (hasDotDotSegment(trimmed)) {
      throw new Error("agentRootPath must not contain '..' segments");
    }
    // `canonicalAgentPath` is guaranteed non-empty here: trimmed is non-
    // empty and starts with "/", and posix.normalize preserves at least
    // a single character.
    const rootPath = canonicalAgentPath(trimmed);
    if (!agentId) throw new Error("agentId is required");

    // Tenancy gate: the agentId MUST belong to the same organization that's
    // creating the root. Without this check an admin who learns an agent UUID
    // from another org could attach their session to the victim's agent and
    // proxy file ops cross-tenant. (Agent IDs are crypto.randomUUID so leak
    // requires a side channel, but this is the canonical fix.)
    // Pull the row by (id, org) first so we can tell apart a revoked agent
    // from one that simply doesn't belong to this org. We never leak the
    // cross-org case — that's still a generic "not found".
    const row = await this.agentLookup.findEnrollableAgent(agentId, organizationId);
    if (!row) {
      throw new Error("Agent not found in this organization");
    }
    if (row.revokedAt) {
      throw new Error("Agent has been revoked");
    }
    // Defense-in-depth: refuse to attach roots to agents that haven't
    // completed enrollment yet. The UI already disables the inline form for
    // pending agents, but a direct API caller could otherwise create
    // dangling roots that 503 forever.
    if (!row.agentSecretHash) {
      throw new Error("Agent has not completed enrollment yet");
    }

    const id = crypto.randomUUID();
    const createdAt = new Date();
    // Logical path uses the agent:// scheme so route handlers can demux.
    const path = `agent://${agentId}${rootPath}`;
    await this.refuseReservedRootPath(organizationId, path);
    const values: RootInsert = {
      id,
      organizationId,
      name,
      provider: "agent",
      path,
      r2Bucket: null,
      r2Endpoint: null,
      r2AccessKeyId: null,
      r2SecretAccessKey: null,
      r2Prefix: null,
      s3Region: null,
      agentId,
      agentRootPath: rootPath,
      readMode: "open",
      createdAt,
    };
    await this.rootRepository.insert(values);
    return { ...values, createdAt: createdAt.getTime() };
  }

  private async createS3Compatible(
    organizationId: string,
    name: string,
    input: Extract<CreateRootInput, { provider: "r2" | "s3" }>
  ): Promise<Root> {
    const bucket = input.bucket.trim();
    const accessKeyId = input.accessKeyId.trim();
    const secretAccessKey = input.secretAccessKey.trim();
    const prefix = this.normalizeBucketPrefix(input.prefix);

    if (!bucket) throw new Error("Bucket is required");
    if (!accessKeyId) throw new Error("Access key ID is required");
    if (!secretAccessKey) throw new Error("Secret access key is required");

    let endpoint: string;
    let region: string | null;
    if (input.provider === "r2") {
      endpoint = this.normalizeS3Endpoint(input.endpoint);
      region = null;
    } else {
      const trimmedRegion = input.region.trim();
      if (!trimmedRegion) throw new Error("Region is required for Amazon S3");
      region = trimmedRegion;
      // S3 endpoint is optional — empty means AWS standard endpoint for the region.
      endpoint = input.endpoint ? this.normalizeS3Endpoint(input.endpoint, { allowEmpty: true }) : "";
    }

    const id = crypto.randomUUID();
    const createdAt = new Date();
    const path = this.bucketPath(input.provider, bucket, prefix);
    await this.refuseReservedRootPath(organizationId, path);
    // r2SecretAccessKey is an encryptedText column — the customType
    // encrypts on insert and decrypts on select, so callers pass and
    // receive plaintext while the DB holds AES-256-GCM ciphertext.
    const values: RootInsert = {
      id,
      organizationId,
      name,
      provider: input.provider,
      path,
      r2Bucket: bucket,
      r2Endpoint: endpoint || null,
      r2AccessKeyId: accessKeyId,
      r2SecretAccessKey: secretAccessKey,
      r2Prefix: prefix || null,
      s3Region: region,
      agentId: null,
      agentRootPath: null,
      readMode: "open",
      createdAt,
    };
    await this.rootRepository.insert(values);
    return { ...values, r2Endpoint: endpoint || null, createdAt: createdAt.getTime() };
  }

  async findById(id: string, organizationId?: string): Promise<Root | null> {
    return this.rootRepository.findById(id, organizationId);
  }

  /** A new root may not start inside another root's reserved `.filestor/`
   *  directory: through it, Files would reach Board data (docs/design/board-storage-sqlite-r2.md
   *  section 7). */
  private async refuseReservedRootPath(organizationId: string, path: string): Promise<void> {
    const roots = await this.listByOrganization(organizationId);
    if (roots.some((root) => isReservedPath(root.path, path))) {
      throw new ValidationError("A storage location cannot be inside another location's reserved '.filestor' folder");
    }
  }

  async listByOrganization(organizationId: string): Promise<Root[]> {
    return this.rootRepository.listByOrganization(organizationId);
  }

  /** Operator-only sweep across every R2/S3 root. The versioning
   *  backfill selects S3 roots from this list. */
  async listAllObjectStorageRoots(): Promise<Root[]> {
    return this.rootRepository.listObjectStorage();
  }

  async delete(id: string, organizationId: string): Promise<void> {
    await this.rootRepository.deleteById(id, organizationId);
  }

  async setReadMode(id: string, organizationId: string, mode: RootReadMode): Promise<void> {
    if (await this.rootRepository.setReadMode(id, organizationId, mode) === "team_context") throw new RootInUseByAgentContextError();
  }

  private bucketSchemeForPath(targetPath: string): "r2" | "s3" | "agent" | null {
    if (targetPath.startsWith("r2://")) return "r2";
    if (targetPath.startsWith("s3://")) return "s3";
    if (targetPath.startsWith("agent://")) return "agent";
    return null;
  }

  async findRootForPath(organizationId: string, targetPath: string): Promise<Root | null> {
    const resolved = await this.resolveRootAndCanonicalPath(organizationId, targetPath);
    return resolved?.root ?? null;
  }

  /**
   * Returns both the root that owns `targetPath` AND the canonical form of
   * that path. Bucket and agent schemes don't have symlinks so
   * `canonicalPath === targetPath` — the helper still exists so route
   * handlers don't have to special-case symlink-vs-not.
   *
   * Refuses paths with percent-encoded bytes or control characters
   * (audit finding 2.7). The S3 SDK URL-decodes the object key on the
   * wire, so a request for `r2://b/foo/%2e%2e/bar` would land at
   * `r2://b/bar` after the SDK decodes — letting the ACL prefix check
   * see different bytes than the storage layer.
   */
  async resolveRootAndCanonicalPath(
    organizationId: string,
    targetPath: string,
  ): Promise<{ root: Root; canonicalPath: string } | null> {
    if (!isCanonicalObjectStoragePath(targetPath)) return null;
    if (!this.bucketSchemeForPath(targetPath)) return null;
    const roots = await this.listByOrganization(organizationId);
    return this.resolveRootAndCanonicalPathFromRoots(roots, targetPath);
  }

  /** Resolve against a caller-owned organization-root snapshot. This keeps
   * multi-path authorization from querying the same roots for every path. */
  resolveRootAndCanonicalPathFromRoots(
    roots: Root[],
    targetPath: string,
  ): { root: Root; canonicalPath: string } | null {
    if (!isCanonicalObjectStoragePath(targetPath)) return null;
    const scheme = this.bucketSchemeForPath(targetPath);
    if (!scheme) return null;
    // Roots may legitimately be nested (for example, one bucket-wide root and
    // one root scoped to a prefix). Ownership must not depend on PostgreSQL's
    // row order: the most-specific configured path owns the target.
    const containing = roots.filter((r) => {
      if (r.provider !== scheme) return false;
      if (targetPath === r.path) return true;
      // Don't double the slash when a root path already ends in "/" — an agent
      // rooted at "/" has the logical path `agent://<id>/`, so `${r.path}/`
      // would be `agent://<id>//` and wrongly reject every child.
      const boundary = r.path.endsWith("/") ? r.path : `${r.path}/`;
      return targetPath.startsWith(boundary);
    });
    // Every root's top-level `.filestor/` is Filestor's own (Board data,
    // docs/design/board-storage-sqlite-r2.md section 7). A path inside it,
    // seen from any root that contains it, resolves to no root, so every
    // caller treats it as unroutable. Checking all containing roots, not just
    // the owner, covers nested roots: a bucket-wide root cannot reach a
    // prefix root's `.filestor/` either.
    // The check compares canonical spellings ("." and empty segments
    // dropped) of every same-scheme root, because an adapter canonicalizes
    // before it touches storage: `agent://a/srv/./team/.filestor` reaches the
    // nested `/srv/team` root's reserved directory even though the raw string
    // is not under that root.
    if (roots.some((r) => r.provider === scheme && isReservedPath(r.path, targetPath))) return null;
    const root = containing
      .sort((a, b) => b.path.length - a.path.length || a.id.localeCompare(b.id))[0];
    return root ? { root, canonicalPath: targetPath } : null;
  }
}

/** A logical storage path with "." and empty segments dropped and no
 *  trailing slash, the spelling the storage adapters act on. */
export function canonicalLogicalPath(path: string): string {
  return joinStoragePath(path, ".");
}

/** Whether `targetPath` is a root's reserved `.filestor/` directory or inside
 *  it, comparing canonical spellings of both paths. */
export function isReservedPath(rootPath: string, targetPath: string): boolean {
  const relative = relativeToRoot(canonicalLogicalPath(rootPath), canonicalLogicalPath(targetPath));
  return relative !== null && isReservedRelativePath(relative);
}
