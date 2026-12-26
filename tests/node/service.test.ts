import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ComfyUiAdapter, assertLoopback, reviewRender } from "../../src/renderers/comfyui.ts";
import { createBackup, restoreBackup } from "../../src/server/backup.ts";
import { BROWSER_MODULES, browserModule } from "../../src/server/browser-modules.ts";
import { buildDemo } from "../../src/server/build-demo.ts";
import { startServer } from "../../src/server/http.ts";
import { REPO_ROOT, Workbench } from "../../src/server/workbench.ts";
import { AssetStore } from "../../src/server/assets.ts";
import { code, composition, fixture, listen, privateIdentity, ref, temp, workbench } from "./helpers.ts";

const POSE = { pose: ref("synthetic:h03-walk-side"), depth: ref("synthetic:h03-walk-side-depth") };

/** Raw request, so Host and Origin can be forged. */
function raw(origin: string, target: string, headers: Record<string, string> = {}, method = "GET", body?: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(origin + target, { method, headers }, (response) => {
      let text = "";
      response.on("data", (c) => { text += c; });
      response.on("end", () => resolve({ status: response.statusCode!, headers: response.headers, body: text }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

test("server: loopback only, with Host, Origin and session checks", async (t) => {
  const w = workbench(t), server = await startServer(w, 0);
  t.after(() => server.close());
  const session = { "x-dexpose-session": server.token };
  assert.equal(new URL(server.origin).hostname, "127.0.0.1");
  assert.equal((await raw(server.origin, "/api/state", session)).status, 200);
  assert.equal((await raw(server.origin, "/api/state")).status, 401);
  assert.equal((await raw(server.origin, "/api/state", { "x-dexpose-session": "x".repeat(server.token.length) })).status, 401);
  for (const headers of [{ host: "evil.example" }, { host: `127.0.0.1.evil.example` }, { origin: "https://evil.example" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }] as Array<Record<string, string>>) {
    for (const target of ["/", "/api/state"]) assert.equal((await raw(server.origin, target, { ...session, ...headers })).status, 403, JSON.stringify(headers));
  }
  const page = await raw(server.origin, "/");
  assert.ok(!page.body.includes(server.token), "the page itself never contains the session key");
  assert.equal(page.headers["access-control-allow-origin"], undefined);
  assert.match(String(page.headers["content-security-policy"]), /default-src 'none'.*frame-ancestors 'none'/);
  for (const target of ["/package.json", "/src/cli.ts", "/../package.json", "/web/%2e%2e/package.json", "/lib/server/http.js", "/lib/net/egress.js", "/workspace/settings.json", "/fixtures/catalog.json", "/__proto__", "/constructor"]) {
    assert.equal((await raw(server.origin, target)).status, 404, target);
  }
});

test("server: bad bodies are refused and errors never expose internals", async (t) => {
  const w = workbench(t), server = await startServer(w, 0);
  t.after(() => server.close());
  const h = { "x-dexpose-session": server.token, "content-type": "application/json" };
  assert.equal((await raw(server.origin, "/api/settings", { ...h, "content-type": "text/plain" }, "PUT", "{}")).status, 415);
  assert.equal((await raw(server.origin, "/api/settings", h, "PUT", "{")).status, 400);
  assert.equal((await raw(server.origin, "/api/settings", h, "PUT", '{"networkEnabled":"yes"}')).status, 422);
  assert.equal((await raw(server.origin, "/api/settings", h, "PUT", '{"root":"/"}')).status, 422);
  assert.equal(w.workspace.settings().networkEnabled, false);
  assert.equal((await raw(server.origin, "/api/assess", h, "POST", `{"x":"${"y".repeat(300_000)}"}`).catch(() => ({ status: 413 }))).status, 413);
  assert.equal((await raw(server.origin, "/api/references/%zz", h)).status, 404);
  assert.equal((await raw(server.origin, "/api/identities/fixture-hound/images/..%2f..", h)).status, 404);
  assert.equal((await raw(server.origin, "/api/packets/..%2f..%2fetc/zip", h)).status, 404);
  assert.equal((await raw(server.origin, "/api/projects/__proto__", h)).status, 404);
  const manifest = await raw(server.origin, "/api/identities", h, "POST", JSON.stringify({ manifestPath: "/etc/passwd.json" }));
  assert.equal(manifest.status, 422);
  assert.ok(!manifest.body.includes("/etc"));
});

test("library import keeps pairs honest and refuses contradictory rights", async (t) => {
  const w = workbench(t);
  const meta = { title: "T", role: "pose", anatomy: "human", view: "front", licenseStatus: "owned", attribution: "Me" };
  const pose = w.importReference(meta, fixture("images/h01-stand-front.png"), "image/png");
  const depth = w.importReference({ ...meta, role: "depth", view: "side", anatomy: "canine", pairedWith: pose.id }, fixture("images/h01-stand-front-depth.png"), "image/png");
  assert.deepEqual([depth.view, depth.anatomy, depth.pairId], ["front", "human", pose.pairId], "a paired depth map takes its view and anatomy from the pose");
  assert.equal(w.assess(composition({ pose: ref(pose.id), depth: ref(depth.id) })).status, "warnings");
  const loose = w.importReference({ ...meta, role: "depth" }, fixture("images/h01-stand-side-depth.png"), "image/png");
  assert.ok(w.assess(composition({ pose: ref(pose.id), depth: ref(loose.id) })).findings.some((f) => f.code === "depth-unpaired"));
  assert.throws(() => w.importReference(meta, fixture("images/h01-stand-front.png"), "image/png"), code("REFERENCE_EXISTS"));
  assert.throws(() => w.importReference({ ...meta, role: "identity" }, fixture("images/h01-stand-low.png"), "image/png"), code("ROLE_UNSUPPORTED"));
  assert.throws(() => w.importReference({ ...meta, licenseStatus: "public-domain", licenseText: "no redistribution" }, fixture("images/h01-stand-low.png"), "image/png"), code("LICENSE_CONFLICT"));
  assert.throws(() => w.importReference(meta, new TextEncoder().encode("<svg/>"), "image/svg+xml"), code("IMAGE_UNSUPPORTED"));
  fs.appendFileSync(w.workspace.path(`assets/${pose.sha256}.png`), "x");
  await assert.rejects(w.image(pose.id, "full"), code("ASSET_TAMPERED"));
});

test("the cache stays under its limit and never drops images in use", (t) => {
  const w = workbench(t);
  const [a, b, c] = ["images/h01-stand-front.png", "images/h01-stand-side.png", "images/h01-stand-high.png"].map(fixture) as [Uint8Array, Uint8Array, Uint8Array];
  const store = new AssetStore(w.workspace, a.length + b.length + c.length - 1);
  const first = store.put(a, { url: "https://x/a" }), second = store.put(b);
  store.put(c, { inUse: new Set([second.sha256]) });
  assert.equal(store.get(first.sha256), null);
  assert.equal(store.findByUrl("https://x/a"), undefined);
  assert.ok(store.get(second.sha256));
  assert.ok(store.usage().cacheBytes <= store.usage().limit);
  const small = new AssetStore(workbench(t).workspace, a.length + b.length + 10);
  const kept = small.put(a), loose = small.put(new Uint8Array([...fixture("images/style-flat.png")].slice()), {});
  assert.throws(() => small.put(new Uint8Array([...b, ...new Uint8Array(a.length)]), { inUse: new Set([kept.sha256]) }), code("CACHE_FULL"));
  assert.ok(small.get(loose.sha256), "a refusal removes nothing");
});

async function agent(t: import("node:test").TestContext, root: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(REPO_ROOT, "src/cli.ts"), "mcp", "--workspace", root], stderr: "pipe" }));
  t.after(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { error: result.isError === true, value: JSON.parse((result.content as Array<{ text: string }>)[0]!.text) };
  };
  return { client, call };
}

test("agent tools: a real stdio process, read-only, with private identities withheld", async (t) => {
  const w = workbench(t);
  w.vault.import(privateIdentity(temp(t)));
  w.save(composition(POSE, { id: "comp-study" }), 0);
  w.save(composition(POSE, { id: "comp-private", title: "Zephyrine runs", identityId: "canary-zephyrine", identityRevision: 1 }), 0);
  const study = await w.export("comp-study"), secret = await w.export("comp-private");
  const { client, call } = await agent(t, w.workspace.root);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name), ["dexpose_status", "search_references", "get_reference", "list_compositions", "validate_composition", "list_packets", "get_packet"]);
  assert.ok(tools.every((x) => x.annotations?.readOnlyHint === true && x.annotations.destructiveHint === false));
  const snapshot = () => JSON.stringify(fs.readdirSync(w.workspace.root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = path.join(e.parentPath, e.name); return [f, fs.statSync(f).mtimeMs]; }));
  const before = snapshot(), said: string[] = [];
  const ask = async (name: string, args?: Record<string, unknown>) => { const r = await call(name, args); said.push(JSON.stringify(r.value)); return r; };
  assert.equal((await ask("search_references", { provider: "quadruped", role: "pose", query: "trot", view: "side" })).value.references[0].id, "quadruped:d03-trot-side");
  assert.equal((await ask("get_reference", { id: "synthetic:h03-walk-side" })).value.pair.role, "depth");
  assert.equal((await ask("search_references", { provider: "gallery", role: "pose", query: "standing" })).value.code, "NETWORK_OFF");
  assert.deepEqual((await ask("list_compositions")).value.withheld, 1);
  assert.equal((await ask("validate_composition", { id: "comp-study" })).value.status, "warnings");
  assert.equal((await ask("validate_composition", { composition: composition({ depth: POSE.depth }) })).value.status, "blocked");
  assert.equal((await ask("validate_composition", { id: "comp-private" })).value.code, "WITHHELD");
  assert.equal((await ask("validate_composition", { composition: composition(POSE, { identityId: "canary-zephyrine", identityRevision: 1 }) })).value.code, "WITHHELD");
  assert.equal((await ask("list_packets")).value.packets.length, 1);
  assert.equal((await ask("get_packet", { id: study.id })).value.packet.contentDigest, study.packet.contentDigest);
  assert.equal((await ask("get_packet", { id: secret.id })).value.code, "WITHHELD");
  assert.equal((await ask("get_packet", { id: "../../etc" })).value.code, "PACKET_NOT_FOUND");
  assert.ok(!/zephyrine|scar|ashgrove/i.test(said.join()), "nothing about the private identity is said");
  assert.equal(snapshot(), before, "reading changes no file");
  w.workspace.updateSettings({ agentIdentityAccess: true });
  assert.equal((await call("get_packet", { id: secret.id })).value.packet.canonical, true);
});

test("read-only workbench cannot write", async (t) => {
  const w = workbench(t);
  w.save(composition(POSE), 0);
  const reader = new Workbench({ workspace: w.workspace.root, readOnly: true });
  assert.throws(() => reader.save(composition(POSE), 1), code("READ_ONLY"));
  assert.throws(() => reader.workspace.updateSettings({ networkEnabled: true }), code("READ_ONLY"));
  await assert.rejects(reader.export("comp-test"), code("READ_ONLY"));
});

test("backup and restore round trip, with switches off and no overwriting", async (t) => {
  const w = workbench(t), target = path.join(temp(t), "restored"), dir = temp(t);
  w.vault.import(privateIdentity(dir));
  const mine = w.importReference({ title: "T", role: "style", anatomy: "not-applicable", view: "unspecified", licenseStatus: "owned", attribution: "Me" }, fixture("images/style-flat.png"), "image/png");
  w.save(composition({ ...POSE, style: ref(mine.id) }, { identityId: "canary-zephyrine", identityRevision: 1 }), 0);
  const packet = await w.export("comp-test");
  w.workspace.updateSettings({ networkEnabled: true, agentIdentityAccess: true });
  const { zip, originalsToBackUp } = createBackup(w.workspace);
  assert.deepEqual(originalsToBackUp, [dir]);
  await restoreBackup(zip, target);
  const r = new Workbench({ workspace: target });
  assert.deepEqual(r.workspace.settings(), { networkEnabled: false, agentIdentityAccess: false });
  assert.deepEqual(r.project("comp-test").composition, w.project("comp-test").composition);
  assert.equal((await r.export("comp-test")).id, packet.id);
  assert.ok((await r.image(mine.id, "full")).bytes.length);
  await assert.rejects(restoreBackup(zip, target), code("RESTORE_NOT_EMPTY"));
  const damaged = zip.slice(); damaged[zip.length >> 1]! ^= 0xff;
  await assert.rejects(restoreBackup(damaged, path.join(dir, "x")));
  assert.equal(fs.existsSync(path.join(dir, "x")), false, "a bad backup leaves nothing behind");
});

/** Behaves like ComfyUI's HTTP API, with switches for the ways it can go wrong. */
async function mockComfy(t: import("node:test").TestContext, fault: "none" | "swap" | "ignore" | "error" = "none") {
  const files = new Map<string, Uint8Array>(), jobs = new Map<string, any>();
  const origin = await listen(t, async (request, response) => {
    const url = new URL(request.url!, "http://x"), chunks: Buffer[] = [];
    for await (const c of request) chunks.push(c as Buffer);
    const json = (v: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (url.pathname === "/upload/image") {
      const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": request.headers["content-type"]! } }).formData();
      const file = form.get("image") as File;
      files.set(file.name, fault === "swap" ? fixture("images/h01-stand-low.png") : new Uint8Array(await file.arrayBuffer()));
      json({ name: file.name, subfolder: "", type: "input" });
    } else if (url.pathname === "/view") response.writeHead(200).end(url.searchParams.get("type") === "output" ? fixture("images/style-flat.png") : files.get(url.searchParams.get("filename")!));
    else if (url.pathname === "/prompt") { jobs.set("job-1", JSON.parse(Buffer.concat(chunks).toString()).prompt); json({ prompt_id: "job-1", number: 1, node_errors: {} }); }
    else if (url.pathname === "/history/job-1") json({ "job-1": { prompt: [1, "job-1", fault === "ignore" ? {} : jobs.get("job-1"), {}, []], status: { status_str: fault === "error" ? "error" : "success", completed: fault !== "error" }, outputs: { 9: { images: [{ filename: "o.png", subfolder: "", type: "output" }] } } } });
    else response.writeHead(404).end();
  });
  return { origin, files, jobs };
}

const WORKFLOW = JSON.stringify({
  1: { class_type: "LoadImage", inputs: { image: "{{image:pose}}" } }, 2: { class_type: "LoadImage", inputs: { image: "{{image:depth}}" } },
  3: { class_type: "CLIPTextEncode", inputs: { text: "{{prompt}}", clip: ["4", 0] } }, 9: { class_type: "SaveImage", inputs: { images: ["1", 0], filename_prefix: "dexpose" } },
});

test("renderer: approval, verified inputs, and a draft that is never canonical", async (t) => {
  const w = workbench(t), comfy = await mockComfy(t);
  w.save(composition(POSE), 0);
  const { id } = await w.export("comp-test"), adapter = new ComfyUiAdapter(w, comfy.origin, { pollMs: 5 });
  const plan = await adapter.plan(id, WORKFLOW);
  assert.deepEqual(plan.inputs.map((i) => [i.slot, i.used]), [["pose", true], ["depth", true]]);
  assert.equal(comfy.files.size, 0, "planning sends nothing");
  await assert.rejects(adapter.submit(id, WORKFLOW, ""), code("APPROVAL_REQUIRED"));
  await assert.rejects(adapter.submit(id, WORKFLOW.replace('"dexpose"', '"other"'), plan.digest), code("APPROVAL_REQUIRED"));
  assert.equal(comfy.files.size, 0, "an unapproved render sends nothing");
  const record = await adapter.submit(id, WORKFLOW, plan.digest);
  assert.deepEqual(record.receipts.map((r) => [r.slot, r.sent === r.received, r.nodeIds]), [["pose", true, ["1"]], ["depth", true, ["2"]]]);
  assert.match(comfy.jobs.get("job-1")[3].inputs.text, /Compose one image/);
  assert.equal(record.canonical, false);
  assert.equal(record.continuityReview.status, "pending");
  const reviewed = reviewRender(w, record.id, "accepted", "Matches");
  assert.deepEqual([reviewed.canonical, reviewed.continuityReview.status], [false, "accepted"]);
});

test("renderer: swapped inputs, ignored inputs, failures and remote addresses are refused", async (t) => {
  const w = workbench(t);
  w.save(composition(POSE), 0);
  const { id } = await w.export("comp-test");
  for (const [fault, expected] of [["swap", "RENDERER_INPUT_MISMATCH"], ["ignore", "RENDERER_INPUT_UNUSED"], ["error", "RENDER_FAILED"]] as const) {
    const adapter = new ComfyUiAdapter(w, (await mockComfy(t, fault)).origin, { pollMs: 5 });
    await assert.rejects(adapter.submit(id, WORKFLOW, (await adapter.plan(id, WORKFLOW)).digest), code(expected));
  }
  for (const address of ["https://cloud.example/", "http://192.168.1.5:8188", "http://127.0.0.1.evil.example/", "http://a:b@127.0.0.1/", "nope"]) assert.throws(() => assertLoopback(address), /renderer/i, address);
  const adapter = new ComfyUiAdapter(w, "http://127.0.0.1:1");
  await assert.rejects(adapter.plan(id, "[]"), code("WORKFLOW_INVALID"));
  await assert.rejects(adapter.plan(id, WORKFLOW.replace("image:pose", "image:costume")), code("WORKFLOW_INPUT_MISSING"));
  await assert.rejects(adapter.submit(id, WORKFLOW, (await adapter.plan(id, WORKFLOW)).digest), code("RENDERER_UNREACHABLE"));
});

test("browser modules are plain JavaScript that never imports Node", async (t) => {
  for (const name of BROWSER_MODULES) {
    const source = browserModule(name)!;
    assert.ok(!/from\s+"(node:|@|zod)|\.ts"/.test(source), name);
  }
  assert.equal(browserModule("server/http"), null);
  const out = path.join(temp(t), "demo"), files = buildDemo(out);
  assert.ok(files.includes("index.html") && files.includes("lib/composition/rules.js") && files.includes("fixtures/catalog.json"));
  assert.ok(!files.some((f) => /server|vault|mcp|egress|workspace|\.ts$|package/.test(f)), "the public demo holds no service code");
  assert.ok((await import(path.join(out, "lib/export/packet.js"))).buildPacket);
});

test("command line reports problems plainly", async (t) => {
  const run = (...args: string[]) => new Promise<{ status: number | null; err: string; out: string }>((resolve) => {
    const child = spawn(process.execPath, [path.join(REPO_ROOT, "src/cli.ts"), ...args, "--workspace", path.join(temp(t), "ws")]);
    let err = "", out = "";
    child.stderr.on("data", (c) => { err += c; }); child.stdout.on("data", (c) => { out += c; });
    child.on("close", (status) => resolve({ status, err, out }));
  });
  for (const args of [["nope"], ["verify-packet", "/nowhere"], ["serve", "--port", "abc"], ["--bogus"], ["import-identity", "x.txt"], ["restore", "a"]]) {
    const { status, err } = await run(...args);
    assert.equal(status, 1, args.join(" "));
    assert.ok(err.trim() && !err.includes("    at "), `${args.join(" ")}: ${err}`);
  }
  assert.match((await run("--help")).out, /serve/);
});
