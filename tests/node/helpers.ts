import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { emptyComposition } from "../../src/contracts/types.ts";
import type { Composition } from "../../src/contracts/types.ts";
import { FIXTURES, Workbench } from "../../src/server/workbench.ts";
import type { WorkbenchOptions } from "../../src/server/workbench.ts";
import { hash } from "../../src/server/assets.ts";

export function temp(t: TestContext): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dexpose-test-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export const workbench = (t: TestContext, options: Partial<WorkbenchOptions> = {}) => new Workbench({ workspace: path.join(temp(t), "ws"), ...options });

export async function listen(t: TestContext, handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export const fixture = (name: string) => new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
export const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected || (() => { throw error; })();

export const ref = (id: string) => ({ kind: "reference", referenceId: id }) as const;
export function composition(slots: Partial<Composition["slots"]> = {}, extra: Partial<Composition> = {}): Composition {
  const base = emptyComposition("comp-test", "Test composition", "2026-12-25T00:00:00Z");
  return { ...base, ...extra, slots: { ...base.slots, ...slots } };
}

export interface ManifestOptions { id?: string; name?: string; anatomy?: string; revision?: number; locks?: string[]; forbidden?: string[]; change?: (manifest: any) => void }
/** Writes a private (not synthetic) identity and returns its manifest path. */
export function privateIdentity(dir: string, o: ManifestOptions = {}): string {
  fs.mkdirSync(dir, { recursive: true });
  const bytes = fixture("identities/fixture-courier/front.png");
  fs.writeFileSync(path.join(dir, "front.png"), bytes);
  const anatomy = o.anatomy ?? "human", revision = o.revision ?? 1;
  const manifest = {
    schemaVersion: 1, kind: "dexpose.identity-manifest", synthetic: false, displayName: o.name ?? "Zephyrine Ashgrove",
    identity: { id: o.id ?? "canary-zephyrine", anatomy, approvalEventId: "event-1", approvedRevision: revision, referenceHashes: [hash(bytes)],
      locks: o.locks ?? ["silver crescent scar under left eye"], forbiddenChanges: o.forbidden ?? ["remove the scar"] },
    approval: { status: "approved", eventId: "event-1", revision, approvedAt: "2026-12-01T00:00:00Z", approvedBy: "Test owner" },
    references: [{ file: "front.png", sha256: hash(bytes), anatomy, view: "front", licenseStatus: "owned", attribution: "Test owner" }],
  };
  o.change?.(manifest);
  const file = path.join(dir, "manifest.json");
  fs.writeFileSync(file, JSON.stringify(manifest));
  return file;
}

/** A stand-in for the gallery that speaks real MCP over HTTP and records what it receives. */
export async function mockGallery(t: TestContext, overrides: { search?: (args: any, origin: string) => unknown; detail?: (args: any, origin: string) => unknown; image?: http.RequestListener; tools?: string[] } = {}) {
  const received: string[] = [];
  let origin = "";
  origin = await listen(t, (request, response) => {
    if (request.method === "GET") {
      received.push(`GET ${request.url}`);
      if (overrides.image) { overrides.image(request, response); return; }
      const name = request.url!.includes("depth") ? "images/h01-stand-front-depth.png" : "images/h01-stand-front.png";
      response.writeHead(200, { "content-type": "image/png" }).end(fixture(name));
      return;
    }
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      received.push(body);
      const message = JSON.parse(body);
      if (message.id === undefined) { response.writeHead(202).end(); return; }
      const send = (result: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
      if (message.method === "initialize") send({ protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1" } });
      else if (message.method === "tools/list") send({ tools: (overrides.tools ?? ["search_poses", "search_costumes", "search_portraits", "search_characters", "get_item_detail"]).map((name) => ({ name, inputSchema: { type: "object" } })) });
      else if (message.method === "ping") send({});
      else {
        const args = message.params.arguments;
        const result = message.params.name === "get_item_detail" ? (overrides.detail ?? ((a, o) => poseItem(o, a.id)))(args, origin) : (overrides.search ?? ((_a, o) => ({ total_matched: 1, items: [poseItem(o)] })))(args, origin);
        send({ content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result) }] });
      }
    });
  });
  return { origin, received, options: { galleryEndpoint: `${origin}/mcp`, egress: { testOrigins: [origin], testRoutes: { "https://ai-pose-gallery.anhao.app": origin } } } satisfies Partial<WorkbenchOptions> };
}

/** Items use real https addresses, which tests route to the mock server. */
export function poseItem(_origin: string, id = "full_single_P015_front", extra: Record<string, unknown> = {}) {
  const base = "https://ai-pose-gallery.anhao.app";
  return { type: "pose", id, name_en: "Standing, hand on hip", angle: "正面", angle_en: "Front", category_en: "Standing", is_nsfw: false,
    image_url: `${base}/img/${id}.png`, mannequin_url: `${base}/img/${id}.png`, thumbnail_url: `${base}/thumbs/${id}.png`, depth_url: `${base}/img/depth/${id}.png`, page_url: `${base}/poses`,
    license: "Original creator; free for personal learning & AI reference, no resale/redistribution", ...extra };
}
