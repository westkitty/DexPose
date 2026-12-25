/** Encode 8-bit PNG images from raw pixels. */
import { deflateSync } from "node:zlib";
import { crc32 } from "../export/zip.ts";

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Uses a palette when the image has 256 colors or fewer. */
export function encodePng(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const palette = new Map<number, number>();
  const indexed = new Uint8Array(width * height);
  let fits = true;
  for (let i = 0; i < indexed.length; i++) {
    const key = (rgb[i * 3]! << 16) | (rgb[i * 3 + 1]! << 8) | rgb[i * 3 + 2]!;
    let at = palette.get(key);
    if (at === undefined) {
      if (palette.size === 256) { fits = false; break; }
      at = palette.size;
      palette.set(key, at);
    }
    indexed[i] = at;
  }
  const channels = fits ? 1 : 3;
  const source = fits ? indexed : rgb;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const filter = fits ? 0 : 1;
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const value = source[y * stride + x]!;
      raw[y * (stride + 1) + 1 + x] = filter === 1 && x >= channels ? value - source[y * stride + x - channels]! : value;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, fits ? 3 : 2, 0, 0, 0], 8);
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header)];
  if (fits) parts.push(chunk("PLTE", Uint8Array.from([...palette.keys()].flatMap((k) => [k >> 16, (k >> 8) & 255, k & 255]))));
  parts.push(chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array()));
  return new Uint8Array(Buffer.concat(parts));
}
