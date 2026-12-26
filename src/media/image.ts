/** Identify images from their bytes. Pure module, shared with the browser. */
import { AppError } from "../contracts/errors.ts";

export type MediaType = "image/png" | "image/jpeg" | "image/webp";
export interface ImageInfo { mediaType: MediaType; extension: "png" | "jpg" | "webp"; width: number; height: number }

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_PIXELS = 40_000_000;

const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length));

function dimensions(b: Uint8Array): Omit<ImageInfo, never> | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 33 && v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a && ascii(b, 12, 4) === "IHDR") {
    return { mediaType: "image/png", extension: "png", width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const base = { mediaType: "image/webp", extension: "webp" } as const;
    const chunk = ascii(b, 12, 4);
    if (chunk === "VP8X") return { ...base, width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + (v.getUint32(26, true) >>> 8) };
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const bits = v.getUint32(21, true);
      return { ...base, width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    if (chunk === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return { ...base, width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
    }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let at = 2;
    while (at + 9 < b.length) {
      if (b[at] !== 0xff) return null;
      const marker = b[at + 1]!;
      if (marker === 0xff) { at++; continue; }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mediaType: "image/jpeg", extension: "jpg", width: v.getUint16(at + 7), height: v.getUint16(at + 5) };
      }
      if (marker === 0xda || marker === 0xd9) return null;
      const length = v.getUint16(at + 2);
      if (length < 2) return null;
      at += 2 + length;
    }
  }
  return null;
}

/** Throws unless the bytes are a PNG, JPEG or WebP image of reasonable size. */
export function inspectImage(bytes: Uint8Array, declaredType?: string | null): ImageInfo {
  if (bytes.length === 0) throw new AppError("IMAGE_EMPTY", "The image file is empty.", 422);
  if (bytes.length > MAX_IMAGE_BYTES) throw new AppError("IMAGE_TOO_LARGE", "The image is larger than 15 MB.", 413);
  const info = dimensions(bytes);
  if (!info) throw new AppError("IMAGE_UNSUPPORTED", "The file is not a readable PNG, JPEG or WebP image.", 415);
  if (info.width < 1 || info.height < 1 || info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE || info.width * info.height > MAX_IMAGE_PIXELS) {
    throw new AppError("IMAGE_DIMENSIONS", `The image dimensions are too large. The limit is ${MAX_IMAGE_SIDE} pixels a side.`, 422);
  }
  if (declaredType) {
    const type = declaredType.split(";")[0]!.trim().toLowerCase();
    if (type !== info.mediaType) {
      throw new AppError("IMAGE_TYPE_MISMATCH", `The file was labeled ${type.slice(0, 60)} but contains ${info.mediaType}.`, 415);
    }
  }
  return info;
}
