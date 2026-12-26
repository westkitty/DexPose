/** Regenerates everything under fixtures/. Run with: npm run fixtures */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canonicalJson, sha256Hex } from "../contracts/canonical.ts";
import { parseReference } from "../contracts/types.ts";
import type { Reference } from "../contracts/types.ts";
import { CAMERAS, FIGURES } from "./figures.ts";
import { PLATES, paint } from "./plates.ts";
import { encodePng } from "./png.ts";
import { renderFigure } from "./render.ts";
import type { V3 } from "./render.ts";

export const FIXTURE_DATE = "2026-12-25T00:00:00Z";
const SOURCE = "https://github.com/westkitty/DexPose/blob/main/fixtures";
const LICENSE = "CC0 1.0 Universal. Original synthetic artwork made for DexPose.";
const VIEW_LABEL = { front: "front", "three-quarter": "three-quarter", side: "side", high: "high angle", low: "low angle" } as const;

export interface CatalogEntry { reference: Reference; file: string; width: number; height: number }

async function main(root: string): Promise<void> {
  for (const dir of ["images", "identities"]) rmSync(path.join(root, dir), { recursive: true, force: true });
  mkdirSync(path.join(root, "images"), { recursive: true });
  const entries: CatalogEntry[] = [];
  const save = async (name: string, png: Uint8Array, width: number, height: number, ref: Partial<Reference> & Pick<Reference, "provider" | "sourceId" | "title" | "role" | "anatomy" | "view" | "tags">) => {
    const file = `images/${name}.png`;
    writeFileSync(path.join(root, file), png);
    const sha256 = await sha256Hex(png);
    entries.push({ file, width, height, reference: parseReference({
      schemaVersion: 1, id: `${ref.provider}:${name}`, sourceUrl: `${SOURCE}/${file}`, licenseStatus: "public-domain", licenseText: LICENSE,
      attribution: "DexPose synthetic fixtures", retrievedAt: FIXTURE_DATE, sha256, localAssetId: `sha256:${sha256}`, ...ref,
    }) });
  };
  for (const figure of FIGURES) {
    const provider = figure.anatomy === "human" ? "synthetic" : "quadruped";
    const [w, h] = figure.anatomy === "human" ? [360, 480] : [480, 480];
    for (const camera of CAMERAS) {
      const { color, depth } = renderFigure(figure, camera, w, h);
      const sourceId = `${figure.id}-${camera.view}`;
      const shared = { provider, sourceId, anatomy: figure.anatomy, view: camera.view, pairId: `${provider}:${sourceId}`, poseGroupId: `${provider}:${figure.id}` } as const;
      await save(sourceId, encodePng(color, w, h), w, h, { ...shared, role: "pose", title: `${figure.title} (${VIEW_LABEL[camera.view]})`, tags: figure.tags });
      await save(`${sourceId}-depth`, encodePng(depth, w, h), w, h, { ...shared, role: "depth", title: `${figure.title}, depth (${VIEW_LABEL[camera.view]})`, tags: [...figure.tags, "depth"] });
    }
  }
  for (const plate of PLATES) {
    const { rgb, size } = paint(plate.layers);
    await save(plate.id, encodePng(rgb, size, size), size, size, {
      provider: plate.anatomy === "canine" ? "quadruped" : "synthetic", sourceId: plate.id, title: plate.title, role: plate.role, anatomy: plate.anatomy, view: "unspecified", tags: plate.tags });
  }
  writeFileSync(path.join(root, "catalog.json"), canonicalJson({ schemaVersion: 1, entries }));

  const identities: Array<{ id: string; displayName: string; figure: string; tints: V3[]; locks: string[]; forbiddenChanges: string[] }> = [
    { id: "fixture-courier", displayName: "Tamsin Quill", figure: "h01-stand", tints: [[78, 140, 138], [214, 170, 92], [214, 170, 92]],
      locks: ["Teal torso with ochre limbs", "Long neck and small head"], forbiddenChanges: ["add a beard", "change the limb color"] },
    { id: "fixture-hound", displayName: "Bramblewick", figure: "d01-stand", tints: [[196, 112, 72], [240, 232, 214], [240, 232, 214]],
      locks: ["Rust coat with cream legs and ears", "Upright pointed ears"], forbiddenChanges: ["floppy ears", "stand on two legs"] },
  ];
  for (const spec of identities) {
    const figure = FIGURES.find((f) => f.id === spec.figure)!;
    const dir = path.join(root, "identities", spec.id);
    mkdirSync(dir, { recursive: true });
    const references = [];
    for (const camera of CAMERAS.filter((c) => c.view === "front" || c.view === "side")) {
      const png = encodePng(renderFigure(figure, camera, 360, 480, 2, spec.tints).color, 360, 480);
      const file = `${camera.view}.png`;
      writeFileSync(path.join(dir, file), png);
      references.push({ file, sha256: await sha256Hex(png), anatomy: figure.anatomy, view: camera.view, licenseStatus: "public-domain", attribution: "DexPose synthetic fixtures" });
    }
    writeFileSync(path.join(dir, "manifest.json"), canonicalJson({
      schemaVersion: 1, kind: "dexpose.identity-manifest", synthetic: true, displayName: spec.displayName,
      identity: { id: spec.id, anatomy: figure.anatomy, approvalEventId: `synthetic-approval-${spec.id}-1`, approvedRevision: 1,
        referenceHashes: references.map((r) => r.sha256), locks: spec.locks, forbiddenChanges: spec.forbiddenChanges },
      approval: { status: "approved", eventId: `synthetic-approval-${spec.id}-1`, revision: 1, approvedAt: FIXTURE_DATE, approvedBy: "Synthetic fixture generator" },
      references,
    }));
  }
  writeFileSync(path.join(root, "LICENSE.md"), "# Fixture license\n\nEvery image in this folder is original synthetic artwork generated by `src/synth/`. It is dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). No outside image, pose data or character was used.\n");
  console.log(`${entries.length} references and ${identities.length} identities written to ${root}`);
}

if (import.meta.main) await main(path.resolve(import.meta.dirname, "../../fixtures"));
