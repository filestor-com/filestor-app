/** A printable fallback keeps response headers valid even when the exact
 *  filename needs RFC 5987 encoding. Never normalize storage key spelling. */
export function contentDisposition(name: string, mode: "inline" | "attachment", signed = false): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/gu, "_");
  const quoted = `${mode}; filename="${fallback}"`;
  if (signed && fallback === name) return quoted;
  const encoded = encodeURIComponent(name).replace(/['()*]/g, char =>
    "%" + char.charCodeAt(0).toString(16).toUpperCase());
  return `${quoted}; filename*=UTF-8''${encoded}`;
}
