/**
 * Publish-as-web-page service. A "publish" is a share_token row with
 * `kind = 'page'`: instead of the 302-to-bytes download flow, the public
 * routes render the note's Markdown as an HTML page and serve only the
 * assets the note references.
 *
 * Two ways to reach a published page:
 *   - Canonical, secret:  /p/<token>            (192-bit token, unguessable)
 *   - Pretty, public:     /publish/<userSlug>/<pageSlug>
 *   - Custom domain:      https://<domain>/<pageSlug> after DNS verification
 *
 * The pretty alias is a convenience layer over the same row — the token URL
 * always works. The handle (userSlug) is per-user and globally unique; the
 * pageSlug is auto-derived from the note title/filename and unique per
 * publisher among their live pages.
 *
 * Token minting, hashing, expiry and revoke all live in SharesService; this
 * service owns the page-specific orchestration: slug derivation, the
 * publish_profile handle, slug→row resolution, and the asset allowlist.
 */

import { publishedImageType } from "@filestor/shared/public-links";
import { resolveTxt } from "node:dns/promises";
import { extractAssetRefs, maskNonText, parseFrontmatter } from "./notes-parse";
import type { AclService } from "./acl.service";
import {
  SharesService,
  ShareNotFoundError,
  type ShareRow,
  type ShareCreated,
} from "./shares.service";
import type { RootService } from "./root.service";
import type { R2StorageService } from "./r2-storage.service";
import type { Root } from "../types";
import { joinStoragePath } from "@filestor/shared/paths";
import { randomToken } from "../utils/crypto";
export { joinStoragePath } from "@filestor/shared/paths";
import {
  CustomHostnameLifecycleRefusedError,
  type CustomHostnameProvider,
  type CustomHostnameState,
} from "./cloudflare-custom-hostname.service";
import type { CustomHostnameCleanupPort } from "./custom-hostname-ports";
import {
  CUSTOM_DOMAIN_CHECK_BUDGET,
  CUSTOM_DOMAIN_DEADLINES,
  CUSTOM_HOSTNAME_RESET_MESSAGE,
  CustomDomainBusyError,
  CustomDomainCheckRateLimitedError,
  CustomDomainOutcomeUnknownError,
  createDeadline,
  customHostnameAdoptable,
  type CustomDomainDeadlines,
} from "../utils/custom-hostname-lifecycle";
import { canManageBilling } from "../permissions";
import { AUDIT_ACTIONS } from "./audit.service";
import { NotFoundError } from "./errors";
import type { RequestContext } from "./request-context";
import type {
  CustomDomainCheckBudgetPort,
  CustomDomainCheckCharge,
  CustomDomainEpoch,
  OrganizationRepositoryPort,
  ProfileAliasHit,
  PublishAccountAuditPort,
  PublishProfileRecord,
  PublishProfileRepositoryPort,
  PublishProfileTransactionPort,
  PublishProfileUnitOfWork,
  ShareRepositoryPort,
} from "./share-ports";
import type {
  AccountSecurityAuditEvent,
  PublishingAuditAction,
  PublishingIdentityAuditAction,
  SecurityAuditActor,
} from "./security-audit-ports";
import { CredentialPolicyError } from "./api-token-access-policy.service";
import { ApiTokenActionProofError } from "./api-token-action-proof.service";
import type { ApiTokenActionReviewedState } from "./api-token-action-proof-ports";
import { publishPreStateIds } from "../utils/publish-prestate";
// Domain-pure helpers live in utils/ so presenters can use them without
// importing this service; consumers import them from there directly.
import {
  DEFAULT_TEMPLATE,
  InvalidCustomDomainError,
  customDomainIsRoutable,
  customDomainVerificationRecord,
  customDomainVerificationValue,
  isValidPublishHandle,
  normalizeCustomDomain,
  normalizeCustomDomainForLookup,
  type PublishColorScheme,
  type PublishFont,
  type PublishTemplate,
  type PublishTheme,
} from "../utils/publish-domain";

/** Cap on how much of a note we read when rendering / extracting assets.
 *  Notes are small; this bounds memory on the anonymous render path. */
const MAX_NOTE_BYTES = 1_000_000;

/** How long a published note's Markdown is cached per page (by share id).
 *  Collapses the render + per-asset reads of one page load into a single R2
 *  GET, and bounds how stale a freshly-edited note renders. */
const NOTE_CACHE_TTL_MS = 30_000;

// The handle format and reserved words moved to the pure utils module (J/4.6,
// so the approval-display presenter can apply the same check without
// importing this service); re-exported here unchanged.
export { PUBLISH_HANDLE_RE, RESERVED_PUBLISH_HANDLES, isValidPublishHandle, normalizePublishHandle } from "../utils/publish-domain";

export class InvalidSlugError extends Error {
  constructor(message = "Handle must be 2–40 characters: lowercase letters, numbers, and hyphens") {
    super(message);
  }
}
export class SlugTakenError extends Error {
  constructor() { super("That handle is already taken"); }
}
export class InvalidTemplateError extends Error {
  constructor(message = "Invalid template settings") { super(message); }
}
export class CustomDomainTakenError extends Error {
  constructor() { super("That custom domain is already verified by another publisher"); }
}
export class CustomDomainVerificationError extends Error {
  constructor(message = "DNS verification record not found yet") { super(message); }
}
export class CustomDomainRoutingError extends Error {
  constructor(message = "Custom domain routing could not be updated") { super(message); }
}
/** An API-token verify of a custom domain that is not verified yet. Only the
 *  person completes custom-domain setup (owner decision 2026-10-04,
 *  docs/design/api-token-publishing-domain.md decision 2a). */
export class CustomDomainSetupIncompleteError extends Error {
  readonly code = "CUSTOM_DOMAIN_SETUP_INCOMPLETE";
  constructor() {
    super("Finish setting up this custom domain in Filestor: publish the DNS TXT record shown in Publishing settings, then select Verify.");
  }
}

/** Raw, pre-validation template fields as they arrive from the PUT route
 *  (strings, not narrowed unions). */
export interface RawTemplateInput {
  siteTitle?: string | null;
  theme?: string;
  accent?: string | null;
  font?: string;
  colorScheme?: string;
  showFooter?: boolean;
}

const THEMES: PublishTheme[] = ["minimal", "docs", "blog", "book", "hugo-book", "magazine", "card"];
const FONTS: PublishFont[] = ["sans", "serif"];
const SCHEMES: PublishColorScheme[] = ["auto", "light", "dark"];
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Validate + normalize raw template input. Throws InvalidTemplateError. */
export function normalizeTemplate(input: RawTemplateInput): PublishTemplate {
  const theme = input.theme ?? "minimal";
  const font = input.font ?? "sans";
  const colorScheme = input.colorScheme ?? "auto";
  if (!THEMES.includes(theme as PublishTheme)) throw new InvalidTemplateError("Unknown theme");
  if (!FONTS.includes(font as PublishFont)) throw new InvalidTemplateError("Unknown font");
  if (!SCHEMES.includes(colorScheme as PublishColorScheme)) throw new InvalidTemplateError("Unknown color scheme");
  const accentRaw = input.accent?.trim() ?? "";
  const accent = accentRaw === "" ? null : accentRaw;
  if (accent && !HEX_RE.test(accent)) throw new InvalidTemplateError("Accent must be a hex color");
  const titleRaw = input.siteTitle?.trim() ?? "";
  if (titleRaw.length > 80) throw new InvalidTemplateError("Site title is too long");
  return {
    siteTitle: titleRaw === "" ? null : titleRaw,
    theme: theme as PublishTheme,
    accent,
    font: font as PublishFont,
    colorScheme: colorScheme as PublishColorScheme,
    showFooter: input.showFooter !== false,
  };
}

export type PublishProfile = {
  userId: string;
  slug: string;
  template: PublishTemplate;
  customDomain: string | null;
  customDomainVerificationToken: string | null;
  customDomainVerifiedAt: Date | null;
  customDomainCloudflareHostnameId: string | null;
  customDomainCloudflareStatus: string | null;
  customDomainCloudflareSslStatus: string | null;
  customDomainCloudflareOwnershipRecordName: string | null;
  customDomainCloudflareOwnershipRecordValue: string | null;
  customDomainCloudflareLastCheckedAt: Date | null;
  customDomainCloudflareError: string | null;
};

function profileFromRow(row: PublishProfileRecord): PublishProfile {
  return {
    userId: row.userId,
    slug: row.slug,
    template: templateFromRow(row),
    customDomain: row.customDomain,
    customDomainVerificationToken: row.customDomainVerificationToken,
    customDomainVerifiedAt: row.customDomainVerifiedAt,
    customDomainCloudflareHostnameId: row.customDomainCloudflareHostnameId,
    customDomainCloudflareStatus: row.customDomainCloudflareStatus,
    customDomainCloudflareSslStatus: row.customDomainCloudflareSslStatus,
    customDomainCloudflareOwnershipRecordName: row.customDomainCloudflareOwnershipRecordName,
    customDomainCloudflareOwnershipRecordValue: row.customDomainCloudflareOwnershipRecordValue,
    customDomainCloudflareLastCheckedAt: row.customDomainCloudflareLastCheckedAt,
    customDomainCloudflareError: row.customDomainCloudflareError,
  };
}

/** Map a publish_profile row's template columns to a PublishTemplate. Lenient:
 *  unknown legacy values coerce to defaults rather than throwing on read. */
function templateFromRow(row: {
  siteTitle: string | null;
  theme: string;
  accent: string | null;
  font: string;
  colorScheme: string;
  showFooter: boolean;
}): PublishTemplate {
  return {
    siteTitle: row.siteTitle?.trim() ? row.siteTitle.trim() : null,
    theme: THEMES.includes(row.theme as PublishTheme) ? (row.theme as PublishTheme) : "minimal",
    accent: row.accent && HEX_RE.test(row.accent) ? row.accent : null,
    font: FONTS.includes(row.font as PublishFont) ? (row.font as PublishFont) : "sans",
    colorScheme: SCHEMES.includes(row.colorScheme as PublishColorScheme)
      ? (row.colorScheme as PublishColorScheme)
      : "auto",
    showFooter: row.showFooter !== false,
  };
}

export type PublicPageReference =
  | { kind: "token"; token: string }
  | { kind: "slug"; slug: string; pageSlug: string }
  | { kind: "domain"; domain: string; pageSlug: string };

export class PublishService {
  constructor(
    private readonly rootService: RootService,
    private readonly r2Storage: R2StorageService,
    private readonly sharesService: SharesService,
    /** Sole accessor for `share_token` reads this service needs
     *  (page-slug occupancy, page lists, public-alias joins). */
    private readonly shareRepo: ShareRepositoryPort,
    /** Sole accessor for `publish_profile`. */
    private readonly profileRepo: PublishProfileRepositoryPort,
    /** Member-read surface for the publisher's restricted-root scope
     *  check — fail-closed when the publisher has left the org. */
    private readonly orgRepo: OrganizationRepositoryPort,
    /** Used to re-check the publisher's read scope when serving assets off a
     *  `read_mode = 'restricted'` root. */
    private readonly aclService: AclService,
    private readonly txtResolver: (hostname: string) => Promise<string[][]> = resolveTxt,
    private readonly customHostnameProvider: CustomHostnameProvider | null = null,
    /** The account sink (B/4) for every user-global profile event, from a
     *  browser session or an API token. Never the workspace feed. */
    private readonly accountAudit: PublishAccountAuditPort | null = null,
    /** The profile transaction: J/4.6's bound (reviewed) token saves, and
     *  every writer of the custom-domain claim columns (docs/design/
     *  publishing-custom-hostname-reconciliation.md section 5.1): the locked
     *  domain save, the hostname-locked verified mark and the epoch-pinned
     *  routing persists. */
    private readonly profileTx: PublishProfileUnitOfWork | null = null,
    /** Custom-hostname coordination: the inline cleanup (the guarded delete
     *  as a background task) and the transaction deadlines. */
    coordination: {
      cleanup?: CustomHostnameCleanupPort | null;
      deadlines?: Partial<CustomDomainDeadlines>;
      /** The per-user verify/refresh budget (H/3 decision 3a). Absent: no
       *  limit (only compositions without it, such as unit fixtures). */
      checkBudget?: CustomDomainCheckBudgetPort | null;
    } | null = null,
  ) {
    this.hostnameCleanup = coordination?.cleanup ?? null;
    this.deadlines = { ...CUSTOM_DOMAIN_DEADLINES, ...coordination?.deadlines };
    this.checkBudget = coordination?.checkBudget ?? null;
  }

  private readonly checkBudget: CustomDomainCheckBudgetPort | null;
  private readonly hostnameCleanup: CustomHostnameCleanupPort | null;
  private readonly deadlines: CustomDomainDeadlines;

  /** Per-published-page Markdown cache (keyed by share id). See
   *  readNoteMarkdown for why. */
  private noteCache = new Map<string, { at: number; text: string }>();

  // --- Route-facing use-cases (ctx + audit live here) ----------------------

  /** The account-log actor of this request (docs/design/
   *  api-token-publishing-profile.md, "Session profile events: account log"):
   *  an API-token principal is the token's own user with its token ID; every
   *  other caller (a browser session, including the legacy principal-less
   *  context and dev bypass) is the signed-in user with `session`. */
  private accountActor(ctx: RequestContext): SecurityAuditActor {
    const principal = ctx.principal;
    return principal?.kind === "apiToken"
      ? { userId: ctx.user.id, principal: { kind: "apiToken", tokenId: principal.tokenId } }
      : { userId: ctx.user.id, principal: { kind: "session" } };
  }

  /** Every user-global profile event (handle bootstrap and change, template,
   *  custom-domain save, verify and refresh) goes to the B/4 account sink
   *  only, bound to the acting user, for sessions and tokens alike (owner
   *  decision 2026-10-05). It is never written to a workspace feed. Best
   *  effort after the write: a failing sink never fails the operation. */
  private emitAccount(ctx: RequestContext, event: AccountSecurityAuditEvent): void {
    try {
      const emit = this.accountAudit?.bindAccount(this.accountActor(ctx));
      // The discarded promise always has a rejection handler.
      if (emit) Promise.resolve(emit(event)).catch(() => { /* Audit delivery never affects the operation. */ });
    } catch { /* Audit delivery never affects the operation. */ }
  }

  private emitAccountEvent(ctx: RequestContext, action: PublishingAuditAction): void {
    this.emitAccount(ctx, { action, outcome: "success" });
  }

  /** J/4.6 (decision 40): the account-sink identity event of a committed
   *  handle or domain change, with the previous and new value. */
  private emitIdentityEvent(ctx: RequestContext, action: PublishingIdentityAuditAction, previous: string | null, next: string | null): void {
    this.emitAccount(ctx, action === "publish.handle.update"
      ? { action, outcome: "success", previous, next: next ?? "" }
      : { action, outcome: "success", previous, next });
  }

  /** A commit-point account event hook. The caller fires it right after the
   *  durable write it records, so a later failure in the same request still
   *  leaves the event, and a write that never committed records none. */
  private accountEventHook(ctx: RequestContext, action: PublishingAuditAction): () => void {
    return () => { this.emitAccountEvent(ctx, action); };
  }

  /** The bootstrap hook: an implicit first handle is an account event for
   *  every caller, fired only when this request inserted the row. */
  private bootstrapAudit(ctx: RequestContext): () => void {
    return this.accountEventHook(ctx, "publish.handle.bootstrap");
  }

  /** POST /api/publish — caller has already run resolvePublicLinkSource.
   *  Owns the PublishCreate audit emission; error classes propagate so
   *  the route keeps its 400/code mapping. */
  async publishPage(ctx: RequestContext, input: {
    filePath: string;
    downloadFilename: string;
    expiresInSeconds: number | null;
  }): Promise<{ created: ShareCreated; pageSlug: string; profile: PublishProfile }> {
    const result = await this.createPage({
      organizationId: ctx.organizationId,
      userId: ctx.user.id,
      userName: ctx.user.name ?? ctx.user.email ?? "",
      filePath: input.filePath,
      downloadFilename: input.downloadFilename,
      expiresInSeconds: input.expiresInSeconds,
    }, this.bootstrapAudit(ctx));
    // The page itself belongs to the bound (affected) workspace.
    void ctx.audit({
      action: AUDIT_ACTIONS.PublishCreate,
      targetType: "file",
      targetId: input.filePath,
      metadata: {
        shareId: result.created.id,
        pageSlug: result.pageSlug,
        expiresAt: result.created.expiresAt?.toISOString() ?? null,
      },
    });
    return result;
  }

  /** DELETE /api/publish/:id — creator-or-admin revocation via
   *  SharesService; missing/unauthorized/already-revoked collapse to
   *  NotFoundError with the publish-specific wording. Kind-scoped: a
   *  download-share id is "not found" here, so this endpoint can never
   *  log PublishRevoke for a download link. */
  async revokePage(ctx: RequestContext, id: string): Promise<ShareRow> {
    const row = await this.sharesService.revoke({
      id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.user.id,
      isAdmin: canManageBilling(ctx.member.role),
      requireKind: "page",
    });
    if (!row) throw new NotFoundError("Page not found");
    void ctx.audit({
      action: AUDIT_ACTIONS.PublishRevoke,
      targetType: "file",
      targetId: row.filePath,
      metadata: { shareId: row.id, pageSlug: row.pageSlug },
    });
    return row;
  }

  /** PUT /api/publish/template — validates + persists the site-wide
   *  template, lazily creating the handle like the pre-refactor route.
   *  The event goes to the account sink only, for every caller. */
  async updateTemplate(ctx: RequestContext, input: RawTemplateInput): Promise<PublishProfile> {
    const profile = await this.setTemplate(
      ctx.user.id,
      ctx.user.name ?? ctx.user.email ?? "",
      input,
      this.bootstrapAudit(ctx),
    );
    this.emitAccountEvent(ctx, "publish.template.update");
    return profile;
  }

  /** PUT /api/publish/profile — snapshot the old handle before setSlug so
   *  the account event records the transition (the forensic detail a hijack
   *  review needs). */
  async updateHandle(ctx: RequestContext, rawSlug: string, reviewed?: ApiTokenActionReviewedState): Promise<PublishProfile> {
    // H/2 defense in depth, narrowed by J/4.6: a token handle change runs only
    // with the reviewed-state verifier of a redeemed approval. Any other token
    // request is refused before any read or write, so it can never be applied
    // even if a later route change reaches here.
    if (ctx.principal?.kind === "apiToken") {
      if (reviewed?.operationId !== "publish.handle.update") throw new CredentialPolicyError("ACTION_REAUTH_REQUIRED");
      return this.updateHandleReviewed(ctx, rawSlug, reviewed);
    }
    const previous = await this.getProfile(ctx.user.id);
    const profile = await this.setSlug(ctx.user.id, rawSlug);
    this.emitIdentityEvent(ctx, "publish.handle.update", previous?.slug ?? null, profile.slug);
    return profile;
  }

  /** PUT /api/publish/domain — save/clear the custom domain. */
  async updateCustomDomain(ctx: RequestContext, domain: string | null, reviewed?: ApiTokenActionReviewedState): Promise<PublishProfile> {
    // H/3 defense in depth, narrowed by J/4.6: saving or clearing the domain
    // routes public content to a host and is proof-required. A token save
    // runs only with the reviewed-state verifier of a redeemed approval; any
    // other token request is refused before any read, write or provider call.
    if (ctx.principal?.kind === "apiToken") {
      if (reviewed?.operationId !== "publish.domain.update") throw new CredentialPolicyError("ACTION_REAUTH_REQUIRED");
      return this.updateCustomDomainReviewed(ctx, domain, reviewed);
    }
    const saved = await this.saveCustomDomain(
      ctx.user.id,
      ctx.user.name ?? ctx.user.email ?? "",
      domain,
      this.bootstrapAudit(ctx),
    );
    // The previous value is the locked row's, read in the save's own
    // transaction; the new value is the normalized hostname (null: clear).
    this.emitIdentityEvent(ctx, "publish.domain.update", saved.previous, saved.next);
    return saved.profile;
  }

  /** POST /api/publish/domain/verify — DNS TXT check → verified mark →
   *  routing refresh (same orchestration as verifyCustomDomain).
   *  The account event fires at the verified mark, for every caller. A token
   *  caller may only re-check an already-verified domain: completing setup
   *  is the person's step (owner decision 2026-10-04). */
  async verifyDomain(ctx: RequestContext): Promise<PublishProfile> {
    return this.verifyCustomDomain(ctx.user.id, this.accountEventHook(ctx, "publish.domain.verify"), {
      requireVerified: ctx.principal?.kind === "apiToken",
      beforeExternalCall: () => this.chargeDomainCheck(ctx.user.id),
    });
  }

  /** POST /api/publish/domain/refresh — re-provision the Cloudflare
   *  custom hostname for an already-verified domain. The account event fires
   *  when the refresh commits (its conditional routing write matched, or
   *  there is no provider to call). A refresh whose write lost a race with a
   *  concurrent domain change records none. */
  async refreshDomainRouting(ctx: RequestContext): Promise<PublishProfile> {
    return this.refreshCustomDomainRouting(ctx.user.id, this.accountEventHook(ctx, "publish.domain.refresh"), {
      beforeExternalCall: () => this.chargeDomainCheck(ctx.user.id),
    });
  }

  /** H/3 decision 3a: charge one unit of the user's custom-domain check
   *  budget, shared by verify and refresh and by sessions and tokens. Called
   *  after authentication, authorization, validation and the profile
   *  preconditions, immediately before the first DNS or provider call, so a
   *  refusal (429) has made no external call and written nothing. A charge
   *  that cannot complete in time is the existing 503 CUSTOM_DOMAIN_BUSY.
   *  That includes a deadline that expires while the charge commits: the
   *  unit may or may not have been consumed, but the check itself certainly
   *  did not run (no DNS, provider call or profile write), so the request is
   *  "definitely not applied" and gets the 503 rather than a 500. */
  private async chargeDomainCheck(userId: string): Promise<void> {
    if (!this.checkBudget) return;
    let result: CustomDomainCheckCharge;
    try {
      result = await this.checkBudget.charge(userId, CUSTOM_DOMAIN_CHECK_BUDGET, createDeadline(this.deadlines.checkBudgetMs));
    } catch (err) {
      if (err instanceof CustomDomainOutcomeUnknownError) throw new CustomDomainBusyError("deadline");
      throw err;
    }
    if (!result.allowed) {
      const seconds = Math.max(1, Math.min(CUSTOM_DOMAIN_CHECK_BUDGET.windowSeconds, Math.ceil(result.retryAfter)));
      throw new CustomDomainCheckRateLimitedError(seconds);
    }
  }

  // --- J/4.6 bound (reviewed) token saves ----------------------------------
  // docs/design/api-token-account-action-descriptors.md §4.5. The approval is
  // already redeemed (decision 4), so the reviewed pre-state is re-verified in
  // the same transaction as the write: lock the profile row, recompute the
  // pre-state IDs with the same pure helper as the impact read, verify, and
  // only then write. Every refusal rolls the whole transaction back and emits
  // nothing; the account event follows the commit.

  private reviewedTransaction(): PublishProfileUnitOfWork {
    // Unreachable in production (no composition supplies a verifier); a
    // missing adapter is a definite "not executed" refusal.
    if (!this.profileTx) throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    return this.profileTx;
  }

  private async updateHandleReviewed(ctx: RequestContext, rawSlug: string, reviewed: ApiTokenActionReviewedState): Promise<PublishProfile> {
    const userId = ctx.user.id;
    // Step 1: invalid input is the ordinary 400, before the transaction.
    const slug = this.normalizeSlug(rawSlug);
    const { previous, row } = await this.reviewedTransaction().run(async ({ profiles }) => {
      const locked = await profiles.lockProfile(userId);
      reviewed.verify(publishPreStateIds("handle", locked));
      const owner = await profiles.findOwnerBySlug(slug);
      if (owner && owner.userId !== userId) throw new SlugTakenError();
      const now = new Date();
      let written: boolean;
      try {
        written = locked
          ? await profiles.updateSlugIfCurrent(userId, locked.slug, slug, now)
          : await profiles.insertSlugIfNoProfile(userId, slug, now);
      } catch (err) {
        if (isUniqueViolation(err)) throw new SlugTakenError();
        throw err;
      }
      // No row matched the reviewed handle, or a concurrent bootstrap won.
      if (!written) throw new ApiTokenActionProofError("ACTION_PROOF_IMPACT_CHANGED");
      return { previous: locked?.slug ?? null, row: await profiles.getProfile(userId) };
    });
    if (!row) throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    this.emitIdentityEvent(ctx, "publish.handle.update", previous, row.slug);
    return profileFromRow(row);
  }

  private async updateCustomDomainReviewed(ctx: RequestContext, raw: string | null, reviewed: ApiTokenActionReviewedState): Promise<PublishProfile> {
    const userId = ctx.user.id;
    const seed = ctx.user.name ?? ctx.user.email ?? "";
    // Step 1: invalid input is the ordinary 400 and never bootstraps anything.
    const domain = raw?.trim() ? normalizeCustomDomain(raw) : null;
    const committed = await this.reviewedTransaction().runWithin(createDeadline(this.deadlines.domainSaveMs), async ({ profiles }) => {
      let locked = await profiles.lockProfile(userId);
      // Decision 44: the bootstrap runs inside this transaction, so every
      // refusal below rolls it back too. A concurrent bootstrap that commits
      // first wins its user-ID conflict and the re-select returns its row.
      let bootstrapped = false;
      if (!locked) {
        await this.deriveProfile(profiles, userId, seed || userId, () => { bootstrapped = true; });
        locked = await profiles.lockProfile(userId);
        if (!locked) throw new SlugTakenError();
      }
      reviewed.verify(publishPreStateIds("domain", locked));
      if (domain) {
        const verifiedOwner = await profiles.findVerifiedDomainOwner(domain);
        if (verifiedOwner && verifiedOwner.userId !== userId) throw new CustomDomainTakenError();
      }
      // The session save's decision, with the locked row as `existing`.
      const previous = await this.applyCustomDomainSave(profiles, userId, locked, domain);
      return { previous: locked.customDomain, previousHostnameId: previous, bootstrapped,
        row: await profiles.getProfile(userId) };
    });
    if (!committed.row) throw new ApiTokenActionProofError("ACTION_PROOF_UNAVAILABLE");
    if (committed.bootstrapped) this.emitAccountEvent(ctx, "publish.handle.bootstrap");
    this.emitIdentityEvent(ctx, "publish.domain.update", committed.previous, domain);
    // Step 7: after the commit, the ID read under the lock goes through the
    // same guarded delete as the session save, as a background task. The
    // response and the emitted event are unchanged; an object left behind is
    // reported by the reconciler (which never deletes).
    this.scheduleHostnameRelease(userId, committed.previous, committed.previousHostnameId);
    return profileFromRow(committed.row);
  }

  // --- Handle (publish_profile) -------------------------------------------

  /** The user's publishing handle + template, or null if they haven't set one. */
  async getProfile(userId: string): Promise<PublishProfile | null> {
    const row = await this.profileRepo.getProfile(userId);
    if (!row) return null;
    return profileFromRow(row);
  }

  customDomainCnameTarget(): string | null {
    return this.customHostnameProvider?.cnameTarget ?? null;
  }

  /** The template a published page should render with, resolved by the page's
   *  creator. Falls back to {@link DEFAULT_TEMPLATE} when the creator has no
   *  profile row (e.g. a page created before handles existed). */
  async getTemplateForUser(userId: string): Promise<PublishTemplate> {
    const profile = await this.getProfile(userId);
    return profile?.template ?? DEFAULT_TEMPLATE;
  }

  /** Validate + persist the user's site-wide template. Lazily creates a handle
   *  (template editing implies a public presence). Throws InvalidTemplateError
   *  on bad input. */
  async setTemplate(userId: string, seed: string, input: RawTemplateInput, onProfileCreated?: () => void): Promise<PublishProfile> {
    const template = normalizeTemplate(input);
    await this.ensureProfile(userId, seed || userId, onProfileCreated);
    await this.profileRepo.updateTemplate(userId, {
      siteTitle: template.siteTitle,
      theme: template.theme,
      accent: template.accent,
      font: template.font,
      colorScheme: template.colorScheme,
      showFooter: template.showFooter,
    }, new Date());
    const profile = await this.getProfile(userId);
    // ensureProfile guarantees a row exists, so this is non-null.
    return profile!;
  }

  /** Validate + normalize a requested handle. Throws InvalidSlugError. */
  normalizeSlug(raw: string): string {
    const slug = raw.trim().toLowerCase();
    if (!isValidPublishHandle(slug)) throw new InvalidSlugError();
    return slug;
  }

  /** Set (or change) the user's handle. Throws SlugTakenError on collision
   *  with another user, InvalidSlugError on a bad format. */
  async setSlug(userId: string, raw: string): Promise<PublishProfile> {
    const slug = this.normalizeSlug(raw);
    const owner = await this.profileRepo.findOwnerBySlug(slug);
    if (owner && owner.userId !== userId) throw new SlugTakenError();
    const now = new Date();
    try {
      await this.profileRepo.upsertSlug(userId, slug, now);
    } catch (err) {
      // Lost the check-then-act race against another user claiming the same
      // slug: the unique index on `slug` rejects with 23505. Map it to the
      // documented 409 instead of leaking a raw 500.
      if ((err as { code?: string }).code === "23505") throw new SlugTakenError();
      throw err;
    }
    const profile = await this.getProfile(userId);
    return profile!;
  }

  /** Validate + persist an optional custom domain. Saving a new domain resets
   *  verification and returns the DNS TXT token the user must publish. */
  async setCustomDomain(userId: string, seed: string, raw: string | null | undefined): Promise<PublishProfile> {
    return (await this.saveCustomDomain(userId, seed, raw)).profile;
  }

  /** {@link setCustomDomain} plus what the account event records: the
   *  locked row's previous hostname and the normalized new one. `onProfileCreated`
   *  fires after the commit, only when this save's transaction inserted the
   *  profile (the bootstrap commits even when the domain is taken). */
  private async saveCustomDomain(
    userId: string,
    seed: string,
    raw: string | null | undefined,
    onProfileCreated?: () => void,
  ): Promise<{ profile: PublishProfile; previous: string | null; next: string | null }> {
    const domain = raw?.trim() ? normalizeCustomDomain(raw) : null;
    let bootstrapped = false;
    // One transaction with one total deadline (decisions R15, R22, R26): the
    // first-use bootstrap, the FOR UPDATE row lock, the verified-owner check
    // and the write. Any busy outcome rolls all of it back, so a 503 means
    // nothing was written. The save decides on the locked row (reconciliation
    // design section 5, rule 3); a stale same-domain save can never restore a
    // claim.
    const committed = await this.profileTransaction().runWithin(createDeadline(this.deadlines.domainSaveMs), async ({ profiles }) => {
      bootstrapped = false;
      await this.deriveProfile(profiles, userId, seed || userId, () => { bootstrapped = true; });
      const locked = await profiles.lockProfile(userId);
      // The bootstrap above guarantees a row; only a concurrent user
      // deletion removes it.
      if (!locked) throw new NotFoundError("Publishing profile not found");
      if (domain) {
        const verifiedOwner = await profiles.findVerifiedDomainOwner(domain);
        // Session behavior unchanged: a 409 keeps the bootstrapped handle
        // (it commits; no domain column is written), as before.
        if (verifiedOwner && verifiedOwner.userId !== userId) return { taken: true as const };
      }
      return {
        taken: false as const,
        previous: locked.customDomain,
        previousHostnameId: await this.applyCustomDomainSave(profiles, userId, locked, domain),
      };
    });
    if (bootstrapped) onProfileCreated?.();
    if (committed.taken) throw new CustomDomainTakenError();
    this.scheduleHostnameRelease(userId, committed.previous, committed.previousHostnameId);
    return { profile: (await this.getProfile(userId))!, previous: committed.previous, next: domain };
  }

  /** The locked-row domain save shared by the session save and the J/4.6
   *  bound save. Same domain: a no-op on every claim column (only
   *  `updated_at`). Different domain or clear: the new hostname or NULL, a
   *  new token or NULL, and every verification and routing column NULL, so
   *  no claim is created. Returns the previously stored provider hostname
   *  ID that the change released, if any. */
  private async applyCustomDomainSave(
    profiles: PublishProfileTransactionPort,
    userId: string,
    locked: PublishProfileRecord,
    domain: string | null,
  ): Promise<string | null> {
    const now = new Date();
    if (domain && locked.customDomain === domain) {
      await profiles.touchProfile(userId, now);
      return null;
    }
    try {
      await profiles.updateCustomDomain(userId, {
        customDomain: domain,
        customDomainVerificationToken: domain ? newCustomDomainToken() : null,
        customDomainVerifiedAt: null,
        ...emptyCustomHostnameState(),
      }, now);
    } catch (err) {
      if (isUniqueViolation(err)) throw new CustomDomainTakenError();
      throw err;
    }
    return locked.customDomainCloudflareHostnameId;
  }

  /** The inline cleanup (decision R17): the previously stored ID goes
   *  through the guarded delete as a registered background task, after the
   *  save committed. No sweep mode affects it. */
  private scheduleHostnameRelease(userId: string, previousHostname: string | null, previousHostnameId: string | null): void {
    if (!previousHostnameId || !this.customHostnameProvider) return;
    if (!previousHostname || !this.hostnameCleanup) {
      // The guarded delete needs the hostname to re-check ownership; without
      // it (or without a cleanup port) the object is left for the report.
      console.warn("Previous Cloudflare custom hostname left in place after custom-domain update", {
        userId, hostnameId: previousHostnameId,
      });
      return;
    }
    this.hostnameCleanup.scheduleRelease(previousHostname, previousHostnameId);
  }

  private profileTransaction(): PublishProfileUnitOfWork {
    if (!this.profileTx) throw new CustomDomainBusyError("unavailable");
    return this.profileTx;
  }

  /** Create or refresh the Cloudflare custom hostname after Filestor TXT
   *  ownership verification has succeeded. Provider failures are persisted on
   *  the profile and returned so the UI can show a retryable routing state. */
  async refreshCustomDomainRouting(
    userId: string,
    onRefreshed?: () => void,
    options: { beforeExternalCall?: () => Promise<void> } = {},
  ): Promise<PublishProfile> {
    const profile = await this.getProfile(userId);
    if (!profile?.customDomain) {
      throw new InvalidCustomDomainError("Save a custom domain before refreshing routing");
    }
    if (!profile.customDomainVerifiedAt) {
      throw new CustomDomainVerificationError("Verify the DNS TXT record before refreshing routing");
    }
    if (!profile.customDomainVerificationToken) {
      // A verified row always carries its token; nothing to pin otherwise.
      throw new InvalidCustomDomainError("Save a custom domain before refreshing routing");
    }
    if (!this.customHostnameProvider) { onRefreshed?.(); return profile; }
    // The check budget (H/3 decision 3a), after every precondition and before
    // the provider call; a no-provider refresh makes no external call.
    await options.beforeExternalCall?.();

    // Every persist is pinned to the epoch this refresh started from
    // (section 5, rule 3): a save, clear, re-save or re-verify meanwhile
    // makes it match nothing.
    const epoch: CustomDomainEpoch = {
      domain: profile.customDomain,
      token: profile.customDomainVerificationToken,
      verifiedAt: profile.customDomainVerifiedAt,
    };
    const storedId = profile.customDomainCloudflareHostnameId;
    let outcome: { kind: "state"; state: CustomHostnameState } | { kind: "refused"; storedId: string | null } | { kind: "error"; message: string };
    try {
      const state = await this.customHostnameProvider.provisionOrRefresh({
        hostname: profile.customDomain,
        existingHostnameId: storedId,
        userId,
      });
      // Rule 4 also holds here, for any provider: an object whose lifecycle
      // is not present and allow-listed is never stored.
      outcome = customHostnameAdoptable(state)
        ? { kind: "state", state }
        : { kind: "refused", storedId: state.id === storedId ? storedId : null };
    } catch (err) {
      outcome = err instanceof CustomHostnameLifecycleRefusedError
        ? { kind: "refused", storedId: err.source === "stored" && err.hostnameId === storedId ? storedId : null }
        : { kind: "error", message: routingErrorMessage(err) };
    }
    const persisted = await this.profileTransaction().runWithin(createDeadline(this.deadlines.routingPersistMs), ({ profiles }) => {
      const now = new Date();
      if (outcome.kind === "state") {
        return profiles.persistRoutingState(userId, epoch, routingStateColumns(outcome.state), now);
      }
      if (outcome.kind === "refused") {
        // The profile's own stored object is in teardown (or unclassifiable):
        // clear it with the stale routing fields; a later refresh provisions
        // anew. A created or adopted object is simply not stored.
        return outcome.storedId
          ? profiles.clearTeardownRouting(userId, epoch, outcome.storedId, CUSTOM_HOSTNAME_RESET_MESSAGE, now)
          : profiles.persistRoutingError(userId, epoch, CUSTOM_HOSTNAME_RESET_MESSAGE, now);
      }
      return profiles.persistRoutingError(userId, epoch, outcome.message, now);
    });
    if (persisted) onRefreshed?.();
    return (await this.getProfile(userId))!;
  }

  /** Check the configured DNS TXT record and mark the custom domain verified
   *  when it contains the current token. `onVerified` fires once, right after
   *  the conditional verified mark commits (never on a DNS miss or a
   *  concurrent domain change), before the routing refresh.
   *  `requireVerified` refuses a domain that this same profile read shows
   *  as not yet verified, before any DNS lookup, mark or provider call. The
   *  conditional mark below (domain + token) then fails on any concurrent
   *  domain change, because a changed domain always gets a new token. */
  async verifyCustomDomain(
    userId: string,
    onVerified?: () => void,
    options: { requireVerified?: boolean; beforeExternalCall?: () => Promise<void> } = {},
  ): Promise<PublishProfile> {
    const profile = await this.getProfile(userId);
    if (!profile?.customDomain || !profile.customDomainVerificationToken) {
      throw new InvalidCustomDomainError("Save a custom domain before verifying it");
    }
    if (options.requireVerified && !profile.customDomainVerifiedAt) {
      throw new CustomDomainSetupIncompleteError();
    }
    // The check budget (H/3 decision 3a), after every precondition and before
    // the DNS lookup. One charge covers the whole verify, including its
    // trailing routing refresh.
    await options.beforeExternalCall?.();
    const recordName = customDomainVerificationRecord(profile.customDomain);
    const expected = customDomainVerificationValue(profile.customDomainVerificationToken);
    let records: string[] = [];
    try {
      const txt = await this.txtResolver(recordName);
      records = txt.map((parts) => parts.join(""));
    } catch {
      records = [];
    }
    if (!records.includes(expected)) throw new CustomDomainVerificationError();

    // The verified mark is the only write that creates a hostname claim: it
    // takes the hostname lock, then its conditional UPDATE, in one
    // transaction with a total deadline (section 5, rule 3). A busy mark
    // rolls back: verify is definitely not applied (503).
    const domain = profile.customDomain;
    const token = profile.customDomainVerificationToken;
    try {
      const updated = await this.profileTransaction().runWithin(
        createDeadline(this.deadlines.verifiedMarkMs),
        ({ profiles }) => profiles.markDomainVerified(userId, domain, token, new Date()),
        { hostnameLock: domain },
      );
      if (!updated) {
        throw new CustomDomainVerificationError("Custom domain changed during verification; try again");
      }
    } catch (err) {
      if (err instanceof CustomDomainVerificationError || err instanceof CustomDomainBusyError) throw err;
      if (isUniqueViolation(err)) throw new CustomDomainTakenError();
      throw err;
    }
    onVerified?.();
    // Decision R18: after the mark committed, a busy routing persist is
    // logged and verify answers 200 with the profile as stored (verified,
    // routing possibly pending). The client may refresh.
    try {
      return await this.refreshCustomDomainRouting(userId);
    } catch (err) {
      if (!(err instanceof CustomDomainBusyError) && !(err instanceof CustomDomainOutcomeUnknownError)) throw err;
      console.warn("Custom-domain routing persist was busy after the verified mark; verify succeeded with the routing as stored", {
        userId, reason: err instanceof CustomDomainBusyError ? err.reason : "commit",
      });
      return (await this.getProfile(userId))!;
    }
  }

  /** Ensure the user has a handle, deriving one from a seed (name/email
   *  local-part) on first publish. Idempotent; collisions get a numeric
   *  suffix. Returns the existing handle if already set.
   *
   *  Insert-if-absent, never upsert: a bootstrap racing another bootstrap
   *  (two first publishes, possibly from different workspaces) or an
   *  explicit handle change must not overwrite the row that won. Each
   *  attempt re-reads; an absent row after the insert means only that
   *  another user holds the candidate slug. `onCreated` fires once, only
   *  when this call's insert created the row (never for an existing or a
   *  concurrent winner's row). */
  async ensureProfile(userId: string, seed: string, onCreated?: () => void): Promise<PublishProfile> {
    return profileFromRow(await this.deriveProfile(this.profileRepo, userId, seed, onCreated));
  }

  /** ensureProfile's statements on a given executor: the pooled repository
   *  (every session and unbound caller, unchanged) or the bound domain save's
   *  transaction (J/4.6 decision 44). */
  private async deriveProfile(
    repo: Pick<PublishProfileTransactionPort, "getProfile" | "listOccupiedSlugs" | "insertProfileIfAbsent">,
    userId: string,
    seed: string,
    onCreated?: () => void,
  ): Promise<PublishProfileRecord> {
    const existing = await repo.getProfile(userId);
    if (existing) return existing;
    const base = slugify(seed) || "user";
    const candidates = Array.from({ length: 50 }, (_, i) => {
      const candidate = i === 0 ? base : `${base}-${i + 1}`;
      // A reserved seed ("admin", "api", …) must fall back like an invalid
      // one — normalizeSlug rejects it with InvalidSlugError, which would
      // fail the user's every first publish.
      return isValidPublishHandle(candidate) ? candidate : `user-${i + 1}`;
    });
    const occupied = new Set(await repo.listOccupiedSlugs(candidates));
    // Astronomically unlikely last resort: a userId-derived handle, validated
    // exactly like an explicit one.
    const fallback = () => this.normalizeSlug(`user-${userId.slice(0, 8).toLowerCase()}`);
    for (const slug of [...candidates.filter((candidate) => !occupied.has(candidate)), null]) {
      if (await repo.insertProfileIfAbsent(userId, slug ?? fallback(), new Date())) onCreated?.();
      const profile = await repo.getProfile(userId);
      if (profile) return profile;
    }
    throw new SlugTakenError();
  }

  // --- Creating a page -----------------------------------------------------

  /**
   * Publish `filePath` as a web page. Derives a pretty pageSlug from the note
   * title (falling back to the filename), deduped against the publisher's
   * other live pages, ensures the user has a handle, and mints a page token.
   * R2/S3-only enforcement + canWriteFiles gating happen in the route.
   */
  async createPage(input: {
    organizationId: string;
    userId: string;
    userName: string;
    filePath: string;
    downloadFilename: string;
    expiresInSeconds: number | null;
  }, onProfileCreated?: () => void): Promise<{ created: ShareCreated; pageSlug: string; profile: PublishProfile }> {
    // Read the note up front so the slug can be title-derived. Resolution by
    // (org, path) is fine here — it's the note being published.
    const noteText = (await this.r2Storage.readSnippet(
      input.organizationId, input.filePath, MAX_NOTE_BYTES,
    )) ?? "";
    const title = titleFromNote(noteText) ?? stripMdExt(input.downloadFilename);
    const profile = await this.ensureProfile(input.userId, input.userName || input.organizationId, onProfileCreated);
    const pageSlug = await this.uniquePageSlug(input.userId, title || input.downloadFilename);

    const created = await this.sharesService.create({
      organizationId: input.organizationId,
      userId: input.userId,
      filePath: input.filePath,
      downloadFilename: input.downloadFilename,
      expiresInSeconds: input.expiresInSeconds,
      kind: "page",
      pageSlug,
    });
    return { created, pageSlug, profile };
  }

  /** A pageSlug unique among the publisher's live pages. Slugifies the seed,
   *  then appends -2, -3, … until free. */
  async uniquePageSlug(userId: string, seed: string): Promise<string> {
    const base = slugify(seed) || "note";
    const candidates = Array.from(
      { length: 200 },
      (_, i) => i === 0 ? base : `${base}-${i + 1}`,
    );
    const occupied = new Set(await this.shareRepo.listOccupiedPageSlugs(userId, candidates));
    const available = candidates.find((candidate) => !occupied.has(candidate));
    if (available) return available;
    return `${base}-${Date.now()}`;
  }

  /** Page shares created by this user in this org, newest first. */
  async listPages(organizationId: string, userId: string): Promise<ShareRow[]> {
    return this.shareRepo.listPages(organizationId, userId);
  }

  /** Domain data for an owner's listing; DTO and URL shaping stay in presenters. */
  async listOwnPages(organizationId: string, userId: string) {
    const [rows, profile] = await Promise.all([
      this.listPages(organizationId, userId),
      this.getProfile(userId),
    ]);
    return { rows, profile, cnameTarget: this.customDomainCnameTarget() };
  }

  // --- Public resolution ---------------------------------------------------

  /** Resolve a canonical page token → share + root. Kind-filtered so a
   *  download token can't be rendered as a page. */
  async consumeByToken(token: string): Promise<{ share: ShareRow; root: Root }> {
    return this.sharesService.consumeWithRoot(token, "page");
  }

  /** Resolve a pretty alias (userSlug + pageSlug) → share + root. Mirrors the
   *  validity checks in SharesService.consumeWithRoot (revoked/expired/
   *  org-drift) and collapses every miss to ShareNotFoundError. */
  async consumeBySlug(
    userSlug: string,
    pageSlug: string,
  ): Promise<{ share: ShareRow; root: Root }> {
    const slug = userSlug.trim().toLowerCase();
    const hit = await this.shareRepo.findPageByProfileSlug(slug, pageSlug);
    return this.resolveAliasHit(hit, false);
  }

  /** Resolve a verified custom-domain page alias → share + root. */
  async consumeByDomain(
    customDomain: string,
    pageSlug: string,
  ): Promise<{ share: ShareRow; root: Root }> {
    const domain = normalizeCustomDomainForLookup(customDomain);
    if (!domain) throw new ShareNotFoundError();
    const hit = await this.shareRepo.findPageByVerifiedDomain(domain, pageSlug);
    return this.resolveAliasHit(hit, true);
  }

  /** Shared public-alias validation. Slug and domain resolution apply the
   *  same routable-domain and tenant-drift predicates; every miss
   *  collapses to ShareNotFoundError. */
  private resolveAliasHit(
    hit: ProfileAliasHit | null,
    requireRoutableDomain: boolean,
  ): { share: ShareRow; root: Root } {
    if (!hit) throw new ShareNotFoundError();
    if (requireRoutableDomain && !customDomainIsRoutable({
      customDomainVerifiedAt: hit.customDomainVerifiedAt,
      customDomainCloudflareHostnameId: hit.customDomainCloudflareHostnameId,
      customDomainCloudflareStatus: hit.customDomainCloudflareStatus,
      customDomainCloudflareSslStatus: hit.customDomainCloudflareSslStatus,
      customDomainCloudflareError: hit.customDomainCloudflareError,
    }, this.customDomainCnameTarget())) {
      throw new ShareNotFoundError();
    }
    if (hit.root.organizationId !== hit.share.organizationId) throw new ShareNotFoundError();
    return { share: hit.share, root: hit.root };
  }

  private resolvePublicPage(reference: PublicPageReference) {
    switch (reference.kind) {
      case "token": return this.consumeByToken(reference.token);
      case "slug": return this.consumeBySlug(reference.slug, reference.pageSlug);
      case "domain": return this.consumeByDomain(reference.domain, reference.pageSlug);
    }
  }

  async readPublicPage(reference: PublicPageReference) {
    const { root, share } = await this.resolvePublicPage(reference);
    const content = await this.getPageContent(root, share);
    // Count only successful page reads, never assets; delivery is best effort.
    void this.recordView(share.id).catch((error) => {
      console.warn("publish recordView failed (non-fatal)", { id: share.id, err: (error as Error).message });
    });
    return content;
  }

  async openPublicPageImage(reference: PublicPageReference, requestedPath: string, signal: AbortSignal) {
    const { root, share } = await this.resolvePublicPage(reference);
    const path = await this.authorizedAssetPath(root, share, requestedPath);
    const type = publishedImageType(path);
    if (!type) throw new ShareNotFoundError();
    try {
      return { type, body: await this.r2Storage.openImageForRoot(root, path, signal) };
    } catch {
      throw new ShareNotFoundError();
    }
  }

  async signPublicPageAsset(reference: PublicPageReference, requestedPath: string): Promise<string> {
    const { root, share } = await this.resolvePublicPage(reference);
    return this.signReferencedAsset(root, share, requestedPath);
  }

  // --- Rendering + assets --------------------------------------------------

  /** The note's Markdown, read root-pinned (no path re-resolution). Throws
   *  ShareNotFoundError if the note no longer exists at its snapshot path.
   *
   *  Short-TTL cached per published page (by share id): one page view fans
   *  out into 1 render read + 1 asset read per embedded image, all of which
   *  call this — without the cache that's an N+1 of full-note R2 GETs per
   *  load. The TTL bounds how stale a just-edited note can render (mirrors
   *  the notes-graph cache); a publish token's file_path is immutable, so
   *  the only thing that changes under a key is the note's content. */
  async readNoteMarkdown(root: Root, share: ShareRow): Promise<string> {
    const now = Date.now();
    const cached = this.noteCache.get(share.id);
    if (cached && now - cached.at < NOTE_CACHE_TTL_MS) return cached.text;
    const text = await this.r2Storage.readTextForRoot(root, share.filePath, MAX_NOTE_BYTES);
    if (text === null) throw new ShareNotFoundError();
    // Drop expired entries before inserting so the cache can't grow without
    // bound under a flood of distinct published pages.
    for (const [k, v] of this.noteCache) {
      if (now - v.at >= NOTE_CACHE_TTL_MS) this.noteCache.delete(k);
    }
    this.noteCache.set(share.id, { at: now, text });
    return text;
  }

  /** The rendered-page payload: a human title, the raw Markdown (the client
   *  strips frontmatter and renders), and the publisher's site-wide template. */
  async getPageContent(
    root: Root,
    share: ShareRow,
  ): Promise<{ title: string; markdown: string; expiresAt: Date | null; template: PublishTemplate }> {
    const markdown = await this.readNoteMarkdown(root, share);
    const title = titleFromNote(markdown) ?? stripMdExt(share.downloadFilename);
    const template = await this.getTemplateForUser(share.createdByUserId);
    return { title, markdown, expiresAt: share.expiresAt, template };
  }

  /**
   * Verify that `requestedRelPath` (a note-relative asset path, as authored
   * in the Markdown) is one of the assets the note actually references, then
   * return a presigned inline URL for it. Re-reads the *current* note so
   * edits that add images keep working. Any non-referenced path collapses to
   * ShareNotFoundError — a publish token can never be used to pull arbitrary
   * files out of the root.
   *
   * Being referenced is necessary but NOT sufficient: asset targets are
   * note-relative and may contain `..`, so on a restricted root the resolved
   * path is re-checked against the publisher's live read scope (see
   * {@link publisherCanRead}). Only editor/admin/owner can publish, and they
   * read the whole org — but the page outlives their role: a publisher later
   * demoted to viewer with a grant on `data/team-a` must not keep serving
   * `![](../team-b/salaries.xlsx)` anonymously when `/api/files/download`
   * would now refuse them (and one who left the org fails closed).
   */
  async signReferencedAsset(
    root: Root,
    share: ShareRow,
    requestedRelPath: string,
    expiresInSeconds = 300,
  ): Promise<string> {
    const requestedFull = await this.authorizedAssetPath(root, share, requestedRelPath);
    const filename = requestedFull.slice(requestedFull.lastIndexOf("/") + 1);
    try {
      return await this.r2Storage.getInlineUrlForRoot(root, requestedFull, filename, expiresInSeconds);
    } catch {
      // A referenced ref can still fail to sign — e.g. a `..` that escapes
      // root.path, a non-canonical path, or the object being gone. Collapse
      // to the same 404 anonymous callers see for everything else rather
      // than surfacing a 500. This deliberately also masks transient infra
      // errors (e.g. R2 unavailable) as 404 — acceptable for the anonymous
      // "can't distinguish state" model, same as the share-download flow.
      throw new ShareNotFoundError();
    }
  }

  private async authorizedAssetPath(root: Root, share: ShareRow, requestedRelPath: string): Promise<string> {
    const noteText = await this.readNoteMarkdown(root, share);
    const allowed = this.referencedAssetPaths(noteText, share.filePath);
    const noteDir = share.filePath.slice(0, Math.max(0, share.filePath.lastIndexOf("/")));
    const requestedFull = joinStoragePath(noteDir, requestedRelPath);
    if (!allowed.has(requestedFull)) throw new ShareNotFoundError();
    if (!(await this.publisherCanRead(root, share, requestedFull))) throw new ShareNotFoundError();
    return requestedFull;
  }

  /** Record a page view (fire-and-forget from the public read use case).
   *  Failure here must never fail the render — the caller voids it. */
  async recordView(shareId: string): Promise<void> {
    await this.sharesService.recordAccess(shareId);
  }

  /**
   * Containment check for the asset allowlist on `read_mode = 'restricted'`
   * roots: does the page's publisher *still* have read access to the resolved
   * asset path?
   *
   * Open roots short-circuit to `true` — every org member can read the whole
   * root there, so a referenced asset is by definition inside the publisher's
   * scope and this costs nothing on the common path. On a restricted root the
   * check is live rather than snapshotted at publish time, so revoking a group
   * ACL immediately stops the corresponding assets from being served.
   *
   * A publisher who has left the org (no member row) fails closed.
   */
  private async publisherCanRead(root: Root, share: ShareRow, fullPath: string): Promise<boolean> {
    if (root.readMode !== "restricted") return true;
    const role = await this.orgRepo.memberRole(share.organizationId, share.createdByUserId);
    if (!role) return false;
    return this.aclService.canReadPath(
      share.organizationId,
      share.createdByUserId,
      role,
      fullPath,
    );
  }

  /** Full storage paths of every local asset the note references, resolved
   *  against the note's own directory. */
  referencedAssetPaths(noteText: string, noteFullPath: string): Set<string> {
    const noteDir = noteFullPath.slice(0, Math.max(0, noteFullPath.lastIndexOf("/")));
    const out = new Set<string>();
    for (const ref of extractAssetRefs(noteText)) {
      out.add(joinStoragePath(noteDir, ref));
    }
    return out;
  }
}

// --- pure helpers (exported for tests) -------------------------------------

/** A unique violation (23505), possibly wrapped by the driver or ORM. */
function isUniqueViolation(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (code === "23505") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function emptyCustomHostnameState() {
  return {
    customDomainCloudflareHostnameId: null,
    customDomainCloudflareStatus: null,
    customDomainCloudflareSslStatus: null,
    customDomainCloudflareOwnershipRecordName: null,
    customDomainCloudflareOwnershipRecordValue: null,
    customDomainCloudflareLastCheckedAt: null,
    customDomainCloudflareError: null,
  };
}

function routingStateColumns(state: CustomHostnameState) {
  return {
    customDomainCloudflareHostnameId: state.id,
    customDomainCloudflareStatus: state.status,
    customDomainCloudflareSslStatus: state.sslStatus,
    customDomainCloudflareOwnershipRecordName: state.ownershipVerificationName,
    customDomainCloudflareOwnershipRecordValue: state.ownershipVerificationValue,
    customDomainCloudflareError: routingStateError(state),
  };
}

function routingStateError(state: CustomHostnameState): string | null {
  const errors = [...state.verificationErrors, ...state.sslValidationErrors].filter(Boolean);
  return errors.length > 0 ? errors.join("; ") : null;
}

function routingErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  return "Cloudflare custom hostname request failed";
}

function newCustomDomainToken(): string {
  return randomToken(24);
}

/** Turn arbitrary text into a URL-safe slug: lowercase, non-alphanumerics to
 *  hyphens, collapsed, trimmed, capped at 60 chars. */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

function stripMdExt(name: string): string {
  return name.replace(/\.(md|markdown)$/i, "");
}

const H1_RE = /^#[ \t]+(.+?)[ \t]*#*[ \t]*$/m;

/** The page title: the frontmatter `title`, else the first body H1, else null.
 *  Both read through the shared note grammar, so a `title:` line in the body
 *  is text and a frontmatter comment or fenced `#` line is never the H1
 *  (docs/design/notes-crlf-frontmatter.md). The masked text only locates the
 *  H1 — masking is length-preserving — and its text is read from the source,
 *  so inline code in the heading is kept. */
function titleFromNote(text: string): string | null {
  const { title } = parseFrontmatter(text);
  if (title) return title;
  const located = maskNonText(text).match(H1_RE);
  if (!located || located.index === undefined) return null;
  const h1 = text.slice(located.index, located.index + located[0].length).match(H1_RE);
  return h1?.[1].trim() || null;
}
