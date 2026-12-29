import DOMPurify from "dompurify";

/** Sanitize HTML output from mammoth (docx) and SheetJS (xlsx) before
 *  passing to dangerouslySetInnerHTML. mammoth is mostly safe, but
 *  doesn't strip `javascript:` href values and won't catch every
 *  attacker-controlled input shape; SheetJS's `sheet_to_html` does no
 *  sanitization at all and faithfully reproduces cell content, including
 *  any HTML or hyperlinks the document author embedded. Without this
 *  pass, a hostile docx with a `javascript:fetch(...)` hyperlink could
 *  fire a self-CSRF against the authenticated viewer. */
export function sanitizeDocumentHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form"],
    FORBID_ATTR: ["onerror", "onclick", "onload", "onmouseover", "onfocus"],
  });
}

const TEXT_MIMES = new Set([
  "text/plain", "text/markdown", "text/html", "text/css", "text/csv",
  "text/typescript", "text/x-python", "text/x-go", "text/x-rust",
  "text/x-java", "text/x-c", "text/x-c++", "text/x-shellscript",
  "text/yaml", "text/xml",
  "application/json", "application/javascript", "application/xml",
  "application/yaml",
]);

export function isMarkdownFile(fileName: string, mimeType?: string | null): boolean {
  const lowerName = fileName.toLowerCase();
  return mimeType === "text/markdown" || lowerName.endsWith(".md") || lowerName.endsWith(".markdown");
}

const IMAGE_MIMES = new Set([
  "image/png", "image/jpeg", "image/gif", "image/svg+xml", "image/webp", "image/bmp",
]);

const VIDEO_MIMES = new Set([
  "video/mp4", "video/webm", "video/ogg",
]);

const AUDIO_MIMES = new Set([
  "audio/mpeg", "audio/ogg", "audio/wav", "audio/webm", "audio/mp4",
]);

// Modern Office formats — handled client-side via lazy-loaded mammoth/xlsx.
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
// Legacy Office formats fall back to server-side LibreOffice conversion.
const LEGACY_OFFICE_MIMES = new Set([
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
]);

export type ViewerType =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "docx"
  | "xlsx"
  | "office-pdf"; // pptx + legacy formats — converted server-side to PDF

export function getViewerType(mimeType: string | null): ViewerType | null {
  if (!mimeType) return null;
  if (TEXT_MIMES.has(mimeType)) return "text";
  if (IMAGE_MIMES.has(mimeType)) return "image";
  if (VIDEO_MIMES.has(mimeType)) return "video";
  if (AUDIO_MIMES.has(mimeType)) return "audio";
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === DOCX_MIME) return "docx";
  if (mimeType === XLSX_MIME) return "xlsx";
  if (mimeType === PPTX_MIME) return "office-pdf";
  if (LEGACY_OFFICE_MIMES.has(mimeType)) return "office-pdf";
  return null;
}

export function isViewable(mimeType: string | null): boolean {
  return getViewerType(mimeType) !== null;
}
