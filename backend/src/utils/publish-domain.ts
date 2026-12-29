/** Domain-pure publish helpers — template defaults and custom-domain
 *  normalization/verification. Leaf module: presenters, services, and
 *  routes may all import these; nothing here may import back. */

export type PublishTheme = "minimal" | "docs" | "blog" | "book" | "hugo-book" | "magazine" | "card";
export type PublishFont = "sans" | "serif";
export type PublishColorScheme = "auto" | "light" | "dark";

/** Site-wide look of a user's published pages. */
export interface PublishTemplate {
  siteTitle: string | null;
  theme: PublishTheme;
  accent: string | null;
  font: PublishFont;
  colorScheme: PublishColorScheme;
  showFooter: boolean;
}

export const DEFAULT_TEMPLATE: PublishTemplate = {
  siteTitle: null,
  theme: "minimal",
  accent: null,
  font: "sans",
  colorScheme: "auto",
  showFooter: true,
};

/** Handle format: 2–40 chars, lowercase alphanumeric + internal hyphens,
 *  must start and end with an alphanumeric. */
export const PUBLISH_HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** Reserved handles. The pretty URL lives under the static "/publish/" prefix
 *  (/publish/<handle>/<page>), so a handle can never shadow an app route — but
 *  we still reserve a few obvious words to avoid confusing handles. */
export const RESERVED_PUBLISH_HANDLES: ReadonlySet<string> = new Set([
  "api", "p", "share", "admin", "www", "app", "static", "_next", "assets",
]);

/** Whether an already normalized handle is acceptable. */
export function isValidPublishHandle(slug: string): boolean {
  return PUBLISH_HANDLE_RE.test(slug) && !RESERVED_PUBLISH_HANDLES.has(slug);
}

/** The handle `PublishService.normalizeSlug` would store, or null when it
 *  would refuse the input (J/4.6 display: `acceptable: false`). Pure. */
export function normalizePublishHandle(raw: string): string | null {
  const slug = raw.trim().toLowerCase();
  return isValidPublishHandle(slug) ? slug : null;
}

export class InvalidCustomDomainError extends Error {
  constructor(message = "Custom domain must be a DNS name like www.example.com") {
    super(message);
  }
}

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function canonicalDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.$/, "");
}

function isValidCustomDomain(domain: string): boolean {
  if (domain.length < 4 || domain.length > 253) return false;
  if (!domain.includes(".")) return false;
  if (domain === "localhost" || domain.endsWith(".localhost")) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(domain)) return false;
  if (domain.includes("_") || domain.includes("*") || /\s/.test(domain)) return false;
  const labels = domain.split(".");
  if (labels.some((label) => !DOMAIN_LABEL_RE.test(label))) return false;
  // Reject all-numeric TLDs and single-letter pseudo-TLD typos.
  const tld = labels[labels.length - 1];
  return /[a-z]/.test(tld) && tld.length >= 2;
}

export function normalizeCustomDomainForLookup(raw: string): string | null {
  const domain = canonicalDomain(raw);
  return isValidCustomDomain(domain) ? domain : null;
}

/** Validate + normalize a user-entered custom publish domain. */
export function normalizeCustomDomain(raw: string): string {
  const domain = canonicalDomain(raw);
  if (raw.includes("://") || raw.includes("/") || raw.includes(":") || raw.includes("@")) {
    throw new InvalidCustomDomainError("Enter only a domain like www.example.com");
  }
  if (!isValidCustomDomain(domain)) throw new InvalidCustomDomainError();
  return domain;
}

/** The hostname `PublishService.setCustomDomain` would store for this raw
 *  input: null for a clear (absent, null or blank), the normalized hostname
 *  otherwise, or `undefined` when the handler would refuse it with
 *  InvalidCustomDomainError (J/4.6 display: `acceptable: false`). Pure. */
export function customDomainSaveTarget(raw: string | null | undefined): string | null | undefined {
  if (!raw?.trim()) return null;
  try { return normalizeCustomDomain(raw); } catch (error) {
    if (error instanceof InvalidCustomDomainError) return undefined;
    throw error;
  }
}

/** The publish_profile fields that decide whether a custom domain serves
 *  traffic. Mirrors the service's former Pick<PublishProfile, …> shape so
 *  callers can pass a profile row or a hand-built snapshot. */
export type CustomDomainRoutingSnapshot = {
  customDomainVerifiedAt: Date | null;
  customDomainCloudflareHostnameId: string | null;
  customDomainCloudflareStatus: string | null;
  customDomainCloudflareSslStatus: string | null;
  customDomainCloudflareError: string | null;
};

export function customDomainIsRoutable(
  profile: CustomDomainRoutingSnapshot | null | undefined,
  cnameTarget: string | null = null,
): boolean {
  if (!profile?.customDomainVerifiedAt) return false;
  if (!cnameTarget) return true;
  return profile.customDomainCloudflareStatus === "active" &&
    profile.customDomainCloudflareSslStatus === "active";
}

export function customDomainVerificationRecord(domain: string): string {
  return `_filestor.${normalizeCustomDomain(domain)}`;
}

export function customDomainVerificationValue(token: string): string {
  return `filestor-site-verification=${token}`;
}
