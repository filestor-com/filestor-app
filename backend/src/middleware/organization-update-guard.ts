/**
 * Request gate for Better Auth's `POST /organization/update`, run by
 * `createAuthHandler` before Better Auth.
 *
 * MED-671: `organization.metadata` holds the workspace plan, which only
 * Filestor's own plan writers may write: `PUT /api/organization/plan`
 * (owner-only, Stripe 409, audited), the Stripe subscription sync and
 * paid-signup checkout attachment. Better Auth would write any `data.metadata` from an
 * `admin` or `owner`, so a `metadata` key is refused with 400. Because this is
 * a security check, a JSON body the gate cannot read within its bound is
 * refused (413) rather than passed to Better Auth unread.
 * See docs/design/security-organization-metadata-update.md.
 *
 * MED-668: Better Auth never checks for an empty change. Its Zod schema strips
 * unknown keys, so `{"data":{}}` and `{"data":{"bogus":1}}` reach the adapter
 * as `{}`, Drizzle refuses the empty `SET` and Better Auth answers a bare 500.
 * A `data` object with none of the updatable fields is refused with 400.
 * See docs/design/organization-update-empty-data.md.
 *
 * Fail-closed allowlist: a change counts only when `data` carries one of the
 * updatable organization fields below (Better Auth 1.6.22's
 * `baseUpdateOrganizationSchema` minus `metadata`; Filestor configures no
 * organization `additionalFields`). A Better Auth upgrade or configuration
 * that adds an updatable field must extend `UPDATABLE_ORGANIZATION_FIELDS`.
 *
 * What passes through to Better Auth unchanged: other paths and methods,
 * non-JSON content types (better-call turns form fields into strings, which
 * fail Better Auth's `data` object schema), malformed JSON (better-call's own
 * 400) and a body whose `data` is missing or not an object (Better Auth's Zod
 * 400). The body is read from a clone, so the original request (and its
 * recorded socket peer) reaches Better Auth unchanged.
 */
import { readBoundedRequestBody } from "./bounded-request-body";

export const EMPTY_ORGANIZATION_UPDATE = "EMPTY_ORGANIZATION_UPDATE";
export const ORGANIZATION_METADATA_NOT_UPDATABLE = "ORGANIZATION_METADATA_NOT_UPDATABLE";
export const ORGANIZATION_UPDATE_UNREADABLE = "ORGANIZATION_UPDATE_UNREADABLE";

/** Better Auth's router matches paths exactly, like `invitation-id-projection.ts`. */
const ORGANIZATION_UPDATE_PATH = "/api/auth/organization/update";

/** Better Auth 1.6.22 `baseUpdateOrganizationSchema` (crud-org.mjs) without
 *  `metadata`, which is never writable here (MED-671). */
export const UPDATABLE_ORGANIZATION_FIELDS: readonly string[] = Object.freeze(["name", "slug", "logo"]);

/** better-call's JSON media-type test (`utils.mjs` `jsonContentTypeRegex`). */
const JSON_CONTENT_TYPE = /^application\/([a-z0-9.+-]*\+)?json/i;

export const MAX_ORGANIZATION_UPDATE_BYTES = 256 * 1024;
const BODY_DEADLINE_MS = 5_000;

const hasOwn = (data: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(data, key);

/** True when `data` is an object holding none of the updatable fields. */
export function isEmptyOrganizationChange(data: Record<string, unknown>): boolean {
  return !UPDATABLE_ORGANIZATION_FIELDS.some((field) => hasOwn(data, field) && data[field] !== undefined);
}

function refusal(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ code, message }), { status, headers: { "content-type": "application/json" } });
}

/** A refusal for an organization update Filestor does not accept, or `null`
 *  to let the request through to Better Auth unchanged. */
export async function refuseOrganizationUpdate(request: Request): Promise<Response | null> {
  if (request.method !== "POST" || new URL(request.url).pathname !== ORGANIZATION_UPDATE_PATH) return null;
  if (!JSON_CONTENT_TYPE.test(request.headers.get("content-type") ?? "")) return null;
  // Better Auth would read a JSON body here, so one this gate cannot read
  // within its bound is refused instead of being passed through unread.
  const unreadable = () => refusal(413, ORGANIZATION_UPDATE_UNREADABLE, "Organization update body could not be read");
  if (!request.body) return null;
  if (request.bodyUsed || request.body.locked) return unreadable();
  let copy: Request;
  try { copy = request.clone(); } catch { return unreadable(); }
  const bytes = await readBoundedRequestBody(copy, { maxBytes: MAX_ORGANIZATION_UPDATE_BYTES, deadlineMs: BODY_DEADLINE_MS });
  if (!bytes) return unreadable();
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const change = data as Record<string, unknown>;
  if (hasOwn(change, "metadata")) {
    return refusal(400, ORGANIZATION_METADATA_NOT_UPDATABLE, "Organization metadata cannot be updated here; change the plan with PUT /api/organization/plan");
  }
  if (isEmptyOrganizationChange(change)) {
    return refusal(400, EMPTY_ORGANIZATION_UPDATE, "Organization update must change at least one field");
  }
  return null;
}
