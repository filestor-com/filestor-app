/**
 * The image upload queue's admission rules (docs/design/board-native-ui.md
 * § Image upload workflow (A1)): PNG, JPEG or WebP up to 10 MiB each; at
 * most four images waiting behind the active one and 50 MiB of retained
 * input, the active image included. Excess files are refused, never queued.
 */
export const UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const UPLOAD_MAX_WAITING = 4;
export const UPLOAD_MAX_RETAINED_BYTES = 50 * 1024 * 1024;

export type UploadRefusal = "type" | "size" | "queue_full";

export interface PendingInput {
  readonly size: number;
  readonly active: boolean;
}

/** Which of `files` fit, in order, beside what is already retained. */
export function admitUploads<F extends { type: string; size: number }>(files: readonly F[], retained: readonly PendingInput[]): { admitted: F[]; refused: Array<{ file: F; reason: UploadRefusal }> } {
  let waiting = retained.filter((item) => !item.active).length;
  let bytes = retained.reduce((sum, item) => sum + item.size, 0);
  const admitted: F[] = [];
  const refused: Array<{ file: F; reason: UploadRefusal }> = [];
  for (const file of files) {
    if (!(UPLOAD_TYPES as readonly string[]).includes(file.type)) { refused.push({ file, reason: "type" }); continue; }
    if (file.size > UPLOAD_MAX_BYTES) { refused.push({ file, reason: "size" }); continue; }
    if (waiting >= UPLOAD_MAX_WAITING || bytes + file.size > UPLOAD_MAX_RETAINED_BYTES) { refused.push({ file, reason: "queue_full" }); continue; }
    admitted.push(file);
    waiting += 1;
    bytes += file.size;
  }
  return { admitted, refused };
}

const REFERENCE = /!\[([^\]\n]*)\]\(board-image:([A-Za-z0-9_-]{1,128})\)/g;

/** The Markdown reference inserted once an image is ready. */
export function imageReference(name: string, assetId: string): string {
  const alt = name.replace(/[\[\]\n]/g, " ").trim().slice(0, 100) || "image";
  return `![${alt}](board-image:${assetId})`;
}

export type RichTextPart = { kind: "text"; text: string } | { kind: "image"; alt: string; assetId: string };

/** Text split around `board-image:` references, for the renderer. */
export function splitImageReferences(text: string): RichTextPart[] {
  const parts: RichTextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(REFERENCE)) {
    if (match.index! > last) parts.push({ kind: "text", text: text.slice(last, match.index) });
    parts.push({ kind: "image", alt: match[1]!, assetId: match[2]! });
    last = match.index! + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

/** Appends a reference on its own line, keeping whatever was typed. */
export function appendReference(draft: string, reference: string): string {
  if (draft === "") return reference;
  return draft.endsWith("\n") ? `${draft}${reference}` : `${draft}\n${reference}`;
}
