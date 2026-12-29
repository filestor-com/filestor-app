import { ApiTokenIntentError } from "../services/api-token-intent.service";
import { readBoundedRequestBody } from "./bounded-request-body";

const maximumBodyBytes = 16_384;
const bodyDeadlineMs = 5_000;
/** Classification only. Preserve the original Request's method/body/headers.
 * Better Auth callback.mjs accepts JSON or URL-encoded POST then merges
 * into a GET redirect. D5 still admits only its exact GET protocol.
 *
 * The POST body is read from a clone through the shared bounded reader
 * (MED-599): a byte cap, a monotonic whole-body deadline, a zero-byte chunk
 * cap and request abort. Any refusal is the same ApiTokenIntentError as the
 * byte cap, and the original body is left unread. `limits` is test-only. */
export async function apiTokenCallbackStates(request: Request,
  limits: { deadlineMs?: number; now?: () => number } = {}): Promise<string[]> {
  const states = new URL(request.url).searchParams.getAll("state");
  if (request.method === "POST" && request.body) {
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    // Retain the broader R2a match for denial only, including legacy +json
    // shapes. Better Call 1.4.5 requires exact base types for ordinary POSTs.
    // A quoted parameter cannot override JSON-first branch precedence.
    const base = contentType.split(";")[0]!.trim();
    const allowed = ["application/json", "application/x-www-form-urlencoded"].some(type => base.includes(type));
    const json = /^application\/([a-z0-9.+-]*\+)?json/i.test(contentType);
    const form = !json && contentType.includes("application/x-www-form-urlencoded");
    if (allowed && (json || form)) {
      // A used or locked original cannot be cloned; refuse it as unreadable.
      if (request.bodyUsed || request.body.locked) throw new ApiTokenIntentError();
      let copy: Request;
      try { copy = request.clone(); } catch { throw new ApiTokenIntentError(); }
      const bytes = await readBoundedRequestBody(copy, { maxBytes: maximumBodyBytes,
        deadlineMs: limits.deadlineMs ?? bodyDeadlineMs, ...(limits.now ? { now: limits.now } : {}) });
      if (!bytes) throw new ApiTokenIntentError();
      const text = new TextDecoder().decode(bytes);
      if (form) states.push(...new URLSearchParams(text).getAll("state"));
      else {
        // JSON.parse alone discards duplicate keys. Inspect every top-level
        // string state so a later unrelated key cannot hide a known attempt.
        let body: unknown;
        try { body = JSON.parse(text); } catch { body = null; }
        if (body && typeof body === "object" && !Array.isArray(body)) {
          const tokens = text.match(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]:,]|[^\s{}\[\]:,]+/g) ?? [];
          let depth = 0;
          for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i]!;
            if (token === "{" || token === "[") depth++;
            else if (token === "}" || token === "]") depth--;
            else if (depth === 1 && token.startsWith('"') && tokens[i + 1] === ":" && JSON.parse(token) === "state") {
              const value = tokens[i + 2];
              if (value?.startsWith('"')) states.push(JSON.parse(value));
            }
          }
        }
      }
    }
  }
  if (states.length > 8 || states.some(state => state.length > 4096)) throw new ApiTokenIntentError();
  return states;
}
