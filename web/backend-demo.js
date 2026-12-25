/** Runs entirely in the browser with synthetic fixtures. It has no network provider or private vault. */
import { buildNegativeConstraints, buildPrompt } from "../lib/composition/prompt.js";
import { evaluateComposition, REFERENCE_SLOTS } from "../lib/composition/rules.js";
import { sha256Hex } from "../lib/contracts/canonical.js";
import { AppError } from "../lib/contracts/errors.js";
import { parseComposition, parseIdentity } from "../lib/contracts/types.js";
import { buildPacket, verifyPacket } from "../lib/export/packet.js";
import { readZip, writeZip } from "../lib/export/zip.js";
import { CatalogProvider } from "../lib/providers/catalog.js";

const KEY = "dexpose-demo-projects";
const base = new URL("../fixtures/", import.meta.url);
const file = async (path) => {
  const response = await fetch(new URL(path, base)).catch(() => null);
  if (!response?.ok) throw new AppError("OFFLINE", "A demo file could not be loaded. Check your connection and reload.");
  return response;
};

const catalog = (await (await file("catalog.json")).json()).entries;
const references = new Map(catalog.map((entry) => [entry.reference.id, entry.reference]));
const files = new Map(catalog.map((entry) => [entry.reference.id, entry.file]));
const providers = Object.fromEntries(["synthetic", "quadruped"].map((id) => [id, new CatalogProvider(id, () => [...references.values()])]));
const packets = new Map();
let manifests;

async function vault() {
  manifests ??= Promise.all(["fixture-courier", "fixture-hound"].map(async (id) => {
    const m = await (await file(`identities/${id}/manifest.json`)).json();
    return { id, displayName: m.displayName, synthetic: m.synthetic, state: "verified", identity: parseIdentity(m.identity), approvedAt: m.approval.approvedAt, approvedBy: m.approval.approvedBy, images: m.references };
  }));
  return manifests;
}

const bytes = async (path) => new Uint8Array(await (await file(path)).arrayBuffer());

async function identityState(id) {
  if (id === null) return { state: "none" };
  const found = (await vault()).find((v) => v.id === id);
  if (!found) return { state: "none" };
  for (const image of found.images) {
    if (await sha256Hex(await bytes(`identities/${id}/${image.file}`)) !== image.sha256) return { state: "failed", code: "HASH_MISMATCH", message: "An approved image was changed after approval." };
  }
  return { state: "verified", identity: found.identity };
}

const used = (composition) => new Map(REFERENCE_SLOTS.map((slot) => composition.slots[slot]).filter((v) => v?.kind === "reference" && references.has(v.referenceId)).map((v) => [v.referenceId, references.get(v.referenceId)]));

async function assess(value) {
  const composition = parseComposition(value);
  const map = used(composition), state = await identityState(composition.identityId);
  const identity = state.state === "verified" && state.identity.approvedRevision === composition.identityRevision ? state.identity : null;
  return { ...evaluateComposition(composition, map, state), references: [...map.values()], prompt: buildPrompt(composition, map, identity), negativeConstraints: buildNegativeConstraints(composition, identity) };
}

function stored() {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; }
}

export const demo = {
  mode: "demo",
  state: async () => ({ settings: { networkEnabled: false, agentIdentityAccess: false }, providers: await Promise.all(Object.values(providers).map((p) => p.discover())) }),
  health: (id) => providers[id].health(),
  search: ({ provider, q, role, view, anatomy, cursor }) => providers[provider].search({ query: q ?? "", role, view: view || undefined, anatomy: anatomy || undefined, cursor: cursor || undefined }),
  resolve: (id) => (providers[id.split(":")[0]] ?? providers.synthetic).resolve(id),
  image: async (id) => new URL(files.get(id), base).href,
  identities: vault,
  importSynthetic: vault,
  identityImage: async (id, sha) => new URL(`identities/${id}/${(await vault()).find((v) => v.id === id).images.find((i) => i.sha256 === sha).file}`, base).href,
  assess,
  projects: async () => Object.values(stored()).map((p) => ({ id: p.composition.id, title: p.composition.title, updatedAt: p.updatedAt, revision: p.revision, identityId: p.composition.identityId })).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
  project: async (id) => {
    const project = stored()[id];
    if (!project) throw new AppError("PROJECT_NOT_FOUND", "That composition could not be found.");
    return { ...project, assessment: await assess(project.composition) };
  },
  save: async (value, expectedRevision) => {
    const composition = parseComposition(value), all = stored(), previous = all[composition.id];
    if ((previous?.revision ?? 0) !== expectedRevision) throw new AppError("SAVE_CONFLICT", "This composition was changed in another tab. Reopen it before saving, or save a copy.");
    if (previous?.composition.identityLocked && composition.identityLocked && previous.composition.identityId !== composition.identityId) throw new AppError("IDENTITY_LOCKED", "The identity is locked. Unlock it before choosing another.");
    const assessment = await assess(composition);
    const project = { schemaVersion: 1, revision: expectedRevision + 1, updatedAt: new Date().toISOString(), composition: { ...composition, conflicts: assessment.findings } };
    all[composition.id] = project;
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { throw new AppError("STORAGE", "This browser does not allow the demo to save. You can still export."); }
    return { ...project, assessment };
  },
  export: async (projectId, { includeIdentityImages }) => {
    const { composition } = await demo.project(projectId);
    const map = used(composition), identity = await identityState(composition.identityId), content = new Map();
    for (const id of map.keys()) content.set(id, await bytes(files.get(id)));
    const identityAssets = [];
    if (includeIdentityImages && identity.state === "verified") {
      for (const image of (await vault()).find((v) => v.id === identity.identity.id).images) identityAssets.push({ id: image.sha256, bytes: await bytes(`identities/${identity.identity.id}/${image.file}`) });
    }
    const built = await buildPacket({ composition, references: map, identity, bytes: content, identityAssets, exportedAt: new Date().toISOString() });
    const packet = await verifyPacket(built.files);
    const id = `${composition.id}-${packet.contentDigest.slice(0, 12)}`, reused = packets.has(id);
    if (!reused) packets.set(id, { packet, files: built.files });
    return { id, packet, reused };
  },
  packets: async () => [...packets].map(([id, { packet }]) => ({ id, title: packet.composition.title, canonical: packet.canonical, exportedAt: packet.exportedAt, status: "verified" })).reverse(),
  packetZip: async (id) => new Blob([writeZip(packets.get(id).files)], { type: "application/zip" }),
  openPacket: async (upload) => {
    const packet = await verifyPacket(await readZip(new Uint8Array(await upload.arrayBuffer())));
    if (packet.references.some((r) => !references.has(r.id))) throw new AppError("DEMO_ONLY", "This packet uses references that are not in the demo. Open it in the local app.");
    const id = stored()[packet.composition.id] ? `packet-${crypto.randomUUID().slice(0, 12)}` : packet.composition.id;
    const composition = { ...packet.composition, id, conflicts: [] };
    return { packet, composition, assessment: await assess(composition) };
  },
};
