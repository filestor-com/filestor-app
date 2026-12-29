/**
 * Gallery thumbnail rules (docs/design/ui-refresh.md Appendix A,
 * Thumbnails). Pure — no React, no data access.
 */

/** Only images this small are fetched for a thumbnail. */
export const THUMBNAIL_MAX_BYTES = 5 * 1024 * 1024;
/** Requests in flight at once. */
export const THUMBNAIL_MAX_CONCURRENT = 3;
/** Object URLs kept at once; cards beyond this keep their icon. */
export const THUMBNAIL_MAX_KEPT = 24;

/** PNG, JPEG and WebP only: no SVG (it is a document), no GIF (it animates). */
export const THUMBNAIL_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp"]);

const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

const GENERIC_TYPES = new Set(["", "application/octet-stream", "binary/octet-stream"]);

interface ThumbnailEntry {
  type: string;
  name: string;
  path: string;
  size: number;
  modifiedAt: number;
  mimeType?: string | null;
}

/** The image type a thumbnail would be, or null when the entry gets none:
 *  its stored type, or its extension when the stored type is generic. */
export function thumbnailType(entry: ThumbnailEntry): string | null {
  if (entry.type !== "file") return null;
  if (!(entry.size > 0 && entry.size <= THUMBNAIL_MAX_BYTES)) return null;
  const mime = (entry.mimeType ?? "").split(";")[0].trim().toLowerCase();
  if (THUMBNAIL_TYPES.has(mime)) return mime;
  if (!GENERIC_TYPES.has(mime)) return null;
  const dot = entry.name.lastIndexOf(".");
  const extension = dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : "";
  return EXTENSION_TYPES[extension] ?? null;
}

/** A thumbnail is the image at a path as of a modification time, so an
 *  image overwritten in place is fetched again. */
export function thumbnailKey(entry: Pick<ThumbnailEntry, "path" | "modifiedAt">): string {
  return `${entry.modifiedAt}\u0000${entry.path}`;
}

/**
 * The type fetched bytes are shown as, or null to show the icon instead:
 * the server's type when it is one of the three; the expected one (from
 * the listing) when the server's says nothing (generic); never anything
 * else — an SVG or HTML answer for a `.png` stays an icon.
 */
export function thumbnailBlobType(served: string, expected: string): string | null {
  const type = served.split(";")[0].trim().toLowerCase();
  if (THUMBNAIL_TYPES.has(type)) return type;
  return GENERIC_TYPES.has(type) ? expected : null;
}
