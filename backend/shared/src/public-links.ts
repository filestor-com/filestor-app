export const PUBLIC_LINK_EXPIRY_OPTIONS = [
  { label: "1 hour", value: 3600 },
  { label: "1 day", value: 86400 },
  { label: "7 days", value: 604800 },
  { label: "30 days", value: 2592000 },
  { label: "Never", value: null },
] as const;

export type PublicLinkExpirySeconds = (typeof PUBLIC_LINK_EXPIRY_OPTIONS)[number]["value"];
const PUBLIC_LINK_EXPIRY_SECONDS: readonly PublicLinkExpirySeconds[] =
  PUBLIC_LINK_EXPIRY_OPTIONS.map((option) => option.value);

export function isPublicLinkExpiry(value: number | null): value is PublicLinkExpirySeconds {
  return (PUBLIC_LINK_EXPIRY_SECONDS as readonly (number | null)[]).includes(value);
}

/** Local raster images can be embedded without a cross-origin redirect.
 *  The media type never comes from object metadata. */
export function publishedImageType(path: string): string | null {
  switch (path.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()) {
    case "jpg":
    case "jpeg": return "image/jpeg";
    case "png": return "image/png";
    case "gif": return "image/gif";
    case "webp": return "image/webp";
    case "avif": return "image/avif";
    case "bmp": return "image/bmp";
    case "ico": return "image/x-icon";
    default: return null;
  }
}
