import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { canonicalJson } from "../../src/contracts/canonical.ts";
import { classifyLicense } from "../../src/contracts/license.ts";
import { parseComposition, parseReference } from "../../src/contracts/types.ts";
import { inspectImage } from "../../src/media/image.ts";
import { FIXTURES } from "../../src/server/workbench.ts";
import type { CatalogFile } from "../../src/server/workbench.ts";
import { hash } from "../../src/server/assets.ts";
import { FIGURES } from "../../src/synth/figures.ts";
import { renderFigure } from "../../src/synth/render.ts";
import { code, composition, fixture, ref } from "./helpers.ts";

const catalog = JSON.parse(fs.readFileSync(path.join(FIXTURES, "catalog.json"), "utf8")) as CatalogFile;

test("license wording: any restriction beats a permissive keyword", () => {
  const cases: Array<[string, string]> = [
    ["Metadata CC0; images loaded from original site for personal AI reference only (no real-person, minor, or redistribution use)", "reference-only"],
    ["Original creator ギア (@giaaibusi); free for personal learning & AI reference, no resale/redistribution", "reference-only"],
    ["Original AI Pose Gallery character sheet (free for AI learning & creative reference)", "reference-only"],
    ["CC0 1.0 Public Domain (commercial use allowed)", "public-domain"],
    ["CC0 1.0 (AI-generated Chinese historical costume reference; attribution appreciated)", "public-domain"],
    ["CC BY 4.0", "redistributable"], ["CC BY-NC 4.0", "unknown"], ["CC BY-ND 4.0", "unknown"], ["not CC0", "unknown"], ["MIT", "unknown"], ["", "unknown"],
  ];
  for (const [text, expected] of cases) assert.equal(classifyLicense(text), expected, text);
});

test("references: every catalog entry parses, exists and matches its checksum", () => {
  assert.equal(catalog.entries.length, 153);
  for (const { reference, file } of catalog.entries) {
    parseReference(reference);
    const bytes = fixture(file);
    assert.equal(hash(bytes), reference.sha256, file);
    inspectImage(bytes, "image/png");
  }
});

test("references: bad shapes are refused", () => {
  const good = catalog.entries[0]!.reference;
  const bad: Array<Record<string, unknown>> = [
    { role: "skeleton" }, { anatomy: "elf" }, { licenseStatus: "free" }, { schemaVersion: 2 }, { sha256: "abc" }, { localAssetId: "/Users/me/x.png" }, { surprise: 1 },
    { sourceUrl: "http://example.com" }, { sourceUrl: "file:///etc/passwd" }, { sourceUrl: "https://user:pw@example.com" }, { id: "synthetic:../../x" }, { id: "gallery:x" }, { title: "" }, { title: "x".repeat(201) }, { retrievedAt: "yesterday" },
  ];
  for (const change of bad) assert.throws(() => parseReference({ ...good, ...change }), code("CONTRACT_INVALID"), JSON.stringify(change));
  for (const value of [null, [], "x", 1]) assert.throws(() => parseReference(value), code("CONTRACT_INVALID"));
});

test("compositions: malformed slots, half-set identities and extra fields are refused", () => {
  const good = composition({ pose: ref("synthetic:h01-stand-front") });
  assert.deepEqual(parseComposition(good), good);
  const bad = [
    { ...good, extra: 1 }, { ...good, id: "../x" }, { ...good, identityId: "x-1" }, { ...good, identityRevision: 1 }, { ...good, identityLocked: true },
    { ...good, slots: { ...good.slots, wings: null } }, { ...good, slots: { pose: null } }, { ...good, slots: { ...good.slots, camera: { kind: "view", view: "underwater" } } },
    { ...good, slots: { ...good.slots, pose: { kind: "url", url: "x" } } }, { ...good, constraints: Array(41).fill("x") }, { ...good, title: "" },
  ];
  for (const value of bad) assert.throws(() => parseComposition(value), code("CONTRACT_INVALID"));
});

test("canonical JSON does not depend on key order", () => {
  assert.equal(canonicalJson({ b: [{ d: 1, c: 2 }], a: undefined }), canonicalJson({ b: [{ c: 2, d: 1 }] }));
});

test("images: type comes from the bytes, and oversized or disguised files are refused", () => {
  const png = fixture("images/h01-stand-front.png");
  assert.deepEqual(inspectImage(png, "image/png"), { mediaType: "image/png", extension: "png", width: 360, height: 480 });
  assert.throws(() => inspectImage(png, "image/jpeg"), code("IMAGE_TYPE_MISMATCH"));
  assert.throws(() => inspectImage(png, "text/html"), code("IMAGE_TYPE_MISMATCH"));
  const text = (s: string) => new TextEncoder().encode(s);
  assert.throws(() => inspectImage(text("<svg onload=alert(1)>")), code("IMAGE_UNSUPPORTED"));
  assert.throws(() => inspectImage(text("GIF89a" + "x".repeat(50))), code("IMAGE_UNSUPPORTED"));
  assert.throws(() => inspectImage(new Uint8Array()), code("IMAGE_EMPTY"));
  assert.throws(() => inspectImage(png.slice(0, 20)), code("IMAGE_UNSUPPORTED"));
  assert.throws(() => inspectImage(new Uint8Array(15 * 1024 * 1024 + 1)), code("IMAGE_TOO_LARGE"));
  const bomb = png.slice();
  new DataView(bomb.buffer).setUint32(16, 60000);
  assert.throws(() => inspectImage(bomb), code("IMAGE_DIMENSIONS"));
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 30, 0, 20, 1, 1, 0x11, 0, 0xff, 0xd9]);
  assert.deepEqual(inspectImage(jpeg), { mediaType: "image/jpeg", extension: "jpg", width: 20, height: 30 });
});

test("synthetic pose and depth cover the same pixels and rendering is repeatable", () => {
  for (const figure of [FIGURES[1]!, FIGURES[8]!]) {
    const a = renderFigure(figure, { yaw: -40, pitch: 6 }, 60, 80), b = renderFigure(figure, { yaw: -40, pitch: 6 }, 60, 80);
    assert.equal(hash(a.color), hash(b.color));
    assert.equal(hash(a.depth), hash(b.depth));
    let covered = 0;
    for (let i = 0; i < a.depth.length; i += 3) {
      if (a.depth[i]! === 0) continue;
      covered++;
      assert.notDeepEqual([...a.color.slice(i, i + 3)], [236, 236, 232], "depth without figure");
    }
    assert.ok(covered > 300);
  }
});
