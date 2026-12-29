// Container sniffing for Board images (docs/design/board-assets.md § New image
// decoder and metadata policy). Pure: decides the format from magic bytes and,
// for WebP, the lossy/lossless mode by walking bounded RIFF chunks. It never
// searches arbitrary bytes for a FourCC or trusts a filename. The decoder still
// fully validates the stream afterwards.
import { BoardImageError, type BoardImageMediaType } from "./board-asset-ports";

export type SniffedImage =
  | { mediaType: "image/png" }
  | { mediaType: "image/jpeg" }
  | { mediaType: "image/webp"; lossless: boolean };

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function u32le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

/** The WebP chunks in order, with bounds and padding checked. */
function webpChunks(bytes: Uint8Array): string[] {
  if (bytes.length < 12) throw new BoardImageError("malformed");
  const riffSize = u32le(bytes, 4);
  // The RIFF size counts everything after its own field; trailing bytes or
  // a short file are both malformed.
  if (riffSize + 8 !== bytes.length || riffSize % 2 !== 0) throw new BoardImageError("malformed");
  const chunks: string[] = [];
  let offset = 12;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new BoardImageError("malformed");
    const fourcc = ascii(bytes, offset, 4);
    const size = u32le(bytes, offset + 4);
    const next = offset + 8 + size + (size % 2);
    if (next > bytes.length) throw new BoardImageError("malformed");
    chunks.push(fourcc);
    if (chunks.length > 64) throw new BoardImageError("malformed");
    offset = next;
  }
  return chunks;
}

function u32be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

/** Walks PNG chunks up to the first image data with bounds checked. An
 *  `acTL` chunk (animated PNG) is refused: decoders show only its first
 *  frame, which would silently flatten an animation. */
function checkPng(bytes: Uint8Array): void {
  let offset = 8;
  for (let count = 0; ; count++) {
    if (count > 1024 || offset + 12 > bytes.length) throw new BoardImageError("malformed");
    const length = u32be(bytes, offset);
    const type = ascii(bytes, offset + 4, 4);
    if (count === 0 && type !== "IHDR") throw new BoardImageError("malformed");
    if (offset + 12 + length > bytes.length) throw new BoardImageError("malformed");
    if (type === "acTL" || type === "fcTL" || type === "fdAT") throw new BoardImageError("animated");
    if (type === "IDAT" || type === "IEND") return;
    offset += 12 + length;
  }
}

function sniffWebp(bytes: Uint8Array): SniffedImage {
  const chunks = webpChunks(bytes);
  const images = chunks.filter((chunk) => chunk === "VP8 " || chunk === "VP8L");
  if (chunks.includes("ANIM") || chunks.includes("ANMF")) throw new BoardImageError("animated");
  if (chunks[0] === "VP8X") {
    if (images.length !== 1) throw new BoardImageError("malformed");
  } else if (chunks.length !== 1 || images.length !== 1) {
    // A simple WebP is exactly one image chunk.
    throw new BoardImageError("malformed");
  }
  return { mediaType: "image/webp", lossless: images[0] === "VP8L" };
}

/** Decides the format from the bytes and checks the declared type. */
export function sniffBoardImage(bytes: Uint8Array, declaredType: string): SniffedImage {
  let sniffed: SniffedImage;
  if (bytes.length >= 8 && PNG.every((value, index) => bytes[index] === value)) {
    checkPng(bytes);
    sniffed = { mediaType: "image/png" };
  }
  else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) sniffed = { mediaType: "image/jpeg" };
  else if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") sniffed = sniffWebp(bytes);
  else throw new BoardImageError("unsupported");
  const declared = declaredType.split(";")[0].trim().toLowerCase();
  if (declared !== sniffed.mediaType) throw new BoardImageError("mismatch");
  return sniffed;
}

export function isBoardImageMediaType(value: string): value is BoardImageMediaType {
  return value === "image/png" || value === "image/jpeg" || value === "image/webp";
}
