import { extname } from "path";

/** MIME mappings whose behavior is identical across object storage, agent
 * storage, and search indexing. Provider-specific additions remain with the
 * provider so consolidation does not broaden any existing MIME surface. */
export const COMMON_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".js": "application/javascript",
  ".ts": "text/typescript",
  ".html": "text/html",
  ".css": "text/css",
  ".csv": "text/csv",
  ".xml": "application/xml",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
};

export function mimeTypeForExtension(
  extension: string,
  additions: Readonly<Record<string, string>> = {},
): string | null {
  return additions[extension.toLowerCase()] ?? COMMON_MIME_BY_EXT[extension.toLowerCase()] ?? null;
}

export function mimeTypeForName(
  name: string,
  additions: Readonly<Record<string, string>> = {},
): string | null {
  return mimeTypeForExtension(extname(name), additions);
}
