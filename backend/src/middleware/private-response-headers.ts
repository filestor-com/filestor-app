/** Response headers that belong to one route group, never to the whole app.
 *
 * Elysia runs every `onRequest` hook for every request, whichever plugin or
 * group declared it, so a group must not set its private headers there: they
 * would mark every backend response (health, public share and publish pages,
 * …). A group applies them from its own lifecycle instead. `mapResponse`
 * (scoped to the mounting group, or local to the routes declared after it)
 * runs on that group's successes and on every mapped error of its routes,
 * including refusals the global API-token boundary raises before the group's
 * own transform; the group's `onError` applies them too. A refusal thrown
 * before routing (the boundary's `onRequest`) matches no group and keeps the
 * shared app headers. */
export type ResponseHeaderRecord = Record<string, string | number>;

/** API-token self-management, action-proof and token-issuance replies. */
export const TOKEN_PRIVATE_RESPONSE_HEADERS = Object.freeze({ "cache-control": "no-store", "referrer-policy": "no-referrer" } as const);
/** Identity/read replies that must not be cached but keep the app-wide referrer policy. */
export const NO_STORE_RESPONSE_HEADERS = Object.freeze({ "cache-control": "no-store" } as const);

/** Replaces each header, deleting any differently cased earlier value (the
 *  app-wide security headers use `Referrer-Policy`), so the reply carries
 *  exactly one value rather than a comma-joined pair. */
export function replaceResponseHeaders(headers: ResponseHeaderRecord, values: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(values)) {
    for (const key of Object.keys(headers)) if (key.toLowerCase() === name) delete headers[key];
    headers[name] = value;
  }
}
