import type { ApiArea, ApiField } from "./types";

const expiresInSeconds: ApiField = {
  name: "expiresInSeconds", type: "integer | null", required: true,
  description: "When the link stops working: `3600` (1 hour), `86400` (1 day), `604800` (7 days), `2592000` (30 days), or `null` for never. Any other value returns 400; the command-line tool refuses it locally with `INVALID_INPUT` (keyword `enum`, with the five values as `allowedValues`).",
};
const profileResponse = "200 with the PublishingProfile.";

export const sharingArea: ApiArea = {
  slug: "sharing",
  title: "Sharing and publishing",
  blurb: "Public download links, notes published as web pages, and your publishing profile.",
  intro:
    "A share link lets anyone with the URL download one file. Publishing turns a Markdown note into a public web page under " +
    "your handle, styled by your site template and optionally served on your own domain. Both work only for files on R2 and S3 roots, " +
    "and creating either needs an editor, admin or owner.",
  prefixes: ["/api/shares", "/api/publish"],
  groups: [
    {
      id: "shares",
      title: "Share links",
      intro:
        "Filestor stores only a hash of each link's secret, so the full URL is returned once, when the link is created. " +
        "Lists show a `tokenPrefix` to tell links apart; to get a URL again, revoke the link and create a new one. " +
        "A link can serve new contents at its path after replacement or version restore. Revoke it first. Renaming, moving or deleting the file, or a folder above it, revokes the link. It then returns 404 even if another file later takes that path.",
      endpoints: [
        {
          id: "create-share", method: "POST", path: "/api/shares", title: "Create a share link", scopes: ["shares:create"],
          summary: "Creates a public download link for a file. Needs an editor, admin or owner.",
          body: [
            { name: "path", type: "string", required: true, description: "The file's full path, e.g. `r2://my-bucket/reports/q3.pdf`. Folders can't be shared." },
            expiresInSeconds,
          ],
          exampleBody: { path: "r2://my-bucket/reports/q3.pdf", expiresInSeconds: 604800 },
          response: "200 with the Share, including `token` and `url`. Save the URL now: it isn't shown again.",
          notes: [
            "A file that doesn't exist returns 404. A file on an agent root returns 400 with `code: \"PROVIDER_UNSUPPORTED\"`.",
          ],
        },
        {
          id: "list-shares", method: "GET", path: "/api/shares", title: "List your links", scopes: ["shares:read"],
          summary: "Lists the share links and published pages the token's user created in the workspace, newest first, including revoked and expired ones.",
          query: [
            { name: "scope", type: "\"mine\" | \"organization\"", description: "`mine` (default). `organization`, every link in the workspace, is available only in the app; a token gets 403." },
          ],
          response: "200 with `{ shares: Share[] }`. `token` and `url` are always null here.",
        },
        {
          id: "list-shares-for-path", method: "GET", path: "/api/shares/for-path", title: "List a file's active links", scopes: ["shares:read"],
          summary: "Lists every active link on one file, whoever created it: share links and published pages that aren't revoked or expired. Needs an editor, admin or owner.",
          query: [{ name: "path", type: "string", required: true, description: "The file's full path." }],
          exampleQuery: "path=r2://my-bucket/reports/q3.pdf",
          response: "200 with `{ shares: Share[] }`, newest first. `token` and `url` are null.",
        },
        {
          id: "revoke-share", method: "DELETE", path: "/api/shares/{id}", title: "Revoke a link", scopes: ["links:revoke"],
          summary: "Ends a share link, or unpublishes a page. Its creator can revoke it, and so can a workspace owner or admin.",
          pathParams: [{ name: "id", type: "string", required: true, description: "The link's `id`." }],
          response: "200 with `{ ok: true }`.",
          notes: ["A link that doesn't exist, that the user can't revoke, or that is already revoked returns 404.",
            "Temporary storage URLs issued before revocation can work until they expire."],
        },
      ],
    },
    {
      id: "pages",
      title: "Published pages",
      intro:
        "Each page has a pretty URL built from your handle and the note's title, e.g. `/publish/jane/release-notes`, " +
        "or `https://<your domain>/release-notes` once your custom domain is live. It also has a secret `/p/<token>` URL " +
        "that is returned once, when you publish. Images the note links to are shown on the page too.",
      endpoints: [
        {
          id: "publish-page", method: "POST", path: "/api/publish", title: "Publish a note",
          scopes: ["publishing:pages:create", "account:publishing:manage"],
          summary:
            "Publishes a Markdown note (`.md` or `.markdown`) as a web page. Needs an editor, admin or owner. " +
            "If you don't have a handle yet, one is made from your name.",
          body: [
            { name: "path", type: "string", required: true, description: "The note's full path, e.g. `r2://my-bucket/notes/release-notes.md`." },
            expiresInSeconds,
          ],
          exampleBody: { path: "r2://my-bucket/notes/release-notes.md", expiresInSeconds: null },
          response: "200 with the PublishedPage plus `token` and `url`, the secret page URL. It isn't shown again.",
          notes: [
            "Another file type returns 400, a missing note 404, and a note on an agent root 400 with `code: \"PROVIDER_UNSUPPORTED\"`.",
            "The page slug comes from the note's title (or file name) and gets a numeric suffix if you already have a page with it.",
          ],
        },
        {
          id: "list-pages", method: "GET", path: "/api/publish", title: "List your pages",
          scopes: ["publishing:pages:read", "account:publishing:read"],
          summary: "Lists the pages the token's user published in this workspace, newest first, with their publishing profile.",
          response: "200 with the PublishingProfile's fields plus `pages: PublishedPage[]`.",
        },
        {
          id: "unpublish-page", method: "DELETE", path: "/api/publish/{id}", title: "Unpublish a page", scopes: ["links:revoke"],
          summary: "Takes a page offline. Its publisher can, and so can a workspace owner or admin.",
          pathParams: [{ name: "id", type: "string", required: true, description: "The page's `id`." }],
          response: "200 with `{ ok: true }`.",
          notes: ["A page that doesn't exist, that the user can't unpublish, or that is already unpublished returns 404, as does a share link's ID.",
            "Other publications stay live. Publishing again creates a new secret and can reuse the same public address."],
        },
      ],
    },
    {
      id: "profile",
      title: "Publishing profile",
      intro:
        "Your handle, site template and custom domain belong to you, not to a workspace: they apply to your pages in every workspace. " +
        "Changing the handle or the domain needs approval in the app.",
      endpoints: [
        {
          id: "get-profile", method: "GET", path: "/api/publish/profile", title: "Get your publishing profile", scopes: ["account:publishing:read"],
          summary: "Returns your handle, template and custom domain status. `slug` is null until you first publish or set a handle.",
          response: profileResponse,
        },
        {
          id: "set-handle", method: "PUT", path: "/api/publish/profile", title: "Set your handle", scopes: ["account:publishing:manage"], approval: true,
          summary: "Sets or changes your handle. Pretty URLs use the current handle, so changing it changes every page's `/publish/<handle>/…` URL.",
          body: [
            { name: "slug", type: "string", required: true, description: "2–40 lowercase letters, digits and hyphens, starting and ending with a letter or digit. It's lowercased and trimmed. A few words, such as `api`, `admin` and `www`, are reserved." },
          ],
          exampleBody: { slug: "jane" },
          response: profileResponse,
          notes: ["An invalid handle returns 400, and one another publisher has returns 409."],
        },
        {
          id: "set-template", method: "PUT", path: "/api/publish/template", title: "Set your site template", scopes: ["account:publishing:manage"],
          summary:
            "Sets how your published pages look. This replaces the whole template: a field you leave out goes back to its default. " +
            "Creates your handle if you don't have one.",
          body: [
            { name: "siteTitle", type: "string | null", description: "Shown on every page, up to 80 characters. Default none." },
            { name: "theme", type: "string", description: "`minimal` (default), `docs`, `blog`, `book`, `hugo-book`, `magazine` or `card`." },
            { name: "accent", type: "string | null", description: "A hex color, `#rgb` or `#rrggbb`. Default none." },
            { name: "font", type: "\"sans\" | \"serif\"", description: "Default `sans`." },
            { name: "colorScheme", type: "\"auto\" | \"light\" | \"dark\"", description: "Default `auto`, which follows the reader's system." },
            { name: "showFooter", type: "boolean", description: "Default `true`." },
          ],
          exampleBody: { siteTitle: "Jane's notes", theme: "docs", accent: "#2563eb", font: "sans", colorScheme: "auto", showFooter: true },
          response: profileResponse,
          notes: ["An unknown value returns 400 with a message naming the field."],
        },
      ],
    },
    {
      id: "domain",
      title: "Custom domain",
      intro:
        "To serve your pages on your own domain, save it, publish the DNS TXT record the profile shows " +
        "(`customDomainVerificationRecord` with the value `customDomainVerificationValue`), then verify it. " +
        "The first verification of a domain is done in the app; a token can re-check an already verified domain and refresh its routing. " +
        "Verify and refresh share a limit of 10 checks per 5 minutes per user, after which they return 429 `CUSTOM_DOMAIN_CHECK_RATE_LIMITED` with `Retry-After`.",
      endpoints: [
        {
          id: "set-domain", method: "PUT", path: "/api/publish/domain", title: "Set or clear your custom domain", scopes: ["account:publishing:manage"], approval: true,
          summary:
            "Saves a custom domain, or removes it. Saving a different domain starts over: it needs a new TXT record and verification.",
          body: [
            { name: "domain", type: "string | null", description: "A host name such as `notes.example.com`, without a scheme, path or port. Leave it out, or send `null` or an empty string, to remove the domain." },
          ],
          exampleBody: { domain: "notes.example.com" },
          response: profileResponse,
          notes: [
            "An invalid domain returns 400, and one another publisher has verified returns 409.",
            "If routing can't be updated the server returns 502; if the save is busy, 503 `CUSTOM_DOMAIN_BUSY` with `Retry-After`, and nothing was saved.",
          ],
        },
        {
          id: "verify-domain", method: "POST", path: "/api/publish/domain/verify", title: "Verify your custom domain", scopes: ["account:publishing:manage"],
          summary: "Checks the domain's DNS TXT record again, then refreshes its routing.",
          response: profileResponse,
          notes: [
            "A domain that isn't verified yet returns 409 `CUSTOM_DOMAIN_SETUP_INCOMPLETE`: finish the setup in Settings → Publishing.",
            "No saved domain, or a TXT record that isn't found, returns 400.",
          ],
        },
        {
          id: "refresh-domain", method: "POST", path: "/api/publish/domain/refresh", title: "Refresh custom domain routing", scopes: ["account:publishing:manage"],
          summary: "Updates the routing and certificate status of your verified domain.",
          response: `${profileResponse} Check \`customDomainRoutable\` and the routing fields.`,
          notes: ["A domain that isn't saved or verified returns 400."],
        },
      ],
    },
  ],
  objects: [
    {
      name: "Share",
      description: "A share link or published page, as the share endpoints return it.",
      fields: [
        { name: "id", type: "string", description: "The link's ID." },
        { name: "kind", type: "\"download\" | \"page\"", description: "A share link, or a published page." },
        { name: "filePath / filename", type: "string", description: "The file's full path and name." },
        { name: "token / url", type: "string | null", description: "The secret and the public URL. Only set when the link is created." },
        { name: "tokenPrefix", type: "string", description: "Six characters that identify the link in lists." },
        { name: "createdByUserId", type: "string", description: "Who created it." },
        { name: "createdAt", type: "string", description: "ISO 8601 timestamp." },
        { name: "expiresAt", type: "string | null", description: "When it stops working; null for never." },
        { name: "revokedAt", type: "string | null", description: "When it was revoked." },
        { name: "accessCount / lastAccessedAt", type: "integer / string | null", description: "How often it was opened, and when last." },
      ],
    },
    {
      name: "PublishedPage",
      description: "A note published as a web page.",
      fields: [
        { name: "id", type: "string", description: "The page's ID." },
        { name: "filePath / filename", type: "string", description: "The note's full path and name." },
        { name: "pageSlug", type: "string | null", description: "The last part of the pretty URL." },
        { name: "prettyUrl", type: "string | null", description: "The page's public URL, on your custom domain once it's live. Null once unpublished." },
        { name: "createdAt", type: "string", description: "ISO 8601 timestamp." },
        { name: "expiresAt", type: "string | null", description: "When it goes offline; null for never." },
        { name: "revokedAt", type: "string | null", description: "When it was unpublished." },
        { name: "accessCount", type: "integer", description: "How often it was viewed." },
      ],
    },
    {
      name: "PublishingProfile",
      description: "Your handle, site template and custom domain.",
      fields: [
        { name: "slug", type: "string | null", description: "Your handle; null if you don't have one yet." },
        { name: "template", type: "object", description: "`{ siteTitle, theme, accent, font, colorScheme, showFooter }`." },
        { name: "customDomain", type: "string | null", description: "The saved domain." },
        { name: "customDomainVerifiedAt", type: "string | null", description: "When its TXT record was verified." },
        { name: "customDomainVerificationRecord / customDomainVerificationValue", type: "string | null", description: "The TXT record to publish (`_filestor.<domain>`) and its value." },
        { name: "customDomainCnameTarget", type: "string | null", description: "Where to point the domain's CNAME record, when the server uses one." },
        { name: "customDomainRoutable", type: "boolean", description: "Whether pages are served on the domain now." },
        { name: "customDomainRoutingStatus / customDomainSslStatus", type: "string | null", description: "The routing and certificate status, e.g. `active`." },
        { name: "customDomainRoutingLastCheckedAt / customDomainRoutingError", type: "string | null", description: "When routing was last checked, and its last error." },
        { name: "customDomainProviderOwnershipRecord", type: "{ name, value } | null", description: "An extra DNS record to publish, when routing asks for one." },
      ],
    },
  ],
};
