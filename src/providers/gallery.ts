/**
 * AI Pose Gallery over its public MCP endpoint. Everything it returns is untrusted data:
 * validated, normalised, and never treated as instructions.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AppError } from "../contracts/errors.ts";
import { classifyLicense } from "../contracts/license.ts";
import { asHttpsUrl, parseReference } from "../contracts/types.ts";
import type { Reference, Role, View } from "../contracts/types.ts";
import type { Egress } from "../net/egress.ts";
import { assertGenericQuery } from "../net/query-guard.ts";
import type { PrivateTerms } from "../net/query-guard.ts";
import { parseCursor } from "./catalog.ts";
import { PAGE_SIZE } from "./provider.ts";
import type { Provider, ProviderHealth, ProviderInfo, Resolved, SearchPage, SearchQuery } from "./provider.ts";

export const GALLERY_ENDPOINT = "https://ai-pose-gallery.anhao.app/mcp";
/** Hosts seen in live results on 2026-12-25. Any other host is refused. */
export const GALLERY_HOSTS = ["ai-pose-gallery.anhao.app", "ai-costume-gallery.pages.dev", "ai-costume-anime-gallery.pages.dev", "charadb-2fi.pages.dev"] as const;

const TOOLS: Partial<Record<Role, { tool: string; type: string }>> = {
  pose: { tool: "search_poses", type: "pose" },
  depth: { tool: "search_poses", type: "pose" },
  costume: { tool: "search_costumes", type: "costume" },
  portrait: { tool: "search_portraits", type: "portrait" },
  "character-sheet": { tool: "search_characters", type: "character" },
};
const REQUIRED_TOOLS = ["search_poses", "search_costumes", "search_portraits", "search_characters", "get_item_detail"];

const VIEWS: Record<string, View> = {
  正面: "front", 斜侧: "three-quarter", 侧面: "side", 俯视: "high", 仰视: "low",
  front: "front", "three-quarter": "three-quarter", side: "side", high: "high", low: "low", "high angle": "high", "low angle": "low",
};
/** Upstream labels these categories safe, but they are built around sexualised posing or clothing. */
const SUGGESTIVE = /性感|挤胸|事业线|纯欲|泳装|内衣|\b(sexy|bold|cleavage|bust|lingerie|swimwear|swim|bikini)\b/i;

type Item = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim() : "");
const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

export function isSuggestive(item: Item): boolean {
  return item.is_nsfw === true || SUGGESTIVE.test([item.category, item.category_en, item.system, item.system_en].map(text).join(" "));
}

/** Throws a CONTRACT_INVALID error when a required field is missing or unsafe. */
export function normaliseItem(item: Item, role: Role, retrievedAt: string, allowUrl: (url: string) => void): Reference {
  const sourceId = text(item.id);
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(sourceId)) throw new AppError("CONTRACT_INVALID", "The provider returned an unusable id.", 502);
  const isPose = role === "pose" || role === "depth";
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      if (typeof item[key] !== "string" || item[key] === "") continue;
      const url = asHttpsUrl(item[key], key);
      allowUrl(url);
      return url;
    }
    return undefined;
  };
  const imageUrl = role === "depth" ? pick("depth_url") : isPose ? pick("mannequin_url", "image_url") : pick("image_url");
  if (!imageUrl) throw new AppError("CONTRACT_INVALID", "The provider returned an item without an image.", 502);
  const thumbnailUrl = role === "depth" ? pick("depth_thumbnail_url", "depth_url") : pick("thumbnail_url", "image_url");
  const view = VIEWS[text(item.angle)] ?? VIEWS[text(item.angle_en).toLowerCase()] ?? "unspecified";
  const name = text(item.title_en) || text(item.name_en) || text(item.hairstyle_en) || text(item.title) || text(item.name) || sourceId;
  const license = clip(text(item.license), 480);
  const tags = [text(item.category_en), text(item.hair_length), ...text(item.english_keywords).split(" ")].filter(Boolean).slice(0, 16).map((t) => clip(t, 80));
  const kind = TOOLS[role]!.type;
  const source = typeof item.source_url === "string" && item.source_url ? item.source_url : item.page_url;
  return parseReference({
    schemaVersion: 1,
    id: `gallery:${role === "depth" ? "depth" : kind}.${sourceId}`,
    provider: "gallery",
    sourceId,
    sourceUrl: typeof source === "string" && source ? asHttpsUrl(source, "source_url") : null,
    title: clip(isPose && view !== "unspecified" ? `${name}${role === "depth" ? ", depth" : ""} (${view})` : name, 200),
    role,
    // Every pose, costume and portrait in this gallery is a human figure.
    anatomy: "human",
    view: isPose ? view : "unspecified",
    tags: [...new Set(tags)],
    licenseStatus: classifyLicense(license),
    licenseText: license || "The provider gave no license.",
    attribution: clip(text(item.source) || (/@[\w]+/.exec(license)?.[0] ?? "AI Pose Gallery"), 300),
    retrievedAt,
    ...(isPose ? { pairId: `gallery:${sourceId}`, poseGroupId: `gallery:${sourceId.replace(/_(front|diag|side|high|low)$/, "")}` } : {}),
    imageUrl,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  });
}

export interface GalleryOptions {
  egress: Egress;
  privateTerms: () => PrivateTerms;
  isEnabled: () => boolean;
  endpoint?: string;
  timeoutMs?: number;
  now?: () => Date;
}

export interface Handshake { serverName: string; serverVersion: string; protocolVersion: string; tools: Array<{ name: string; inputSchema: unknown }>; latencyMs: number }

export class GalleryProvider implements Provider {
  readonly #o: GalleryOptions;
  #session: Promise<{ client: Client; handshake: Handshake }> | null = null;
  readonly #cache = new Map<string, { at: number; value: unknown }>();

  constructor(options: GalleryOptions) { this.#o = options; }

  /** The SDK transport gets this function in place of global fetch, so all traffic passes the guard. */
  readonly #fetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    // The optional server-push stream is not needed. 405 is the documented way to decline it.
    if (method !== "POST") return new Response(null, { status: 405 });
    if (typeof init?.body !== "string") throw new AppError("EGRESS_BLOCKED", "Blocked an unexpected request body.", 500);
    const response = await this.#o.egress.request(input, {
      method: "POST", headers: Object.fromEntries(new Headers(init.headers)), body: init.body,
      maxBytes: 4 * 1024 * 1024, timeoutMs: this.#o.timeoutMs ?? 15_000, ...(init.signal ? { signal: init.signal } : {}),
    });
    const bodyless = response.status === 202 || response.status === 204 || response.status === 304;
    return new Response(bodyless ? null : Buffer.from(response.body), { status: response.status, headers: { "content-type": response.headers["content-type"] ?? "" } });
  };

  async connect(): Promise<Handshake> { return (await this.#open()).handshake; }

  #open(): Promise<{ client: Client; handshake: Handshake }> {
    if (!this.#o.isEnabled()) return Promise.reject(new AppError("NETWORK_OFF", "Online references are switched off. Turn on network access to use them.", 403));
    this.#session ??= this.#handshake().catch((error: unknown) => { this.#session = null; throw toAppError(error); });
    return this.#session;
  }

  async #handshake() {
    const started = performance.now();
    const client = new Client({ name: "dexpose", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(this.#o.endpoint ?? GALLERY_ENDPOINT), { fetch: this.#fetch as typeof fetch });
    let protocolVersion = "unknown";
    const original = transport.setProtocolVersion.bind(transport);
    transport.setProtocolVersion = (version) => { protocolVersion = version; original(version); };
    const options = { timeout: this.#o.timeoutMs ?? 15_000 };
    await client.connect(transport as Parameters<Client["connect"]>[0], options);
    const { tools } = await client.listTools({}, options);
    const missing = REQUIRED_TOOLS.filter((name) => !tools.some((tool) => tool.name === name));
    if (missing.length > 0) throw new AppError("PROVIDER_CHANGED", `The gallery no longer offers: ${missing.join(", ")}.`, 502);
    const server = client.getServerVersion();
    return { client, handshake: {
      serverName: clip(text(server?.name), 80), serverVersion: clip(text(server?.version), 40), protocolVersion,
      tools: tools.map((tool) => ({ name: tool.name, inputSchema: tool.inputSchema })), latencyMs: Math.round(performance.now() - started),
    } };
  }

  async #call(name: string, args: Record<string, unknown>): Promise<Item> {
    const key = JSON.stringify([name, args]);
    const cached = this.#cache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000 && this.#o.isEnabled()) return cached.value as Item;
    const { client } = await this.#open();
    let result;
    try {
      result = await client.callTool({ name, arguments: args }, undefined, { timeout: this.#o.timeoutMs ?? 15_000 });
    } catch (error) { this.#session = null; throw toAppError(error); }
    const content = Array.isArray(result.content) ? result.content : [];
    const first = content.find((block: { type?: string }) => block.type === "text") as { text?: string } | undefined;
    if (result.isError) {
      if (/not found/i.test(first?.text ?? "")) throw new AppError("REFERENCE_NOT_FOUND", "The gallery no longer has that reference.", 404);
      throw new AppError("UPSTREAM_ERROR", "The gallery could not complete this request.", 502);
    }
    let value: unknown;
    try { value = JSON.parse(first?.text ?? ""); } catch { throw new AppError("UPSTREAM_MALFORMED", "The gallery sent a response that could not be read.", 502); }
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new AppError("UPSTREAM_MALFORMED", "The gallery sent a response that could not be read.", 502);
    this.#cache.set(key, { at: Date.now(), value });
    if (this.#cache.size > 200) this.#cache.delete(this.#cache.keys().next().value!);
    return value as Item;
  }

  #normalise(item: Item, role: Role): Reference {
    return normaliseItem(item, role, (this.#o.now?.() ?? new Date()).toISOString(), (url) => { this.#o.egress.check(url); });
  }

  async discover(): Promise<ProviderInfo> {
    return { id: "gallery", label: "AI Pose Gallery", description: "Online gallery of human poses, depth maps, costumes and portraits. Your search words are sent to it.",
      remote: true, roles: Object.keys(TOOLS) as Role[], anatomies: ["human"] };
  }

  async search(query: SearchQuery): Promise<SearchPage> {
    const target = TOOLS[query.role];
    if (!target) throw new AppError("ROLE_UNSUPPORTED", `The gallery has no ${query.role} references.`, 400);
    const offset = parseCursor(query.cursor);
    const safe = assertGenericQuery(query.query, this.#o.privateTerms());
    const args: Record<string, unknown> = { limit: PAGE_SIZE, offset };
    if (safe) args.query = safe;
    const isPose = target.type === "pose";
    if (isPose && query.view === "back") return { references: [], total: 0, nextCursor: null, hidden: { suggestive: 0, malformed: 0 } };
    if (isPose && query.view && query.view !== "unspecified") args.angle = query.view;
    const value = await this.#call(target.tool, args);
    if (!Array.isArray(value.items) || typeof value.total_matched !== "number" || !Number.isSafeInteger(value.total_matched) || value.total_matched < 0) {
      throw new AppError("UPSTREAM_MALFORMED", "The gallery sent a response that could not be read.", 502);
    }
    const page: SearchPage = { references: [], total: value.total_matched, nextCursor: null, hidden: { suggestive: 0, malformed: 0 } };
    const items = value.items.slice(0, PAGE_SIZE) as unknown[];
    for (const item of items) {
      if (typeof item !== "object" || item === null) { page.hidden.malformed++; continue; }
      if (isSuggestive(item as Item)) { page.hidden.suggestive++; continue; }
      try { page.references.push(this.#normalise(item as Item, query.role)); } catch { page.hidden.malformed++; }
    }
    if (items.length > 0 && offset + items.length < value.total_matched) page.nextCursor = String(offset + items.length);
    return page;
  }

  async resolve(id: string): Promise<Resolved> {
    const match = /^gallery:(pose|depth|costume|portrait|character)\.([A-Za-z0-9_-]{1,80})$/.exec(id);
    if (!match) throw new AppError("REFERENCE_NOT_FOUND", "That reference could not be found.", 404);
    const role: Role = match[1] === "character" ? "character-sheet" : (match[1] as Role);
    assertGenericQuery(match[2]!.replace(/[_-]/g, " "), this.#o.privateTerms());
    const isPose = role === "pose" || role === "depth";
    const item = await this.#call("get_item_detail", { type: isPose ? "pose" : TOOLS[role]!.type, id: match[2]!, include_image: false });
    if (isSuggestive(item)) throw new AppError("REFERENCE_HIDDEN", "This reference is hidden by the content filter.", 403);
    if (text(item.id) !== match[2]) throw new AppError("UPSTREAM_MALFORMED", "The gallery returned a different reference from the one requested.", 502);
    const reference = this.#normalise(item, role);
    if (!isPose) return { reference, views: [reference], pair: null };
    const views: Reference[] = [];
    for (const other of Array.isArray(item.all_angles) ? (item.all_angles as Item[]).slice(0, 12) : []) {
      try {
        const thumbs = text(other.id) === match[2] ? {} : { thumbnail_url: other.mannequin_url, depth_thumbnail_url: other.depth_url };
        views.push(this.#normalise({ ...item, angle_en: undefined, ...other, ...thumbs }, role));
      } catch { /* A malformed view is left out. */ }
    }
    let pair: Reference | null = null;
    try { pair = this.#normalise(item, role === "pose" ? "depth" : "pose"); } catch { /* No depth map for this pose. */ }
    return { reference, views: views.length > 0 ? views : [reference], pair };
  }

  async health(): Promise<ProviderHealth> {
    if (!this.#o.isEnabled()) return { ok: false, status: "off", detail: "Switched off. Nothing is sent." };
    const started = performance.now();
    try {
      const { client, handshake } = await this.#open();
      await client.ping({ timeout: 8000 }).catch(() => { throw new AppError("UPSTREAM_UNREACHABLE", "The provider could not be reached.", 502); });
      return { ok: true, status: "ready", detail: `${handshake.serverName} ${handshake.serverVersion}`, latencyMs: Math.round(performance.now() - started) };
    } catch (error) {
      this.#session = null;
      return { ok: false, status: "unavailable", detail: toAppError(error).message };
    }
  }
}

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Error && /timed? ?out/i.test(error.message)) return new AppError("UPSTREAM_TIMEOUT", "The provider took too long to respond.", 504);
  return new AppError("UPSTREAM_ERROR", "The provider sent an unexpected response.", 502);
}
