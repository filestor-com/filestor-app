// Infrastructure adapter: normalizes Board images with sharp/libvips
// (docs/design/board-assets.md § New image decoder and metadata policy).
// Constructed only at the composition root. One decode per process: the
// slot is taken before anything is admitted, and a second caller gets null
// (429 BOARD_IMAGE_BUSY) instead of an unbounded queue.
import { createHash } from "crypto";
import sharp, { type Sharp, type SharpOptions } from "sharp";
import {
  BOARD_IMAGE_DEADLINE_MS,
  BOARD_IMAGE_MAX_INPUT_BYTES,
  BOARD_IMAGE_MAX_OUTPUT_BYTES,
  BOARD_IMAGE_MAX_PIXELS,
  BoardImageError,
  type BoardImageProcessor,
  type BoardImageSlot,
  type NormalizedBoardImage,
} from "./board-asset-ports";
import { sniffBoardImage, type SniffedImage } from "./board-image-format";

/** Bump when the encoding policy below changes. */
export const BOARD_IMAGE_NORMALIZATION_VERSION = 1;

export interface SharpBoardImageOptions {
  maxInputBytes?: number;
  maxOutputBytes?: number;
  maxPixels?: number;
  deadlineMs?: number;
}

function encode(pipeline: Sharp, format: SniffedImage): Sharp {
  switch (format.mediaType) {
    case "image/png": return pipeline.png({ compressionLevel: 6 });
    case "image/jpeg": return pipeline.jpeg({ quality: 90 });
    case "image/webp": return format.lossless ? pipeline.webp({ lossless: true, effort: 4 }) : pipeline.webp({ quality: 80, effort: 4 });
  }
}

function refusalFor(error: unknown): BoardImageError {
  if (error instanceof BoardImageError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/timeout/i.test(message)) return new BoardImageError("timeout");
  if (/pixel limit|exceeds pixel/i.test(message)) return new BoardImageError("too_many_pixels");
  return new BoardImageError("malformed");
}

export class SharpBoardImageProcessor implements BoardImageProcessor {
  private held = false;
  private readonly limits: Required<SharpBoardImageOptions>;

  constructor(options: SharpBoardImageOptions = {}) {
    // No cross-request operation cache: every image is decoded afresh.
    sharp.cache(false);
    this.limits = {
      maxInputBytes: options.maxInputBytes ?? BOARD_IMAGE_MAX_INPUT_BYTES,
      maxOutputBytes: options.maxOutputBytes ?? BOARD_IMAGE_MAX_OUTPUT_BYTES,
      maxPixels: options.maxPixels ?? BOARD_IMAGE_MAX_PIXELS,
      deadlineMs: options.deadlineMs ?? BOARD_IMAGE_DEADLINE_MS,
    };
  }

  admit(): BoardImageSlot | null {
    if (this.held) return null;
    this.held = true;
    let released = false;
    return {
      normalize: (input, declaredType) => this.normalize(input, declaredType),
      release: () => {
        if (released) return;
        released = true;
        this.held = false;
      },
    };
  }

  private async normalize(input: Uint8Array, declaredType: string): Promise<NormalizedBoardImage> {
    if (input.byteLength > this.limits.maxInputBytes) throw new BoardImageError("input_too_large");
    const format = sniffBoardImage(input, declaredType);
    const options: SharpOptions = { limitInputPixels: this.limits.maxPixels, failOn: "warning", pages: 1 };
    try {
      const metadata = await sharp(input, options).metadata();
      if ((metadata.pages ?? 1) > 1) throw new BoardImageError("animated");
      const expected = format.mediaType === "image/jpeg" ? "jpeg" : format.mediaType === "image/png" ? "png" : "webp";
      if (metadata.format !== expected) throw new BoardImageError("mismatch");
      if (!metadata.width || !metadata.height) throw new BoardImageError("malformed");
      if (metadata.width * metadata.height > this.limits.maxPixels) throw new BoardImageError("too_many_pixels");
      // Fully decode and re-encode: orientation into pixels, sRGB, and the
      // default output policy, which keeps no EXIF/GPS, XMP, IPTC or ICC.
      const pipeline = sharp(input, options)
        .rotate()
        .toColourspace("srgb")
        .timeout({ seconds: Math.max(1, Math.ceil(this.limits.deadlineMs / 1000)) });
      const { data, info } = await encode(pipeline, format).toBuffer({ resolveWithObject: true });
      if (data.byteLength > this.limits.maxOutputBytes) throw new BoardImageError("output_too_large");
      const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      return {
        bytes,
        mediaType: format.mediaType,
        byteSize: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        width: info.width,
        height: info.height,
        normalizationVersion: BOARD_IMAGE_NORMALIZATION_VERSION,
      };
    } catch (error) {
      throw refusalFor(error);
    }
  }
}
