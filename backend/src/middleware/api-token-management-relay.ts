import { ApiTokenIntentError } from "../services/api-token-intent.service";

export const API_TOKEN_GOOGLE_RELAY_PATH = "/api/account/api-token-reauth/google/callback";
const fields = ["code", "error", "device_id", "error_description", "state", "user"] as const;
const maximumBytes = 16_384;
/** Only the pinned callback's optional string fields; no destination or proof
 * DTO. Unknown fields are stripped, as in its Zod object. GET duplicates become
 * arrays upstream and are invalid. Preserve empty optional strings. */
export function apiTokenRelayQuery(request: Request): string {
  const url = new URL(request.url), output = new URLSearchParams();
  if (Buffer.byteLength(url.search.slice(1), "utf8") > maximumBytes) throw new ApiTokenIntentError();
  for (const field of fields) {
    const values = url.searchParams.getAll(field);
    if (values.length > 1 || values.some(value => value.length > 4096)) throw new ApiTokenIntentError();
    if (values.length) output.set(field, values[0]!);
  }
  if (!output.get("state")) throw new ApiTokenIntentError();
  const query = output.toString();
  if (Buffer.byteLength(query, "utf8") > maximumBytes) throw new ApiTokenIntentError();
  return query;
}
export function apiTokenRelayRedirect(origin: string, query: string): Response {
  const url = new URL(API_TOKEN_GOOGLE_RELAY_PATH, origin); url.search = query;
  return new Response(null, { status: 302, headers: {
    location: url.toString(), "cache-control": "no-store", "referrer-policy": "no-referrer",
  } });
}
