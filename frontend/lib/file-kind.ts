/**
 * A readable kind for a file, e.g. "PDF" instead of `application/pdf`
 * (docs/design/ui-refresh.md § 5.2, Table). Pure — no React, no data.
 */

type KindEntry = { type: string; name: string; mimeType?: string | null };

/** One label per MIME type; extensions below point at these. */
const MIME_KINDS: Readonly<Record<string, string>> = {
  "application/pdf": "PDF",
  "image/png": "PNG image",
  "image/jpeg": "JPEG image",
  "image/gif": "GIF image",
  "image/webp": "WebP image",
  "image/svg+xml": "SVG image",
  "image/bmp": "BMP image",
  "text/plain": "Text",
  "text/markdown": "Markdown",
  "text/csv": "CSV",
  "application/json": "JSON",
  "text/html": "HTML",
  "text/css": "CSS",
  "application/javascript": "JavaScript",
  "text/javascript": "JavaScript",
  "text/typescript": "TypeScript",
  "application/xml": "XML",
  "text/xml": "XML",
  "application/yaml": "YAML",
  "text/yaml": "YAML",
  "application/zip": "ZIP archive",
  "application/gzip": "GZIP archive",
  "application/x-tar": "TAR archive",
  "application/msword": "Word document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word document",
  "application/vnd.ms-excel": "Excel spreadsheet",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel spreadsheet",
  "application/vnd.ms-powerpoint": "PowerPoint presentation",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint presentation",
  "application/vnd.oasis.opendocument.text": "OpenDocument text",
  "application/vnd.oasis.opendocument.spreadsheet": "OpenDocument spreadsheet",
  "application/vnd.oasis.opendocument.presentation": "OpenDocument presentation",
  "application/rtf": "Rich text",
  "video/mp4": "MP4 video",
  "video/webm": "WebM video",
  "video/ogg": "Ogg video",
  "audio/mpeg": "MP3 audio",
  "audio/ogg": "Ogg audio",
  "audio/wav": "WAV audio",
  "audio/webm": "WebM audio",
  "audio/mp4": "M4A audio",
  "text/x-python": "Python",
  "text/x-go": "Go",
  "text/x-rust": "Rust",
  "text/x-java": "Java",
  "text/x-c": "C",
  "text/x-c++": "C++",
  "text/x-shellscript": "Shell script",
};

/** Extensions, for objects stored without a useful type. */
const EXTENSION_MIME: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/typescript",
  tsx: "text/typescript",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  rtf: "application/rtf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  py: "text/x-python",
  go: "text/x-go",
  rs: "text/x-rust",
  java: "text/x-java",
  c: "text/x-c",
  cpp: "text/x-c++",
  sh: "text/x-shellscript",
};

/** Types that say nothing more than "some bytes" or "some text", where the
 *  extension knows better (a `.md` note stored as `text/plain`). */
const GENERIC_MIME = new Set(["", "application/octet-stream", "binary/octet-stream", "text/plain"]);

const CATEGORY: Readonly<Record<string, string>> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  text: "Text",
  font: "Font",
};

function extensionOf(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return null;
  return name.slice(dot + 1).toLowerCase();
}

/**
 * The kind shown in the Table's Kind column: "Folder" for a folder, a
 * name for a known type ("PDF", "PNG image", "Markdown"), else the type's
 * family ("Image"), else the extension ("LOG file"), else "File". The
 * extension decides when the stored type is generic, so a note saved as
 * `text/plain` still reads "Markdown".
 */
export function friendlyKind(entry: KindEntry): string {
  if (entry.type === "directory") return "Folder";
  if (entry.type === "root") return "Volume";
  if (entry.type === "symlink") return "Link";
  const mime = (entry.mimeType ?? "").split(";")[0].trim().toLowerCase();
  const extension = extensionOf(entry.name);
  const byExtension = extension ? EXTENSION_MIME[extension] : undefined;
  if (GENERIC_MIME.has(mime) && byExtension) return MIME_KINDS[byExtension];
  const known = MIME_KINDS[mime];
  if (known) return known;
  const category = CATEGORY[mime.split("/")[0]];
  if (category) return category;
  if (byExtension) return MIME_KINDS[byExtension];
  if (extension && /^[a-z0-9]{1,8}$/.test(extension)) return `${extension.toUpperCase()} file`;
  return "File";
}
