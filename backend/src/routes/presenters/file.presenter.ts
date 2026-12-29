// File response shaping that sits between the file use-cases and the
// wire. Currently just the inline-Content-Type neutralizer — a pure
// MIME-string policy. The HTTP header set built on it lives with the
// controller that applies it (files-read.routes.ts).
// (The write-side MIME allowlist `isEditableTextFile` is domain policy
// and lives in services/files.service.ts.)

/**
 * Content-Types that the browser will execute in same-origin context if
 * served inline. The MIME table that produces `info.mimeType` is keyed off
 * the file extension — meaning any user who can upload a file can pick its
 * Content-Type. For the `inline=1` proxy path that's an XSS primitive:
 * upload `evil.html`, share the link, victim's browser runs the script in
 * the app's origin and can read session cookies.
 *
 * Mitigation: when `inline=1` is requested, downgrade these types to a
 * harmless `text/plain` so the bytes are displayed as source instead of
 * being executed. The frontend reads the body via JS (fetch + .text()/.blob())
 * and never depends on the response's Content-Type for rendering, so the
 * downgrade is transparent to legitimate callers. Top-level navigations
 * use the 302→presigned-URL path (no `inline=1`), so they're unaffected.
 */
const INLINE_UNSAFE_MIMES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/xml",
  "text/xml",
  "application/javascript",
  "text/javascript",
  "application/x-javascript",
  "application/ecmascript",
  "text/ecmascript",
]);

export function sanitizeInlineMime(rawMime: string | null | undefined): string {
  const fallback = "application/octet-stream";
  if (!rawMime) return fallback;
  const base = rawMime.toLowerCase().split(";")[0].trim();
  if (INLINE_UNSAFE_MIMES.has(base)) return "text/plain; charset=utf-8";
  return rawMime;
}
