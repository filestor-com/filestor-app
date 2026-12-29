/**
 * Public share-link service. Creates, lists, and revokes share tokens
 * for R2/S3 files. Token consumption (the public download path) lives
 * here too so all state mutations on the share_token table are in one
 * place — routes only call methods, never construct queries directly.
 *
 * Tokens are 32-char base64url-encoded random bytes (24 bytes → 192
 * bits of entropy). That's well beyond what brute-force makes feasible
 * over an HTTP endpoint, even unrate-limited.
 *
 * Path immutability: `file_path` is a snapshot at creation time. A
 * successful rename, move or delete revokes every live link on the path
 * and, for a folder, under it (`holdLinks`, called by FilesService), so
 * nothing that later appears at that path is served by an old link
 * (docs/design/fix-7-share-links-on-rename.md,
 * docs/design/fix-8-delete-revokes-shares.md). We don't track-and-
 * rewrite on rename because implicit re-targeting of a public URL after
 * a rename can be surprising. Documented in the dialog UI.
 *
 * Post-refactor (phase 2b): every `share_token` read/write routes
 * through `ShareRepositoryPort`; this service keeps hashing, validity
 * collapse, and use-case orchestration.
 */

import type { Root } from "../types";
import type { RootService } from "./root.service";
import { randomToken, sha256Hex } from "../utils/crypto";
import { canManageBilling } from "../permissions";
import { AUDIT_ACTIONS } from "./audit.service";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { canWriteFiles, type BillingWriteGate } from "./access-policy.service";
import type { RequestContext } from "./request-context";
import type {
  PublicShareStoragePort,
  ShareKind,
  ShareRecord,
  ShareRepositoryPort,
} from "./share-ports";

export type { ShareKind };

/** The row stored on disk. `tokenHash` replaces the plaintext `token`
 *  column as of migration 0025 (P2c); reads of the plaintext column were
 *  retired in migration 0033 (the column itself is dropped by a
 *  follow-up migration after the 0033 rollout drains).
 *  Callers that emit JSON to the
 *  client should use {@link ShareSummary} instead, which omits the
 *  hash and carries the actual share URL. */
export type ShareRow = ShareRecord;

/** Why a file change revoked links: a rename or move (FIX-7) or a delete
 *  (FIX-8). Recorded as `reason` on each revocation's audit row. */
export type LinkHoldReason = "relocated" | "deleted";

/** The links a rename, move or delete revoked before reaching storage. */
export type LinkHold = {
  readonly organizationId: string;
  readonly path: string;
  readonly descendants: boolean;
  readonly reason: LinkHoldReason;
  readonly revokedAt: Date;
  readonly rows: readonly ShareRecord[];
};

function trimTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, "");
}

/** API response shape — carries the cleartext token (returned to the
 *  share creator once) instead of the hash. The cleartext NEVER
 *  appears outside of `SharesService.create()`'s return value. */
export type ShareCreated = ShareRow & { token: string };

export type CreateShareInput = {
  organizationId: string;
  userId: string;
  filePath: string;
  downloadFilename: string;
  /** Seconds until expiry. `null` = never expires. */
  expiresInSeconds: number | null;
  /** Defaults to 'download' when omitted, preserving existing callers. */
  kind?: ShareKind;
  /** Pretty-alias slug for page shares; ignored for downloads. */
  pageSlug?: string | null;
};

/** Stable error codes the share routes emit to clients. The frontend
 *  branches on these (via `ApiError.code`) so wording edits on the
 *  message side don't break UI behavior. */
export type ShareErrorCode =
  | "SHARE_NOT_FOUND"
  | "SHARE_EXPIRED"
  | "SHARE_REVOKED"
  | "PROVIDER_UNSUPPORTED";

export class ShareNotFoundError extends Error {
  readonly code: ShareErrorCode = "SHARE_NOT_FOUND";
  constructor() { super("Share not found"); }
}
export class ShareExpiredError extends Error {
  readonly code: ShareErrorCode = "SHARE_EXPIRED";
  constructor() { super("Share has expired"); }
}
export class ShareRevokedError extends Error {
  readonly code: ShareErrorCode = "SHARE_REVOKED";
  constructor() { super("Share has been revoked"); }
}
/** Thrown by `create` when the root backing `filePath` doesn't support
 *  public sharing (agent-backed). The route catches by class to emit a
 *  stable `code: PROVIDER_UNSUPPORTED` so the UI can branch on the
 *  response shape rather than regex-matching the error message. */
export class ProviderUnsupportedError extends Error {
  readonly code: ShareErrorCode = "PROVIDER_UNSUPPORTED";
  constructor() { super("Public sharing is only available for R2/S3 storage"); }
}

/** `GET /api/shares` listing scope: the caller's own links (default) or, for
 *  a session manager, every link in the active organization. */
export type ShareListScope = "mine" | "organization";

/** The one "manages every link in the org" predicate (owner/admin), shared by
 *  revocation and the organization listing so the two cannot drift. Reads the
 *  live per-request member role. */
function managesOrganizationShares(role: string): boolean {
  return canManageBilling(role);
}

export class SharesService {
  constructor(
    private readonly rootService: RootService,
    private readonly repo: ShareRepositoryPort,
    private readonly billingWriteGate: BillingWriteGate,
  ) {}

  // ----------------------------------------------------------------
  // Route-facing use-cases (ctx + audit live here, not in controllers)
  // ----------------------------------------------------------------

  /** POST /api/shares — caller has already run resolvePublicLinkSource.
   *  Owns the ShareCreate audit emission. Non-domain errors propagate
   *  so the route can mask unexpected failures with a fixed 500. */
  async createShare(ctx: RequestContext, input: {
    filePath: string;
    downloadFilename: string;
    expiresInSeconds: number | null;
  }): Promise<ShareCreated> {
    const row = await this.create({
      organizationId: ctx.organizationId,
      userId: ctx.user.id,
      filePath: input.filePath,
      downloadFilename: input.downloadFilename,
      expiresInSeconds: input.expiresInSeconds,
    });
    void ctx.audit({
      action: AUDIT_ACTIONS.ShareCreate,
      targetType: "file",
      targetId: input.filePath,
      metadata: {
        shareId: row.id,
        expiresAt: row.expiresAt?.toISOString() ?? null,
      },
    });
    return row;
  }

  /** DELETE /api/shares/:id — creator-or-admin authorization lives in
   *  `revoke`; missing/unauthorized/already-revoked collapse to
   *  NotFoundError so the route's 404 mapping is uniform.
   *
   *  NOT kind-scoped: the explorer share dialog lists rows via
   *  `listActiveForPath`, which includes a note's published pages, and
   *  revokes them through this endpoint. The audit action follows the
   *  row's actual kind so a page revoked here still logs PublishRevoke
   *  (with the same metadata `revokePage` records). */
  async revokeShare(ctx: RequestContext, id: string): Promise<ShareRow> {
    const row = await this.revoke({
      id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.user.id,
      isAdmin: managesOrganizationShares(ctx.member.role),
    });
    if (!row) throw new NotFoundError("Share not found");
    if (row.kind === "page") {
      void ctx.audit({
        action: AUDIT_ACTIONS.PublishRevoke,
        targetType: "file",
        targetId: row.filePath,
        metadata: { shareId: row.id, pageSlug: row.pageSlug },
      });
      return row;
    }
    void ctx.audit({
      action: AUDIT_ACTIONS.ShareRevoke,
      targetType: "file",
      targetId: row.filePath,
      metadata: { shareId: row.id },
    });
    return row;
  }

  /** Step 1, before a rename or move (FIX-7) or a delete (FIX-8) of `path`
   *  reaches storage: revoke every live link of either kind on it and, for
   *  a folder (`descendants`), under it, whoever created it — the change
   *  was already authorized as a file write. `path` is matched verbatim
   *  (trailing slashes aside): object keys keep repeated slashes, so no
   *  other spelling names the same file. Nothing is audited until
   *  `confirmHold`. */
  async holdLinks(organizationId: string, path: string, descendants: boolean, reason: LinkHoldReason): Promise<LinkHold> {
    const revokedAt = new Date();
    const trimmed = trimTrailingSlashes(path);
    const rows = await this.repo.revokeLiveAtOrUnder(organizationId, trimmed, descendants, revokedAt);
    return { organizationId, path: trimmed, descendants, reason, revokedAt, rows };
  }

  /** Step 2a, the rename, move or delete happened. Revoke once more, for
   *  any link restored by a concurrent refused change of the same entry, or
   *  created, during the storage call. Then audit every revoked row like a
   *  manual revoke, attributed to the acting user, with the hold's `reason`
   *  in the metadata. A failure of that second pass is logged: the held
   *  rows stay revoked. */
  async confirmHold(ctx: RequestContext, hold: LinkHold): Promise<void> {
    let late: ShareRecord[] = [];
    try {
      late = await this.repo.revokeLiveAtOrUnder(hold.organizationId, hold.path, hold.descendants, new Date());
    } catch (error) {
      console.error("second share revocation pass after a file change failed", {
        path: hold.path,
        reason: hold.reason,
        err: (error as Error).message,
      });
    }
    for (const row of [...hold.rows, ...late]) {
      void ctx.audit({
        action: row.kind === "page" ? AUDIT_ACTIONS.PublishRevoke : AUDIT_ACTIONS.ShareRevoke,
        targetType: "file",
        targetId: row.filePath,
        metadata: row.kind === "page"
          ? { shareId: row.id, pageSlug: row.pageSlug, reason: hold.reason }
          : { shareId: row.id, reason: hold.reason },
      });
    }
  }

  /** Step 2b, storage refused or the change was a no-op: un-revoke the
   *  held rows named in `ids`, the ones whose file the caller found still
   *  in place. A failure here is logged and leaves them revoked, which
   *  fails closed; it never replaces the caller's own outcome. */
  async releaseHold(hold: LinkHold, ids: readonly string[]): Promise<void> {
    const held = new Set(hold.rows.map((row) => row.id));
    const restore = ids.filter((id) => held.has(id));
    if (restore.length === 0) return;
    try {
      await this.repo.restoreRevoked(restore, hold.revokedAt);
    } catch (error) {
      console.error("share restore after a refused file change failed; the links stay revoked", {
        ids: restore,
        reason: hold.reason,
        err: (error as Error).message,
      });
    }
  }

  /** GET /api/shares — the caller's own links in the active org by default
   *  (any role, either credential). `organization` lists every link in the
   *  org, including other and departed members' links, so a manager can find
   *  what to revoke. It is allowed only for a session principal with a
   *  manager role; API tokens keep C/3's own-rows contract
   *  (docs/design/share-revocation-billing-exempt.md). A refused request is
   *  a ForbiddenError, never a silent fallback to own rows. */
  async listShares(ctx: RequestContext, scope: ShareListScope = "mine"): Promise<ShareRow[]> {
    if (scope === "organization") {
      if (ctx.principal?.kind !== "session" || !managesOrganizationShares(ctx.member.role)) {
        throw new ForbiddenError();
      }
      return this.repo.listForOrganization(ctx.organizationId);
    }
    return this.listForUser(ctx.organizationId, ctx.user.id);
  }

  // ----------------------------------------------------------------
  // Domain operations (public-link resolution, publish internals)
  // ----------------------------------------------------------------

  /** Create a share. Caller has already gated on canWriteFiles. The
   *  root is resolved here so the row carries a stable root_id even
   *  if the file_path string happens to be ambiguous later. R2/S3
   *  only — agent-backed paths reject before this is called.
   *
   *  Returns a {@link ShareCreated} containing the cleartext `token` —
   *  THIS is the only moment the cleartext exists outside the user's
   *  browser. Callers must include it in the share URL once and then
   *  forget it; the DB only ever sees `tokenHash`. */
  async create(input: CreateShareInput): Promise<ShareCreated> {
    const root = await this.rootService.findRootForPath(input.organizationId, input.filePath);
    if (!root) throw new ValidationError("Path is outside any configured root");
    if (root.provider !== "r2" && root.provider !== "s3") {
      throw new ProviderUnsupportedError();
    }
    const now = new Date();
    const expiresAt = input.expiresInSeconds === null
      ? null
      : new Date(now.getTime() + input.expiresInSeconds * 1000);
    const token = randomToken(24);
    const tokenHash = sha256Hex(token);
    const row: ShareRow = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      rootId: root.id,
      filePath: input.filePath,
      downloadFilename: input.downloadFilename,
      tokenHash,
      createdByUserId: input.userId,
      createdAt: now,
      expiresAt,
      revokedAt: null,
      accessCount: 0,
      lastAccessedAt: null,
      kind: input.kind ?? "download",
      pageSlug: input.kind === "page" ? input.pageSlug ?? null : null,
    };
    await this.repo.insert(row);
    return { ...row, token };
  }

  /** Shares created by `userId` IN `organizationId`, newest first.
   *  Includes revoked and expired rows so the UI can show their state.
   *
   *  Org-scoping is load-bearing: a Better Auth user can belong to
   *  multiple orgs, and a user removed from org X still has the user
   *  row. Filtering on `created_by_user_id` alone would surface
   *  filenames + paths + live tokens from one tenant in another. */
  async listForUser(organizationId: string, userId: string): Promise<ShareRow[]> {
    return this.repo.listForUser(organizationId, userId);
  }

  /** Active shares on a specific path. Used by the per-file share
   *  dialog. "Active" = not revoked AND (no expiry OR expiry in the
   *  future). Org-scoped to prevent cross-tenant leakage even though
   *  paths are dispatched via the resolved root. */
  async listActiveForPath(ctx: RequestContext & { billingAuthorized: boolean }, filePath: string): Promise<ShareRow[]> {
    if (!(await canWriteFiles(ctx.member, ctx.organizationId, this.billingWriteGate, ctx.billingAuthorized))) {
      throw new ForbiddenError();
    }
    return this.repo.listActiveForPath(ctx.organizationId, filePath, new Date());
  }

  /** Revoke by id. Returns the row that was just revoked, or `null` if
   *  not found / not authorized / already revoked.
   *
   *  Authorization is enforced here: only the creator OR an admin
   *  (caller passes `isAdmin=true`) can revoke.
   *
   *  Already-revoked returns `null` (not the existing row) so the
   *  caller can 404 the second call rather than emit a duplicate
   *  audit event for a no-op mutation.
   *
   *  `requireKind` scopes the lookup: a row of the other kind is treated
   *  as not found (same `null` as a missing id), mirroring
   *  `consumeWithRoot`'s kind-mismatch collapse. */
  async revoke(params: {
    id: string;
    organizationId: string;
    actorUserId: string;
    isAdmin: boolean;
    requireKind?: ShareKind;
  }): Promise<ShareRow | null> {
    const existing = await this.repo.findByIdForOrg(params.id, params.organizationId);
    if (!existing) return null;
    if (params.requireKind !== undefined && existing.kind !== params.requireKind) return null;
    if (!params.isAdmin && existing.createdByUserId !== params.actorUserId) return null;
    if (existing.revokedAt !== null) return null;
    const now = new Date();
    // Conditional: a concurrent revoke (by hand or by a rename) that got
    // there first owns the audit event.
    if (!(await this.repo.setRevoked(params.id, now))) return null;
    return { ...existing, revokedAt: now };
  }

  /** Public path: validate a token and return the share row + its
   *  stored root in a single JOIN query. The root is pinned to the one
   *  the share was minted against — re-resolving the file_path through
   *  the current root list could pick a different root when overlapping
   *  roots are added/removed.
   *
   *  Throws typed errors the public route translates to 404. The
   *  org-mismatch case (root.organizationId !== share.organizationId)
   *  is collapsed into ShareNotFoundError because it indicates a
   *  malformed/stale row, not user-visible state. */
  async consumeWithRoot(
    token: string,
    requireKind?: ShareKind,
  ): Promise<{ share: ShareRow; root: Root }> {
    // Look up by the SHA-256 of the supplied token. Constant-time
    // comparison isn't needed here — the lookup is by primary index,
    // so the lookup itself doesn't leak presence/absence timing in a
    // way that helps an attacker (and the token entropy is 192 bits
    // anyway, so brute force is infeasible regardless).
    const hit = await this.repo.findByTokenWithRoot(sha256Hex(token));
    if (!hit) throw new ShareNotFoundError();
    // A token minted for one flow must not be replayable on the other's
    // public route (a download token rendered as a page, or vice-versa).
    // Collapse the mismatch to not-found so callers can't fingerprint kind.
    if (requireKind !== undefined && hit.share.kind !== requireKind) {
      throw new ShareNotFoundError();
    }
    if (hit.share.revokedAt !== null) throw new ShareRevokedError();
    if (hit.share.expiresAt !== null && hit.share.expiresAt.getTime() <= Date.now()) {
      throw new ShareExpiredError();
    }
    // Defense-in-depth: a share whose root drifted into another org is
    // structurally invalid. The JOIN doesn't filter on this so we
    // surface a clean 404 rather than risk a cross-tenant signing.
    if (hit.root.organizationId !== hit.share.organizationId) {
      throw new ShareNotFoundError();
    }
    return hit;
  }

  /** Bump access stats. Fire-and-forget from the download endpoint —
   *  failure here doesn't fail the download. Uses a SQL expression for
   *  access_count so concurrent downloads can't lose increments to
   *  read-modify-write races. */
  async recordAccess(id: string): Promise<void> {
    await this.repo.incrementAccess(id, new Date());
  }
}

export class ShareTargetUnavailableError extends Error {
  constructor() { super("Share target is no longer available"); }
}

/** Anonymous download use cases; the existing service remains the authority
 * for token validity, kind scoping and root identity. */
export class PublicShareService {
  constructor(private readonly shares: SharesService, private readonly storage: PublicShareStoragePort) {}

  async getInfo(token: string) {
    const { share, root } = await this.shares.consumeWithRoot(token, "download");
    let size: number | null = null;
    try {
      size = await this.storage.headObjectSizeForRoot(root, share.filePath);
    } catch (error) {
      console.warn("share info HEAD failed (non-fatal)", { id: share.id, err: (error as Error).message });
    }
    return { share, size };
  }

  async signDownload(token: string): Promise<string> {
    const { share, root } = await this.shares.consumeWithRoot(token, "download");
    let signed: string;
    try {
      signed = await this.storage.getDownloadUrlForRoot(root, share.filePath, share.downloadFilename, 300);
    } catch {
      throw new ShareTargetUnavailableError();
    }
    void this.shares.recordAccess(share.id).catch((error) => {
      console.warn("share recordAccess failed (non-fatal)", { id: share.id, err: (error as Error).message });
    });
    return signed;
  }
}
