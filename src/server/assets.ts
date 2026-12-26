/** Content-addressed image store. Bytes are re-hashed on every read. */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { AppError } from "../contracts/errors.ts";
import { inspectImage } from "../media/image.ts";
import type { ImageInfo } from "../media/image.ts";
import type { Workspace } from "./workspace.ts";

interface Entry { extension: string; mediaType: string; bytes: number; width: number; height: number; kept: boolean; usedAt: string }
interface Index { assets: Record<string, Entry>; urls: Record<string, string> }
export interface StoredAsset extends ImageInfo { sha256: string; bytes: Uint8Array }

export const CACHE_LIMIT = 250 * 1024 * 1024;
export const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

export class AssetStore {
  readonly #ws: Workspace;
  readonly #limit: number;
  constructor(workspace: Workspace, limit = CACHE_LIMIT) { this.#ws = workspace; this.#limit = limit; }

  #index(): Index { return (this.#ws.readJson("assets/index.json") as Index | undefined) ?? { assets: {}, urls: {} }; }

  /** Kept assets are your own imports. The rest is cache and can be removed to make room. */
  put(bytes: Uint8Array, options: { declaredType?: string | null; url?: string; kept?: boolean; inUse?: ReadonlySet<string> } = {}): StoredAsset {
    const info = inspectImage(bytes, options.declaredType);
    const sha256 = hash(bytes);
    const index = this.#index();
    const known = index.assets[sha256];
    const kept = options.kept === true || known?.kept === true;
    if (!known) {
      if (!kept) this.#makeRoom(index, bytes.length, options.inUse ?? new Set());
      this.#ws.write(`assets/${sha256}.${info.extension}`, bytes);
    }
    index.assets[sha256] = { extension: info.extension, mediaType: info.mediaType, bytes: bytes.length, width: info.width, height: info.height, kept, usedAt: new Date().toISOString() };
    if (options.url) index.urls[options.url] = sha256;
    this.#ws.writeJson("assets/index.json", index);
    return { ...info, sha256, bytes };
  }

  #makeRoom(index: Index, needed: number, inUse: ReadonlySet<string>): void {
    const cache = Object.entries(index.assets).filter(([, e]) => !e.kept);
    let total = cache.reduce((sum, [, e]) => sum + e.bytes, 0);
    const queue = cache.filter(([sha]) => !inUse.has(sha)).sort(([, a], [, b]) => (a.usedAt < b.usedAt ? -1 : 1));
    // Decide everything first, so a refusal removes nothing.
    const remove: typeof queue = [];
    while (total + needed > this.#limit) {
      const oldest = queue.shift();
      if (!oldest) throw new AppError("CACHE_FULL", "The image cache is full of images your projects use.", 507);
      remove.push(oldest);
      total -= oldest[1].bytes;
    }
    for (const [sha, entry] of remove) {
      fs.rmSync(this.#ws.path(`assets/${sha}.${entry.extension}`), { force: true });
      delete index.assets[sha];
      for (const [url, target] of Object.entries(index.urls)) if (target === sha) delete index.urls[url];
    }
  }

  findByUrl(url: string): string | undefined { return this.#index().urls[url]; }

  get(sha256: string): StoredAsset | null {
    const entry = this.#index().assets[sha256];
    if (!entry) return null;
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(fs.readFileSync(this.#ws.path(`assets/${sha256}.${entry.extension}`))); } catch { return null; }
    if (hash(bytes) !== sha256) throw new AppError("ASSET_TAMPERED", "A stored image was changed on disk. It will not be used.", 409);
    return { ...inspectImage(bytes), sha256, bytes };
  }

  usage(): { cacheBytes: number; keptBytes: number; limit: number } {
    const all = Object.values(this.#index().assets);
    const sum = (kept: boolean) => all.filter((e) => e.kept === kept).reduce((n, e) => n + e.bytes, 0);
    return { cacheBytes: sum(false), keptBytes: sum(true), limit: this.#limit };
  }
}
