import { apiTokenActionProofGate, apiTokenActionReviewedState, apiTokenUnavailable } from "../middleware/api-token-boundary";
import { Elysia, t } from "elysia";
import type { PublishedPageCreated } from "@filestor/shared/contracts";
import type { Auth } from "../auth";
import { createAuthPlugin, type AuthPluginDeps } from "../middleware/auth-macro";
import {
  PublishService,
  type PublicPageReference,
  InvalidSlugError,
  SlugTakenError,
  InvalidTemplateError,
  CustomDomainTakenError,
  CustomDomainVerificationError,
  CustomDomainRoutingError,
  CustomDomainSetupIncompleteError,
} from "../services/publish.service";
import { InvalidCustomDomainError } from "../utils/publish-domain";
import { customDomainBusyResponse, customDomainCheckLimitedResponse } from "../middleware/custom-domain-busy";
import {
  ProviderUnsupportedError,
} from "../services/shares.service";
import type { BillingWriteGate } from "../services/access-policy.service";
import type { FileSystemService } from "../services/filesystem.service";
import { type AuditService } from "../services/audit.service";
import { NotFoundError } from "../services/errors";
import { toListedPage, toOwnPageListing, toProfileResponse, toPublicPage } from "./presenters/share.presenter";
import {
  createPublicLinkRateLimiter,
  resolvePublicLinkSource,
  resolvePublicLinkOr404,
  validatePublicLinkExpiry,
} from "../middleware/public-link-adapter";
import { publicAppBaseUrl } from "../utils/public-url";
import type { ApiTokenRoutePolicy } from "../services/api-token-access-policy.service";

// H/1 policies (docs/design/api-token-publishing-pages.md). Listing and
// creating cross into the caller's user-global publishing profile, so they
// require the page grant AND the explicit account publishing grant. Page-only
// revocation narrows exposure and keeps C/3's links:revoke.
const TOKEN_PAGES_LIST = { detail: { "x-filestor-api-token": {
  mode: "publishing-page", operation: "publish.pages.list",
  scopes: ["publishing:pages:read", "account:publishing:read"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_PAGES_CREATE = { detail: { "x-filestor-api-token": {
  mode: "publishing-page", operation: "publish.pages.create",
  scopes: ["publishing:pages:create", "account:publishing:manage"], permission: { files: ["write"] },
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_PAGE_REVOKE = { detail: { "x-filestor-api-token": {
  mode: "workspace", scopes: ["links:revoke"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

// H/2 policies (docs/design/api-token-publishing-profile.md): the token user's
// own global profile, with one exact account grant each and strict bound
// billing. A handle change is a public identity/URL change: proof-required,
// gated by J/4.2's hook. With the optional J/4 composition the J/4.6
// account-scope descriptor gives it the continuation; without it the gate
// keeps the bare ACTION_REAUTH_REQUIRED. The template is presentation only.
const TOKEN_PROFILE_GET = { detail: { "x-filestor-api-token": {
  mode: "publishing-account", operation: "publish.profile.get",
  scopes: ["account:publishing:read"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_TEMPLATE_UPDATE = { detail: { "x-filestor-api-token": {
  mode: "publishing-account", operation: "publish.template.update",
  scopes: ["account:publishing:manage"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_HANDLE_UPDATE = { detail: { "x-filestor-api-token": {
  mode: "publishing-account", operation: "publish.handle.update",
  scopes: ["account:publishing:manage"], permission: null,
  billing: "strict", humanProof: "required",
} satisfies ApiTokenRoutePolicy }, beforeHandle: apiTokenActionProofGate };

// H/3 policies (docs/design/api-token-publishing-domain.md): saving or
// clearing the custom domain routes public content to a host, so it is
// proof-required like the handle (the gate reads the body its J/4.6
// descriptor binds). Verify and refresh only advance the saved hostname's
// own DNS/routing status: account grant alone, no proof.
const TOKEN_DOMAIN_UPDATE = { detail: { "x-filestor-api-token": {
  mode: "publishing-account", operation: "publish.domain.update",
  scopes: ["account:publishing:manage"], permission: null,
  billing: "strict", humanProof: "required",
} satisfies ApiTokenRoutePolicy }, beforeHandle: apiTokenActionProofGate };

const TOKEN_DOMAIN_VERIFY = { detail: { "x-filestor-api-token": {
  mode: "publishing-account", operation: "publish.domain.verify",
  scopes: ["account:publishing:manage"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

const TOKEN_DOMAIN_REFRESH = { detail: { "x-filestor-api-token": {
  mode: "publishing-account", operation: "publish.domain.refresh",
  scopes: ["account:publishing:manage"], permission: null,
  billing: "strict", humanProof: "not-required",
} satisfies ApiTokenRoutePolicy } };

/**
 * Authenticated publish management:
 *   POST   /api/publish              — publish a note as a web page
 *   GET    /api/publish              — list my published pages
 *   DELETE /api/publish/:id          — unpublish (creator OR admin)
 *   GET    /api/publish/profile      — my publishing handle (slug)
 *   PUT    /api/publish/profile      — set/change my handle
 *   POST   /api/publish/domain/refresh — refresh custom-domain routing state
 */
export function createPublishRoutes(
  auth: Auth,
  publishService: PublishService,
  fsService: FileSystemService,
  auditService: AuditService,
  authDeps: AuthPluginDeps,
  billingWriteGate: BillingWriteGate,
) {
  return new Elysia()
    .use(createAuthPlugin(auth, auditService, authDeps))
    .post(
      "/api/publish",
      async ({ authenticate, body, set }) => {
        const ctx = await authenticate();
        const { organizationId, member, billingAuthorized } = ctx;
        if (!validatePublicLinkExpiry(body.expiresInSeconds, set)) {
          return { error: "Invalid expiry option" };
        }
        const source = await resolvePublicLinkSource({
          organizationId, member, billingAuthorized, path: body.path,
          fsService, billingWriteGate, set, requireMarkdown: true,
          missingMessage: "Note not found",
          nonFileMessage: "Only files can be published",
        });
        if (!source.ok) return source.response;
        try {
          const { created, pageSlug, profile } = await publishService.publishPage(ctx, {
            filePath: body.path,
            downloadFilename: source.filename,
            expiresInSeconds: body.expiresInSeconds,
          });
          return {
            ...toListedPage(created, profile, publishService.customDomainCnameTarget()),
            // The secret canonical URL — shown ONCE, at creation.
            token: created.token,
            url: `${publicAppBaseUrl()}/p/${created.token}`,
          } satisfies PublishedPageCreated;
        } catch (err) {
          if (err instanceof ProviderUnsupportedError) {
            set.status = 400;
            return { error: err.message, code: err.code };
          }
          // Unknown failures are genuine 500s — don't mask them as bad input.
          throw err;
        }
      },
      { ...TOKEN_PAGES_CREATE, body: t.Object({ path: t.String(), expiresInSeconds: t.Union([t.Number(), t.Null()]) }) },
    )
    .get(
      "/api/publish",
      async ({ authenticate }) => {
        const { organizationId, user } = await authenticate();
        return toOwnPageListing(await publishService.listOwnPages(organizationId, user.id));
      }, TOKEN_PAGES_LIST
    )
    .delete(
      "/api/publish/:id",
      async ({ authenticate, params, set }) => {
        const ctx = await authenticate();
        try {
          await publishService.revokePage(ctx, params.id);
        } catch (err) {
          if (err instanceof NotFoundError) {
            set.status = 404;
            return { error: "Page not found" };
          }
          throw err;
        }
        return { ok: true };
      },
      { ...TOKEN_PAGE_REVOKE, params: t.Object({ id: t.String() }) },
    )
    .get(
      "/api/publish/profile",
      async ({ authenticate }) => {
        const { user } = await authenticate();
        const userId = user.id;
        const profile = await publishService.getProfile(userId);
        return toProfileResponse(profile, publishService.customDomainCnameTarget());
      }, TOKEN_PROFILE_GET
    )
    .put(
      "/api/publish/template",
      async ({ authenticate, body, set }) => {
        const ctx = await authenticate();
        try {
          const profile = await publishService.updateTemplate(ctx, body);
          return toProfileResponse(profile, publishService.customDomainCnameTarget());
        } catch (err) {
          if (err instanceof InvalidTemplateError) {
            set.status = 400;
            return { error: err.message };
          }
          throw err;
        }
      },
      { ...TOKEN_TEMPLATE_UPDATE,
        body: t.Object({
          siteTitle: t.Optional(t.Union([t.String(), t.Null()])),
          theme: t.Optional(t.String()),
          accent: t.Optional(t.Union([t.String(), t.Null()])),
          font: t.Optional(t.String()),
          colorScheme: t.Optional(t.String()),
          showFooter: t.Optional(t.Boolean()),
        }),
      },
    )
    .put(
      "/api/publish/domain",
      async ({ authenticate, body, request, set }) => {
        const ctx = await authenticate();
        try {
          // J/4.6: a redeemed token save carries its reviewed-state verifier;
          // every other request passes none.
          const profile = await publishService.updateCustomDomain(ctx, body.domain ?? null, apiTokenActionReviewedState(request));
          return toProfileResponse(profile, publishService.customDomainCnameTarget());
        } catch (err) {
          if (err instanceof CustomDomainTakenError) {
            set.status = 409;
            return { error: err.message };
          }
          if (err instanceof InvalidCustomDomainError) {
            set.status = 400;
            return { error: err.message };
          }
          if (err instanceof CustomDomainRoutingError) {
            set.status = 502;
            return { error: err.message };
          }
          const busy = customDomainBusyResponse(err, set);
          if (busy) return busy;
          throw err;
        }
      },
      { ...TOKEN_DOMAIN_UPDATE, body: t.Object({ domain: t.Optional(t.Union([t.String(), t.Null()])) }) },
    )
    .post(
      "/api/publish/domain/verify",
      async ({ authenticate, set }) => {
        const ctx = await authenticate();
        try {
          const profile = await publishService.verifyDomain(ctx);
          return toProfileResponse(profile, publishService.customDomainCnameTarget());
        } catch (err) {
          const limited = customDomainCheckLimitedResponse(err, set);
          if (limited) return limited;
          if (err instanceof CustomDomainSetupIncompleteError) {
            set.status = 409;
            return { error: err.message, code: err.code };
          }
          if (err instanceof CustomDomainTakenError) {
            set.status = 409;
            return { error: err.message };
          }
          if (err instanceof InvalidCustomDomainError || err instanceof CustomDomainVerificationError) {
            set.status = 400;
            return { error: err.message };
          }
          const busy = customDomainBusyResponse(err, set);
          if (busy) return busy;
          throw err;
        }
      }, TOKEN_DOMAIN_VERIFY
    )
    .post(
      "/api/publish/domain/refresh",
      async ({ authenticate, set }) => {
        const ctx = await authenticate();
        try {
          const profile = await publishService.refreshDomainRouting(ctx);
          return toProfileResponse(profile, publishService.customDomainCnameTarget());
        } catch (err) {
          const limited = customDomainCheckLimitedResponse(err, set);
          if (limited) return limited;
          if (err instanceof InvalidCustomDomainError || err instanceof CustomDomainVerificationError) {
            set.status = 400;
            return { error: err.message };
          }
          const busy = customDomainBusyResponse(err, set);
          if (busy) return busy;
          throw err;
        }
      }, TOKEN_DOMAIN_REFRESH
    )
    .put(
      "/api/publish/profile",
      async ({ authenticate, body, request, set }) => {
        const ctx = await authenticate();
        try {
          const profile = await publishService.updateHandle(ctx, body.slug, apiTokenActionReviewedState(request));
          return toProfileResponse(profile, publishService.customDomainCnameTarget());
        } catch (err) {
          set.status = err instanceof SlugTakenError ? 409 : 400;
          if (err instanceof InvalidSlugError || err instanceof SlugTakenError) {
            return { error: err.message };
          }
          throw err;
        }
      },
      { ...TOKEN_HANDLE_UPDATE, body: t.Object({ slug: t.String() }) },
    );
}

/**
 * Public (unauthenticated) publish-page endpoints. Token-in-URL OR pretty
 * alias is the only authorization material. Mounted BEFORE the /api/auth/*
 * catch-all in index.ts.
 *
 *   GET /api/publish/:token                         — render payload
 *   GET /api/publish/:token/asset?path=             — 302 inline presigned
 *   GET /api/publish/by-slug/:slug/:note            — render payload
 *   GET /api/publish/by-slug/:slug/:note/asset?path=— 302 inline presigned
 *   GET /api/publish/by-domain/:domain/:note        — render payload
 *   GET /api/publish/by-domain/:domain/:note/asset?path=
 */
export function createPublicPublishRoutes(publishService: PublishService) {
  const rateLimit = createPublicLinkRateLimiter();

  const renderPayload = async (reference: PublicPageReference, set: { status?: number | string }) => {
    const content = await resolvePublicLinkOr404(() => publishService.readPublicPage(reference), set);
    return content ? toPublicPage(content) : { error: "Page unavailable" };
  };

  const assetQuery = t.Object({ path: t.String(), image: t.Optional(t.Literal("1")) });
  const serveAsset = async (
    reference: PublicPageReference, query: typeof assetQuery.static, signal: AbortSignal, set: { status?: number | string },
  ) => {
    if (query.image === "1") {
      const image = await resolvePublicLinkOr404(() => publishService.openPublicPageImage(reference, query.path, signal), set);
      if (!image) return { error: "Asset unavailable" };
      return new Response(image.body, { headers: {
        "Content-Type": image.type,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      } });
    }
    const signed = await resolvePublicLinkOr404(() => publishService.signPublicPageAsset(reference, query.path), set);
    return signed ? new Response(null, { status: 302, headers: { Location: signed } }) : { error: "Asset unavailable" };
  };

  return new Elysia()
    .get(
      "/api/publish/by-slug/:slug/:note",
      async ({ params, set, request }) => {
        const limited = rateLimit(request);
        if (limited) return limited;
        return renderPayload({ kind: "slug", slug: params.slug, pageSlug: params.note }, set);
      },
      { ...apiTokenUnavailable, params: t.Object({ slug: t.String(), note: t.String() }) },
    )
    .get(
      "/api/publish/by-slug/:slug/:note/asset",
      async ({ params, query, set, request }) => {
        const limited = rateLimit(request);
        if (limited) return limited;
        return serveAsset({ kind: "slug", slug: params.slug, pageSlug: params.note }, query, request.signal, set);
      },
      { ...apiTokenUnavailable, params: t.Object({ slug: t.String(), note: t.String() }), query: assetQuery },
    )
    .get(
      "/api/publish/by-domain/:domain/:note",
      async ({ params, set, request }) => {
        const limited = rateLimit(request);
        if (limited) return limited;
        return renderPayload({ kind: "domain", domain: params.domain, pageSlug: params.note }, set);
      },
      { ...apiTokenUnavailable, params: t.Object({ domain: t.String(), note: t.String() }) },
    )
    .get(
      "/api/publish/by-domain/:domain/:note/asset",
      async ({ params, query, set, request }) => {
        const limited = rateLimit(request);
        if (limited) return limited;
        return serveAsset({ kind: "domain", domain: params.domain, pageSlug: params.note }, query, request.signal, set);
      },
      { ...apiTokenUnavailable, params: t.Object({ domain: t.String(), note: t.String() }), query: assetQuery },
    )
    .get(
      "/api/publish/:token",
      async ({ params, set, request }) => {
        const limited = rateLimit(request);
        if (limited) return limited;
        return renderPayload({ kind: "token", token: params.token }, set);
      },
      { ...apiTokenUnavailable, params: t.Object({ token: t.String() }) },
    )
    .get(
      "/api/publish/:token/asset",
      async ({ params, query, set, request }) => {
        const limited = rateLimit(request);
        if (limited) return limited;
        return serveAsset({ kind: "token", token: params.token }, query, request.signal, set);
      },
      { ...apiTokenUnavailable, params: t.Object({ token: t.String() }), query: assetQuery },
    );
}
