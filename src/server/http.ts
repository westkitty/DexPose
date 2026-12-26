/** Loopback HTTP server for the workbench. */
import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { AppError } from "../contracts/errors.ts";
import { ANATOMIES, PROVIDER_IDS, ROLES, VIEWS, asBoolean, asEnum, asObject, asString, onlyKeys } from "../contracts/types.ts";
import { MAX_IMAGE_BYTES } from "../media/image.ts";
import { browserModule } from "./browser-modules.ts";
import { FIXTURES, REPO_ROOT } from "./workbench.ts";
import type { Workbench } from "./workbench.ts";
import type { Settings } from "./workspace.ts";

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const STATIC: Record<string, [string, string]> = { "/app.js": ["app.js", "text/javascript"], "/styles.css": ["styles.css", "text/css"] };

interface Reply { status?: number; type: string; body: string | Uint8Array; headers?: Record<string, string> }
const json = (value: unknown, status = 200): Reply => ({ status, type: "application/json", body: JSON.stringify(value) });

export interface RunningServer { url: string; origin: string; token: string; close(): Promise<void> }

export async function startServer(workbench: Workbench, port = 4173): Promise<RunningServer> {
  const token = randomBytes(32).toString("base64url");
  let hosts: string[] = [];
  const server = http.createServer((request, response) => {
    handle(request).catch((error: unknown): Reply => {
      if (error instanceof AppError) return json({ error: { code: error.code, message: error.message } }, error.status);
      console.error("Unexpected error:", error);
      return json({ error: { code: "INTERNAL", message: "Something went wrong in the local service. Details are in the terminal." } }, 500);
    }).then((reply) => {
      response.writeHead(reply.status ?? 200, {
        "content-type": reply.type.startsWith("text/") ? `${reply.type}; charset=utf-8` : reply.type, "cache-control": "no-store",
        "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
        "cross-origin-resource-policy": "same-origin", "cross-origin-opener-policy": "same-origin", ...reply.headers,
      });
      response.end(request.method === "HEAD" ? undefined : reply.body);
      // An unread upload would otherwise hold the connection open.
      if (!request.complete) request.destroy();
    }).catch((error: unknown) => { console.error("Could not send a reply:", error); response.destroy(); });
  });
  server.requestTimeout = 60_000;

  function guard(request: http.IncomingMessage): void {
    const host = request.headers.host ?? "";
    if (!hosts.includes(host)) throw new AppError("HOST_REJECTED", "This address is not allowed.", 403);
    const { origin } = request.headers;
    if (origin !== undefined && origin !== `http://${host}`) throw new AppError("ORIGIN_REJECTED", "Requests from other sites are not allowed.", 403);
    const site = request.headers["sec-fetch-site"];
    if (site !== undefined && site !== "same-origin" && site !== "none") throw new AppError("ORIGIN_REJECTED", "Requests from other sites are not allowed.", 403);
  }

  function authorise(request: http.IncomingMessage): void {
    const given = Buffer.from(String(request.headers["x-dexpose-session"] ?? "")), expected = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new AppError("SESSION_REQUIRED", "This page has no valid session. Open the address printed in the terminal.", 401);
    }
  }

  async function readBody(request: http.IncomingMessage, limit: number): Promise<Uint8Array> {
    const tooLarge = () => new AppError("BODY_TOO_LARGE", "The upload is too large.", 413);
    if (Number(request.headers["content-length"] ?? 0) > limit) throw tooLarge();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) throw tooLarge();
      chunks.push(chunk);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }

  async function readJson(request: http.IncomingMessage): Promise<Record<string, unknown>> {
    if (!/^application\/json\b/.test(request.headers["content-type"] ?? "")) throw new AppError("BODY_TYPE", "Expected a JSON body.", 415);
    const body = await readBody(request, 256 * 1024);
    let value: unknown;
    try { value = JSON.parse(new TextDecoder().decode(body)); } catch { throw new AppError("BODY_INVALID", "The request body is not valid JSON.", 400); }
    return asObject(value, "body");
  }

  async function handle(request: http.IncomingMessage): Promise<Reply> {
    guard(request);
    const url = new URL(request.url ?? "/", "http://localhost");
    const method = request.method === "HEAD" ? "GET" : request.method ?? "GET";
    if (url.pathname.startsWith("/api/")) {
      authorise(request);
      return api(method, url, request);
    }
    if (method !== "GET") throw new AppError("METHOD", "This method is not supported.", 405);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return { type: "text/html", body: fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8").replace('name="dexpose-mode" content="demo"', 'name="dexpose-mode" content="local"') };
    }
    const file = Object.hasOwn(STATIC, url.pathname) ? STATIC[url.pathname] : undefined;
    if (file) return { type: file[1], body: fs.readFileSync(path.join(REPO_ROOT, file[0]), "utf8") };
    const web = /^\/web\/([a-z-]+\.js)$/.exec(url.pathname);
    if (web && fs.existsSync(path.join(REPO_ROOT, "web", web[1]!))) return { type: "text/javascript", body: fs.readFileSync(path.join(REPO_ROOT, "web", web[1]!), "utf8") };
    if (url.pathname === "/web/icon.svg") return { type: "image/svg+xml", body: fs.readFileSync(path.join(REPO_ROOT, "web/icon.svg"), "utf8") };
    const lib = /^\/lib\/([a-z]+\/[a-z]+)\.js$/.exec(url.pathname);
    const code = lib ? browserModule(lib[1]!) : null;
    if (code !== null) return { type: "text/javascript", body: code };
    throw new AppError("NOT_FOUND", "Not found.", 404);
  }

  const picture = (image: { bytes: Uint8Array; info: { mediaType: string } }): Reply => ({ type: image.info.mediaType, body: image.bytes });

  async function api(method: string, url: URL, request: http.IncomingMessage): Promise<Reply> {
    const parts = url.pathname.slice(5).split("/").map((part) => {
      try { return decodeURIComponent(part); } catch { throw new AppError("NOT_FOUND", "Not found.", 404); }
    });
    const [area, id, action, extra] = parts;
    const q = url.searchParams;
    switch (`${method} ${area}${id === undefined ? "" : "/:id"}${action === undefined ? "" : `/${action}`}${extra === undefined ? "" : "/:extra"}`) {
      case "GET state": {
        const providers = await Promise.all(PROVIDER_IDS.map((p) => workbench.providers[p].discover()));
        return json({ settings: workbench.workspace.settings(), providers, usage: workbench.assets.usage(), workspace: workbench.workspace.root });
      }
      case "GET health/:id": return json(await workbench.providers[asEnum(id, PROVIDER_IDS, "provider")].health());
      case "GET activity": return json({ requests: [...workbench.egress.log].reverse() });
      case "PUT settings": {
        const body = await readJson(request);
        onlyKeys(body, ["networkEnabled", "agentIdentityAccess"], "settings");
        const change: Partial<Settings> = {};
        for (const key of ["networkEnabled", "agentIdentityAccess"] as const) if (body[key] !== undefined) change[key] = asBoolean(body[key], key);
        return json(workbench.workspace.updateSettings(change));
      }
      case "GET search": {
        const optional = <T extends string>(name: string, allowed: readonly T[]) => (q.get(name) ? asEnum(q.get(name), allowed, name) : undefined);
        return json(await workbench.search(asEnum(q.get("provider"), PROVIDER_IDS, "provider"), {
          query: asString(q.get("q") ?? "", "q", 200, 0), role: asEnum(q.get("role"), ROLES, "role"),
          view: optional("view", VIEWS), anatomy: optional("anatomy", ANATOMIES), cursor: q.get("cursor") ?? undefined,
        }));
      }
      case "GET references/:id": return json(await workbench.resolve(id!));
      case "GET references/:id/image": return picture(await workbench.image(id!, q.get("size") === "full" ? "full" : "thumb"));
      case "POST references": {
        let metadata: unknown;
        try { metadata = JSON.parse(decodeURIComponent(String(request.headers["x-dexpose-metadata"] ?? ""))); } catch { throw new AppError("BODY_INVALID", "The image details could not be read.", 400); }
        return json(workbench.importReference(metadata, await readBody(request, MAX_IMAGE_BYTES), request.headers["content-type"] ?? null), 201);
      }
      case "GET identities": return json({ identities: workbench.vault.list() });
      case "POST identities": {
        const body = await readJson(request);
        onlyKeys(body, ["manifestPath", "synthetic"], "body");
        if (body.synthetic === true) {
          const root = path.join(FIXTURES, "identities");
          return json({ identities: fs.readdirSync(root).sort().map((name) => workbench.vault.import(path.join(root, name, "manifest.json"))) }, 201);
        }
        return json({ identities: [workbench.vault.import(asString(body.manifestPath, "manifestPath", 1000).trim())] }, 201);
      }
      case "GET identities/:id/images/:extra": return picture(workbench.vault.image(id!, extra!));
      case "POST assess": return json(workbench.assess((await readJson(request)).composition));
      case "GET projects": return json({ projects: workbench.projects() });
      case "GET projects/:id": return json(workbench.project(id!));
      case "PUT projects/:id": {
        const body = await readJson(request);
        const composition = asObject(body.composition, "composition");
        if (composition.id !== id) throw new AppError("BODY_INVALID", "The project address and content do not match.", 400);
        if (typeof body.expectedRevision !== "number") throw new AppError("BODY_INVALID", "expectedRevision is required.", 400);
        return json(workbench.save(composition, body.expectedRevision));
      }
      case "GET packets": return json({ packets: await workbench.packets() });
      case "POST packets": {
        const body = await readJson(request);
        onlyKeys(body, ["projectId", "includeIdentityImages"], "body");
        return json(await workbench.export(asString(body.projectId, "projectId", 64), { includeIdentityImages: body.includeIdentityImages === true }), 201);
      }
      case "GET packets/:id": return json(await workbench.packet(id!));
      case "GET packets/:id/zip": return { type: "application/zip", body: await workbench.packetZip(id!), headers: { "content-disposition": `attachment; filename="${id}.zip"` } };
      case "POST packets/:id":
        if (id === "open") return json(await workbench.openPacket(await readBody(request, 100 * 1024 * 1024)));
    }
    throw new AppError("NOT_FOUND", "Not found.", 404);
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => reject(error.code === "EADDRINUSE"
      ? new AppError("PORT_IN_USE", `Port ${port} is already in use. Choose another with --port.`, 500) : error));
    server.listen(port, "127.0.0.1", resolve);
  });
  const actual = (server.address() as AddressInfo).port;
  hosts = [`127.0.0.1:${actual}`, `localhost:${actual}`];
  const origin = `http://127.0.0.1:${actual}`;
  return { origin, token, url: `${origin}/#session=${token}`, close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }) };
}
