import {
  isExternalUrl as isSharedExternalUrl,
  joinStoragePath,
  relativeStoragePath,
} from "@filestor/shared/paths";

export { joinStoragePath, relativeStoragePath };

// Pure helpers for embedding dropped/pasted files as Markdown and resolving
// those relative asset paths back to fetchable URLs in the preview.

export function isImageFile(file: { type?: string; name: string }): boolean {
  if (file.type && file.type.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(file.name);
}

export function isPdfFile(file: { type?: string; name: string }): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

/** Whether a Markdown asset src points at a PDF (rendered as an inline frame
 *  rather than an <img>). Tolerates a percent-encoded / angle-bracketed src. */
export function isPdfSrc(src: string): boolean {
  return /\.pdf>?$/i.test(src.trim());
}

/** True for absolute / external / data / anchor URLs — i.e. NOT a
 *  vault-relative asset path. */
export function isExternalUrl(src: string): boolean {
  return isSharedExternalUrl(src);
}

/**
 * Build the Markdown for an embedded asset. Images use `![alt](path)`, other
 * files a plain `[name](path)` link. Paths containing spaces/parens are
 * wrapped in `<…>` (CommonMark) so the link doesn't break.
 */
export function assetMarkdown(name: string, relPath: string, embed: boolean): string {
  const target = /[()\s]/.test(relPath) ? `<${relPath}>` : relPath;
  const label = name.replace(/[[\]]/g, "");
  return embed ? `![${label}](${target})` : `[${label}](${target})`;
}

/**
 * Join a relative path onto a base storage dir, resolving "." / ".." segments
 * while preserving the scheme prefix (s3:// / r2:// / agent://).
 */
/**
 * Resolve a Markdown asset `src`/`href` to something the browser can load.
 * External / absolute / data / anchor URLs pass through; a relative path
 * (e.g. "attachments/x.png") is resolved against `baseDir` — the storage
 * directory of the current note — and turned into the authenticated content
 * URL via `toContentUrl`. Returns `src` unchanged when there is no base.
 */
export function resolveAssetUrl(
  src: string,
  baseDir: string | null,
  toContentUrl: (path: string) => string,
): string {
  if (!src) return src;
  const clean = src.replace(/^<|>$/g, "").trim();
  if (isSharedExternalUrl(clean)) return clean;
  if (!baseDir) return clean;
  // Markdown renderers percent-encode the URL (e.g. spaces → %20). Decode back
  // to the raw path before handing it to toContentUrl, which re-encodes —
  // otherwise spaces double-encode to %2520 and the backend 500s.
  let path = clean;
  try {
    path = decodeURIComponent(clean);
  } catch {
    /* malformed escape — use the raw value */
  }
  return toContentUrl(joinStoragePath(baseDir, path));
}
