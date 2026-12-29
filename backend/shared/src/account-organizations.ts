import type { OrganizationSummary } from "./contracts";
/** F/3 token-native own-account organization contracts
 *  (docs/design/api-token-account-organizations.md). Browser-safe: no server,
 *  auth-library or database types. */

/** The explicit organization projection, identical to F/1's summary: never
 *  Stripe columns, roles, counts or members. `metadata` is the stored text. */
export interface AccountOrganizationDto extends OrganizationSummary {
  logo: string | null;
  metadata: string | null;
}

/** Every organization the token's own user is a member of, `createdAt, id`
 *  ascending, unpaginated (legacy list parity). */
export interface AccountOrganizationListDto { organizations: AccountOrganizationDto[] }

/** Exact-slug availability only; never who holds it. */
export interface AccountOrganizationSlugCheckDto { available: boolean }

export interface AccountOrganizationCreateDto {
  organization: AccountOrganizationDto;
  membership: { id: string; role: "owner"; createdAt: string };
}

/** The create (and slug-check) slug grammar: the shape Filestor's own
 *  provisioning generates, lowercase ASCII words joined by single hyphens. */
export const ACCOUNT_ORGANIZATION_SLUG_MAX_LENGTH = 64;
export const ACCOUNT_ORGANIZATION_NAME_MAX_CODE_POINTS = 100;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Controls, invisible format characters (bidi overrides/isolates, zero-width
// characters, BOM) and line/paragraph separators can spoof a name in switchers
// and invitation emails.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/u;

export function isAccountOrganizationSlug(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= ACCOUNT_ORGANIZATION_SLUG_MAX_LENGTH && SLUG.test(value);
}

/** 1–100 code points, no control, format (`Cf`) or line/paragraph separator
 *  characters, no lone surrogates, no leading or trailing whitespace. Stored
 *  exactly as given. */
export function isAccountOrganizationName(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value || CONTROL.test(value)) return false;
  if (!value.isWellFormed()) return false;
  const points = [...value].length;
  return points >= 1 && points <= ACCOUNT_ORGANIZATION_NAME_MAX_CODE_POINTS;
}
