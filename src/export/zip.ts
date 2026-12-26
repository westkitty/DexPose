/**
 * Minimal zip support. Writing stores entries uncompressed with a fixed date, so equal
 * input gives equal bytes. Pure module, shared with the browser.
 */
import { AppError } from "../contracts/errors.ts";

export type FileMap = Map<string, Uint8Array>;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const FLAG_UTF8 = 0x0800;
const DOS_DATE = 0x0021; // 1980-01-01

/** Accepts only plain relative paths: no traversal, absolute path, drive letter or backslash. */
export function isSafePath(name: string): boolean {
  return name.length > 0 && name.length <= 200 && !/[\\\0:]/.test(name) && !name.startsWith("/")
    && name.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

export function writeZip(files: FileMap): Uint8Array {
  const names = [...files.keys()].sort();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const name of names) {
    if (!isSafePath(name)) throw new AppError("ZIP_PATH", "Refusing to write an unsafe path to a zip file.", 500);
    const data = files.get(name)!;
    const encoded = new TextEncoder().encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, FLAG_UTF8, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, encoded.length, true);
    chunks.push(new Uint8Array(local.buffer), encoded, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, FLAG_UTF8, true);
    entry.setUint16(14, DOS_DATE, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, encoded.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), encoded);
    offset += 30 + encoded.length + data.length;
  }
  const size = central.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, names.length, true);
  end.setUint16(10, names.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const chunk of all) { out.set(chunk, at); at += chunk.length; }
  return out;
}

async function inflate(data: Uint8Array, expected: number): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const out = new Uint8Array(expected);
  let at = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > expected) { await reader.cancel(); throw bad("an entry is larger than it declares"); }
    out.set(value, at);
    at += value.length;
  }
  if (at !== expected) throw bad("an entry is shorter than it declares");
  return out;
}

const bad = (why: string) => new AppError("ZIP_INVALID", `This zip file cannot be read: ${why}.`, 422);

/** Reads stored or deflated entries, with limits that stop decompression bombs. */
export async function readZip(bytes: Uint8Array, limits = { entries: 2000, total: 300 * 1024 * 1024 }): Promise<FileMap> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw bad("no zip directory was found");
  const count = view.getUint16(end + 10, true);
  if (count > limits.entries) throw bad("it has too many entries");
  let at = view.getUint32(end + 16, true);
  let total = 0;
  const files: FileMap = new Map();
  try {
    for (let n = 0; n < count; n++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw bad("its directory is damaged");
      const flags = view.getUint16(at + 8, true);
      const method = view.getUint16(at + 10, true);
      const crc = view.getUint32(at + 16, true);
      const packed = view.getUint32(at + 20, true);
      const size = view.getUint32(at + 24, true);
      const nameLength = view.getUint16(at + 28, true);
      const local = view.getUint32(at + 42, true);
      const name = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(at + 46, at + 46 + nameLength));
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (name.endsWith("/") && size === 0) continue;
      if (flags & 1) throw bad("it is encrypted");
      if (!isSafePath(name)) throw bad("it contains an unsafe path");
      if (files.has(name)) throw bad("it contains the same path twice");
      total += size;
      if (total > limits.total) throw bad("its contents are too large");
      if (view.getUint32(local, true) !== 0x04034b50) throw bad("an entry is damaged");
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const raw = bytes.subarray(start, start + packed);
      if (raw.length !== packed) throw bad("it is truncated");
      let data: Uint8Array;
      if (method === 0) {
        if (packed !== size) throw bad("an entry is damaged");
        data = raw.slice();
      } else if (method === 8) data = await inflate(raw, size);
      else throw bad("it uses an unsupported compression method");
      if (crc32(data) !== crc) throw bad("an entry failed its checksum");
      files.set(name, data);
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw bad("its structure is damaged");
  }
  return files;
}
