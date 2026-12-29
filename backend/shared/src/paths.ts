const EXTERNAL_URL_RE = /^(https?:|data:|blob:|mailto:|tel:|#|\/)/i;

export function isExternalUrl(value: string): boolean {
  return EXTERNAL_URL_RE.test(value.replace(/^<|>$/g, "").trim());
}

/** Join a relative path while retaining a storage scheme/authority segment. */
export function joinStoragePath(baseDir: string, relativePath: string): string {
  const schemeMatch = baseDir.match(/^([a-z0-9]+:\/\/)(.*)$/i);
  const prefix = schemeMatch ? schemeMatch[1] : "";
  const baseRest = schemeMatch ? schemeMatch[2] : baseDir;
  const segments: string[] = [];
  for (const segment of `${baseRest}/${relativePath}`.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      // The first segment is the bucket or agent authority and may not be
      // escaped. The backend still performs root containment checks.
      if (segments.length > 1) segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return prefix + segments.join("/");
}

export function hasDotDotSegment(value: string): boolean {
  return value.split("/").some((segment) => segment === "..");
}

const DANGEROUS_DECODED_BYTES = new Set<number>([
  0x2e, // .
  0x2f, // /
  0x5c, // \
]);

export function hasDangerousPercentEncoding(input: string): boolean {
  // Scan for `%XX` where XX is two hex digits. A bare % followed by
  // non-hex (e.g. `100% complete.pdf`) is a literal % in the object
  // key and is safe — S3/R2 store it verbatim and the SDK
  // URI-encodes it on the wire (the `%` itself becomes `%25`).
  for (let i = 0; i < input.length - 2; i++) {
    if (input[i] !== "%") continue;
    const hex = input.slice(i + 1, i + 3);
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) continue;
    const byte = parseInt(hex, 16);
    if (DANGEROUS_DECODED_BYTES.has(byte) || byte < 0x20 || byte === 0x7f) {
      return true;
    }
  }
  return false;
}

export const FILE_NAME_MAX_BYTES = 255;
export const OBJECT_KEY_MAX_BYTES = 1024;

/** Shared storage basename checks. Create and rename additionally require
 *  a visible name that the root resolver can subsequently address. */
export function fileNameIssue(name: string, operation: "storage" | "entry") {
  if (typeof name !== "string" || !name) return "empty";
  if (name === "." || name === "..") return "dot";
  if (name.includes("/") || name.includes("\\")) return "separator";
  if (/[\x00-\x1f\x7f]/.test(name)) return "control";
  if (new TextEncoder().encode(name).length > FILE_NAME_MAX_BYTES) return "length";
  if (operation === "entry") {
    if (!name.trim()) return "blank";
    // Unpaired surrogates would become replacement characters on the wire.
    if (/[\ud800-\udfff]/u.test(name)) return "unicode";
    if (hasDangerousPercentEncoding(name)) return "encoding";
  }
  return null;
}

/**
 * The directory at the top of every storage root that Filestor reserves for
 * its own data (Board databases and images, docs/design/board-storage-sqlite-r2.md
 * section 7). No Files-side path may reach it.
 */
export const RESERVED_ROOT_DIR = ".filestor";

/**
 * Whether a root-relative path is the reserved directory or inside it.
 * Empty and "." segments are skipped, so "./.filestor" and "/.filestor"
 * count; the comparison ignores case, because an agent root may sit on a
 * case-insensitive filesystem.
 */
export function isReservedRelativePath(relativePath: string): boolean {
  const first = relativePath.split("/").find((segment) => segment !== "" && segment !== ".");
  return first !== undefined && first.toLowerCase() === RESERVED_ROOT_DIR;
}

export function relativeToRoot(rootPath: string, requestedPath: string): string | null {
  if (requestedPath === rootPath) return "";
  const prefix = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
  return requestedPath.startsWith(prefix) ? requestedPath.slice(prefix.length) : null;
}

/**
 * Relative path from a storage directory to a file/folder path, preserving
 * scheme + authority. Returns null when the two paths sit under different
 * schemes or authorities (e.g. `r2://a/...` vs `r2://b/...` or `s3://` vs
 * `agent://`) — callers must copy in that case rather than `../`-link.
 *
 * Examples (fromDir → toPath):
 * - `r2://v/Projects` → `r2://v/Projects/attachments/a.png` = `attachments/a.png`
 * - `r2://v/Projects` → `r2://v/docs/Q3.pdf` = `../docs/Q3.pdf`
 */
export function relativeStoragePath(fromDir: string, toPath: string): string | null {
  const from = splitStoragePath(fromDir);
  const to = splitStoragePath(toPath);
  if (from.prefix !== to.prefix) return null;
  if (from.authority !== to.authority) return null;

  const fromSegs = from.rest;
  const toSegs = to.rest;
  let i = 0;
  while (i < fromSegs.length && i < toSegs.length && fromSegs[i] === toSegs[i]) i++;

  const ups = fromSegs.length - i;
  const down = toSegs.slice(i);
  if (ups === 0 && down.length === 0) return ".";
  return [...Array(ups).fill(".."), ...down].join("/");
}

function splitStoragePath(path: string): { prefix: string; authority: string; rest: string[] } {
  const schemeMatch = path.match(/^([a-z0-9]+:\/\/)(.*)$/i);
  const prefix = schemeMatch ? schemeMatch[1] : "";
  const body = schemeMatch ? schemeMatch[2] : path;
  const segments = body.split("/").filter(Boolean);
  return {
    prefix,
    authority: segments[0] ?? "",
    rest: segments.slice(1),
  };
}

export function storageBasename(storagePath: string): string {
  const trimmed = storagePath.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/**
 * The canonical spelling of an absolute POSIX path, as the backend's
 * `canonicalAgentPath` makes it (`posix.normalize`, then no trailing slash
 * except on `/` itself): `//` collapses, `.` segments drop, `..` climbs but
 * never above `/`. Runtime-free, so the frontend spells agent folders the
 * way the agent backend resolves them; `backend/tests/agent-storage.service
 * .test.ts` pins that both agree.
 */
export function canonicalAbsolutePosixPath(path: string): string {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return `/${segments.join("/")}`;
}
