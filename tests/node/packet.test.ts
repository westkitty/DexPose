import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { buildPacket, verifyPacket } from "../../src/export/packet.ts";
import { crc32, readZip, writeZip } from "../../src/export/zip.ts";
import { readFolder } from "../../src/server/workbench.ts";
import { code, composition, fixture, privateIdentity, ref, temp, workbench } from "./helpers.ts";

const FULL = { pose: ref("synthetic:h04-sit-side"), depth: ref("synthetic:h04-sit-side-depth"), style: ref("synthetic:style-hatch") };
const text = (s: string) => new TextEncoder().encode(s);

test("export embeds permitted bytes, verifies offline and repeats exactly", async (t) => {
  const w = workbench(t);
  w.save(composition(FULL), 0);
  const first = await w.export("comp-test");
  assert.equal(first.packet.canonical, false);
  assert.deepEqual(first.packet.assetManifest.map((a) => a.disposition), ["embedded", "embedded", "embedded"]);
  assert.equal((await w.export("comp-test")).reused, true);
  const zip = await w.packetZip(first.id);
  assert.deepEqual(zip, await w.packetZip(first.id));
  assert.equal((await verifyPacket(await readZip(zip))).contentDigest, first.packet.contentDigest);
  // A different clock changes only exportedAt and the checksum of packet.json.
  const input = { composition: composition(FULL), references: new Map(first.packet.references.map((r) => [r.id, r])), identity: { state: "none" } as const, bytes: new Map() };
  const a = await buildPacket({ ...input, exportedAt: "2026-01-01T00:00:00Z" }), b = await buildPacket({ ...input, exportedAt: "2027-01-01T00:00:00Z" });
  assert.equal(a.packet.contentDigest, b.packet.contentDigest);
  assert.deepEqual({ ...a.packet, exportedAt: "" }, { ...b.packet, exportedAt: "" });
  assert.deepEqual(a.files.get("packet.md"), b.files.get("packet.md"));
});

test("a private identity exports as hashes only, unless its images are chosen", async (t) => {
  const w = workbench(t), dir = temp(t);
  w.vault.import(privateIdentity(dir));
  w.save(composition(FULL, { identityId: "canary-zephyrine", identityRevision: 1 }), 0);
  const plain = await w.export("comp-test");
  assert.equal(plain.packet.canonical, true);
  const files = readFolder(w.workspace.path("exports", plain.id));
  assert.ok(![...files.keys()].some((name) => name.includes("identity")));
  for (const [name, bytes] of files) {
    if (!/\.(json|md|sha256)$/.test(name)) continue;
    const content = new TextDecoder().decode(bytes);
    assert.ok(!content.includes(dir) && !content.includes(w.workspace.root) && !content.includes("Ashgrove"), `${name} leaks a private path or name`);
  }
  const chosen = await w.export("comp-test", { includeIdentityImages: true });
  assert.notEqual(chosen.id, plain.id);
  assert.equal(chosen.packet.assetManifest.find((a) => a.slot === "identity")!.disposition, "embedded");
});

test("export is refused when blocked, and when the approved original changes afterwards", async (t) => {
  const w = workbench(t), dir = temp(t);
  w.save(composition({ depth: FULL.depth }), 0);
  await assert.rejects(w.export("comp-test"), code("EXPORT_BLOCKED"));
  w.vault.import(privateIdentity(dir));
  w.save(composition(FULL, { identityId: "canary-zephyrine", identityRevision: 1 }), 1);
  fs.appendFileSync(path.join(dir, "front.png"), "x");
  await assert.rejects(w.export("comp-test"), code("EXPORT_BLOCKED"));
  assert.match(w.project("comp-test").assessment.findings[0]!.message, /changed after approval/);
});

test("verification catches changed, missing, added and re-signed files", async (t) => {
  const w = workbench(t);
  w.save(composition(FULL), 0);
  const { id } = await w.export("comp-test");
  const fresh = () => readFolder(w.workspace.path("exports", id));
  const broken = async (change: (files: ReturnType<typeof fresh>) => void) => { const f = fresh(); change(f); await assert.rejects(verifyPacket(f), code("PACKET_INVALID")); };
  const image = [...fresh().keys()].find((n) => n.startsWith("assets/pose"))!;
  await broken((f) => f.set("packet.md", text("changed")));
  await broken((f) => f.delete(image));
  await broken((f) => f.set("extra.txt", text("hi")));
  await broken((f) => f.set(image, fixture("images/h01-stand-front.png")));
  await broken((f) => { // Edited JSON with a recalculated checksum still fails the content digest.
    const json = text(new TextDecoder().decode(f.get("packet.json")).replace("Test composition", "Fake composition"));
    f.set("packet.json", json);
    const { createHash } = process.getBuiltinModule("node:crypto");
    f.set("checksums.sha256", text([...f.keys()].filter((n) => n !== "checksums.sha256").sort().map((n) => `${createHash("sha256").update(f.get(n)!).digest("hex")}  ${n}\n`).join("")));
  });
  fs.appendFileSync(w.workspace.path("exports", id, "packet.md"), "x");
  assert.equal((await w.packets())[0]!.status, "damaged");
  await assert.rejects(w.export("comp-test"), code("PACKET_INVALID"));
});

test("an opened packet restores the composition but its rights claims are not trusted", async (t) => {
  const source = workbench(t), target = workbench(t);
  const added = source.importReference({ title: "Mine", role: "style", anatomy: "not-applicable", view: "unspecified", licenseStatus: "owned", attribution: "Me" }, fixture("images/style-soft.png"), "image/png");
  source.save(composition({ ...FULL, style: ref(added.id) }), 0);
  const zip = await source.packetZip((await source.export("comp-test")).id);
  const opened = await target.openPacket(zip);
  assert.deepEqual(opened.composition.slots.style, ref(added.id));
  assert.equal(target.lookup(added.id)!.licenseStatus, "unknown");
  assert.ok((await target.image(added.id, "full")).bytes.length > 0);
  target.save(opened.composition, 0);
  const again = await target.export("comp-test");
  assert.equal(again.packet.assetManifest.find((a) => a.slot === "style")!.disposition, "link-only");
});

test("zip reading refuses traversal, bombs, duplicates and damage", async () => {
  const good = writeZip(new Map([["a.txt", text("hello")]]));
  assert.equal(new TextDecoder().decode((await readZip(good)).get("a.txt")), "hello");
  const rename = (to: string) => { const z = good.slice(); const name = text(to); const s = Buffer.from(z); for (let i = s.indexOf("a.txt"); i >= 0; i = s.indexOf("a.txt", i + 1)) z.set(name, i); return z; };
  for (const name of ["../ab", "/a.tx", "a\\..b", "C:abc", "a//bc"]) await assert.rejects(readZip(rename(name)), code("ZIP_INVALID"), name);
  const flipped = good.slice(); flipped[36]! ^= 1;
  await assert.rejects(readZip(flipped), code("ZIP_INVALID"));
  await assert.rejects(readZip(good.slice(0, 40)), code("ZIP_INVALID"));
  await assert.rejects(readZip(text("not a zip at all, just words here")), code("ZIP_INVALID"));
  // A deflated entry, as other zip tools write, first honest and then lying about its size.
  const data = text("z".repeat(5000)), packed = deflateRawSync(data);
  const deflated = (claimed: number) => {
    const base = writeZip(new Map([["z.txt", new Uint8Array(packed)]])), v = new DataView(base.buffer), central = v.getUint32(base.length - 6, true);
    for (const [at, method, crc, size] of [[0, 8, 14, 22], [central, 10, 16, 24]] as const) { v.setUint16(at + method, 8, true); v.setUint32(at + crc, crc32(data), true); v.setUint32(at + size, claimed, true); }
    return base;
  };
  assert.equal((await readZip(deflated(5000))).get("z.txt")!.length, 5000);
  await assert.rejects(readZip(deflated(10)), code("ZIP_INVALID"));
  await assert.rejects(readZip(deflated(2 ** 31)), code("ZIP_INVALID"));
});
