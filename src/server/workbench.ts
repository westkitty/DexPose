/** Application service behind both the HTTP API and the agent tools. */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { evaluateComposition, REFERENCE_SLOTS } from "../composition/rules.ts";
import type { Evaluation } from "../composition/rules.ts";
import { buildNegativeConstraints, buildPrompt } from "../composition/prompt.ts";
import { AppError } from "../contracts/errors.ts";
import { classifyLicense, LICENSE_LABELS } from "../contracts/license.ts";
import { ANATOMIES, LICENSE_STATUSES, PROVIDER_IDS, ROLES, VIEWS, asEnum, asHttpsUrl, asObject, asReferenceId, asRevision, asString, asStrings, asTimestamp, onlyKeys, parseComposition, parsePacket, parseReference } from "../contracts/types.ts";
import type { Composition, Packet, ProviderId, Reference } from "../contracts/types.ts";
import { buildPacket, verifyPacket } from "../export/packet.ts";
import { readZip, writeZip } from "../export/zip.ts";
import type { FileMap } from "../export/zip.ts";
import { MAX_IMAGE_BYTES, inspectImage } from "../media/image.ts";
import type { ImageInfo } from "../media/image.ts";
import { Egress } from "../net/egress.ts";
import type { EgressOptions } from "../net/egress.ts";
import { CatalogProvider } from "../providers/catalog.ts";
import { GALLERY_HOSTS, GalleryProvider } from "../providers/gallery.ts";
import type { Provider, Resolved, SearchPage, SearchQuery } from "../providers/provider.ts";
import { Vault } from "../vault/vault.ts";
import { AssetStore, hash } from "./assets.ts";
import { Workspace } from "./workspace.ts";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
export const FIXTURES = path.join(REPO_ROOT, "fixtures");

export interface CatalogFile { schemaVersion: 1; entries: Array<{ file: string; width: number; height: number; reference: Reference }> }
export interface Project { schemaVersion: 1; revision: number; updatedAt: string; composition: Composition }
export interface ProjectSummary { id: string; title: string; updatedAt: string; revision: number; identityId: string | null; damaged?: true }
export interface PacketSummary { id: string; title: string; canonical: boolean; exportedAt: string; contentDigest: string; identityId: string | null; status: "verified" | "damaged" }
export type Assessment = Evaluation & { prompt: string; negativeConstraints: string[]; references: Reference[] };

export interface WorkbenchOptions {
  workspace: string;
  readOnly?: boolean;
  /** Test seams. Production code leaves these unset. */
  egress?: Partial<Pick<EgressOptions, "resolve" | "testOrigins" | "testRoutes" | "allowedHosts">>;
  galleryEndpoint?: string;
  galleryTimeoutMs?: number;
  cacheLimit?: number;
}

const PACKET_ID = /^[a-z0-9][a-z0-9-]{2,63}-[0-9a-f]{12}$/;

export class Workbench {
  readonly workspace: Workspace;
  readonly vault: Vault;
  readonly assets: AssetStore;
  readonly egress: Egress;
  readonly gallery: GalleryProvider;
  readonly providers: Record<ProviderId, Provider>;
  readonly #bundled = new Map<string, { reference: Reference; file: string }>();
  readonly #seen = new Map<string, Reference>();

  constructor(options: WorkbenchOptions) {
    this.workspace = new Workspace(options.workspace, { readOnly: options.readOnly ?? false });
    this.vault = new Vault(this.workspace);
    this.assets = new AssetStore(this.workspace, options.cacheLimit);
    const isEnabled = () => this.workspace.settings().networkEnabled;
    this.egress = new Egress({ allowedHosts: GALLERY_HOSTS, isEnabled, ...options.egress });
    const catalog = JSON.parse(fs.readFileSync(path.join(FIXTURES, "catalog.json"), "utf8")) as CatalogFile;
    for (const entry of catalog.entries) this.#bundled.set(entry.reference.id, { reference: parseReference(entry.reference), file: entry.file });
    const bundled = [...this.#bundled.values()].map((entry) => entry.reference);
    this.gallery = new GalleryProvider({
      egress: this.egress, isEnabled, privateTerms: () => this.privateTerms(),
      ...(options.galleryEndpoint ? { endpoint: options.galleryEndpoint } : {}),
      ...(options.galleryTimeoutMs ? { timeoutMs: options.galleryTimeoutMs } : {}),
    });
    this.providers = {
      synthetic: new CatalogProvider("synthetic", () => bundled),
      quadruped: new CatalogProvider("quadruped", () => bundled),
      library: new CatalogProvider("library", () => Object.values(this.#stored())),
      gallery: this.gallery,
    };
  }

  privateTerms(): { names: string[]; phrases: string[] } {
    const terms = this.vault.privateTerms();
    return { names: terms.names, phrases: [...terms.phrases, ...this.projects().map((p) => p.title)] };
  }

  // ------------------------------------------------------------ references

  #stored(): Record<string, Reference> {
    const raw = asObject(this.workspace.readJson("references.json") ?? {}, "references");
    return Object.fromEntries(Object.entries(raw).map(([id, value]) => [id, parseReference(value, `references.${id}`)]));
  }

  #remember(reference: Reference): Reference {
    const known = this.lookup(reference.id);
    // A checksum we recorded ourselves survives a fresh search result for the same item.
    const merged = known?.sha256 && !reference.sha256 && known.imageUrl === reference.imageUrl
      ? { ...reference, retrievedAt: known.retrievedAt, sha256: known.sha256, localAssetId: known.localAssetId! } : reference;
    this.#seen.set(reference.id, merged);
    if (this.#seen.size > 5000) this.#seen.delete(this.#seen.keys().next().value!);
    return merged;
  }

  #persist(references: Iterable<Reference>): void {
    const stored = this.#stored();
    let changed = false;
    for (const reference of references) {
      if (this.#bundled.has(reference.id)) continue;
      if (JSON.stringify(stored[reference.id]) === JSON.stringify(reference)) continue;
      stored[reference.id] = reference;
      changed = true;
    }
    if (changed) this.workspace.writeJson("references.json", stored);
  }

  lookup(id: string): Reference | undefined {
    return this.#bundled.get(id)?.reference ?? this.#seen.get(id) ?? this.#stored()[id];
  }

  async search(provider: ProviderId, query: SearchQuery): Promise<SearchPage> {
    const page = await this.providers[asEnum(provider, PROVIDER_IDS, "provider")].search(query);
    return { ...page, references: page.references.map((r) => (r.provider === "gallery" ? this.#remember(r) : r)) };
  }

  async resolve(id: string): Promise<Resolved> {
    asReferenceId(id);
    const provider = asEnum(id.split(":")[0], PROVIDER_IDS, "provider");
    try {
      const resolved = await this.providers[provider].resolve(id);
      if (provider !== "gallery") return resolved;
      return { reference: this.#remember(resolved.reference), views: resolved.views.map((r) => this.#remember(r)), pair: resolved.pair && this.#remember(resolved.pair) };
    } catch (error) {
      // Saved gallery references stay usable offline.
      const known = this.lookup(id);
      if (provider === "gallery" && known && error instanceof AppError && error.code !== "REFERENCE_HIDDEN") {
        const all = [...this.#seen.values(), ...Object.values(this.#stored())];
        const views = [...new Map(all.filter((r) => known.poseGroupId && r.poseGroupId === known.poseGroupId && r.role === known.role).map((r) => [r.id, r])).values()];
        return { reference: known, views: views.length ? views : [known], pair: all.find((r) => known.pairId && r.pairId === known.pairId && r.role !== known.role) ?? null };
      }
      throw error;
    }
  }

  async image(id: string, size: "thumb" | "full"): Promise<{ bytes: Uint8Array; info: ImageInfo }> {
    asReferenceId(id);
    const bundled = this.#bundled.get(id);
    if (bundled) {
      const bytes = new Uint8Array(fs.readFileSync(path.join(FIXTURES, bundled.file)));
      if (hash(bytes) !== bundled.reference.sha256) throw new AppError("ASSET_TAMPERED", "A built-in image was changed on disk.", 409);
      return { bytes, info: inspectImage(bytes) };
    }
    const reference = this.lookup(id);
    if (!reference) throw new AppError("REFERENCE_NOT_FOUND", "That reference could not be found.", 404);
    if (reference.sha256) {
      const asset = this.assets.get(reference.sha256);
      if (asset) return { bytes: asset.bytes, info: asset };
    }
    const url = size === "thumb" ? reference.thumbnailUrl ?? reference.imageUrl : reference.imageUrl;
    if (!url) throw new AppError("IMAGE_UNAVAILABLE", "The image for this reference is not on this computer.", 404);
    if (size === "thumb") {
      const cached = this.assets.findByUrl(url);
      const asset = cached ? this.assets.get(cached) : null;
      if (asset) return { bytes: asset.bytes, info: asset };
    }
    const response = await this.egress.request(url, { headers: { accept: "image/png,image/jpeg,image/webp" }, maxBytes: MAX_IMAGE_BYTES, timeoutMs: 20_000 });
    if (response.status !== 200) throw new AppError("UPSTREAM_ERROR", `The image could not be downloaded (HTTP ${response.status}).`, 502);
    const declaredType = response.headers["content-type"] || "missing";
    const info = inspectImage(response.body, declaredType);
    if (this.workspace.readOnly) return { bytes: response.body, info };
    const asset = this.assets.put(response.body, { declaredType, url, inUse: this.#hashesInUse() });
    if (url === reference.imageUrl) {
      if (reference.sha256 && reference.sha256 !== asset.sha256) {
        throw new AppError("SOURCE_CHANGED", "The provider now serves a different image than the one you saved. Review it as a new reference.", 409);
      }
      const updated: Reference = { ...reference, sha256: asset.sha256, localAssetId: `sha256:${asset.sha256}`, retrievedAt: new Date().toISOString() };
      this.#seen.set(id, updated);
      if (this.#stored()[id]) this.#persist([updated]);
    }
    return { bytes: asset.bytes, info: asset };
  }

  #hashesInUse(): Set<string> { return new Set(Object.values(this.#stored()).flatMap((r) => (r.sha256 ? [r.sha256] : []))); }

  importReference(metadata: unknown, bytes: Uint8Array, declaredType: string | null): Reference {
    const o = asObject(metadata, "reference");
    onlyKeys(o, ["title", "role", "anatomy", "view", "tags", "licenseStatus", "licenseText", "attribution", "sourceUrl", "pairedWith"], "reference");
    const role = asEnum(o.role, ROLES, "reference.role");
    if (role === "identity") throw new AppError("ROLE_UNSUPPORTED", "Identity images can only come from an approved manifest.", 422);
    let anatomy = asEnum(o.anatomy, ANATOMIES, "reference.anatomy");
    let view = asEnum(o.view, VIEWS, "reference.view");
    const sha256 = hash(bytes);
    const sourceId = `${role}-${sha256.slice(0, 16)}`;
    const id = `library:${sourceId}`;
    if (this.lookup(id)) throw new AppError("REFERENCE_EXISTS", `This image is already in your library as a ${role} reference.`, 409);
    let pairing: Pick<Reference, "pairId" | "poseGroupId"> = role === "pose" ? { pairId: id, poseGroupId: id } : {};
    if (o.pairedWith !== undefined && o.pairedWith !== null) {
      if (role !== "depth") throw new AppError("PAIR_INVALID", "Only a depth map can be paired with a pose.", 422);
      const pose = this.lookup(asReferenceId(o.pairedWith, "reference.pairedWith"));
      if (!pose || pose.role !== "pose" || !pose.pairId) throw new AppError("PAIR_INVALID", "Choose the pose this depth map was made from.", 422);
      pairing = { pairId: pose.pairId, ...(pose.poseGroupId ? { poseGroupId: pose.poseGroupId } : {}) };
      anatomy = pose.anatomy;
      view = pose.view;
    }
    const licenseStatus = asEnum(o.licenseStatus, LICENSE_STATUSES, "reference.licenseStatus");
    const licenseText = o.licenseText ? asString(o.licenseText, "reference.licenseText", 500) : LICENSE_LABELS[licenseStatus];
    if (licenseStatus !== "owned" && o.licenseText && classifyLicense(licenseText) === "reference-only" && licenseStatus !== "reference-only") {
      throw new AppError("LICENSE_CONFLICT", "The license wording restricts redistribution. Choose “Reference only”.", 422);
    }
    const reference = parseReference({
      schemaVersion: 1, id, provider: "library", sourceId, sourceUrl: o.sourceUrl ? asHttpsUrl(o.sourceUrl, "reference.sourceUrl") : null,
      title: asString(o.title, "reference.title", 200), role, anatomy, view, tags: asStrings(o.tags ?? [], "reference.tags", 40, 80),
      licenseStatus, licenseText, attribution: asString(o.attribution, "reference.attribution", 300), retrievedAt: new Date().toISOString(),
      ...pairing, sha256, localAssetId: `sha256:${sha256}`,
    });
    this.assets.put(bytes, { declaredType, kept: true });
    this.#persist([reference]);
    return reference;
  }

  // ------------------------------------------------------------ compositions

  #referencesFor(composition: Composition): Map<string, Reference> {
    const map = new Map<string, Reference>();
    for (const slot of REFERENCE_SLOTS) {
      const value = composition.slots[slot];
      if (value?.kind !== "reference") continue;
      const reference = this.lookup(value.referenceId);
      if (reference) map.set(reference.id, reference);
    }
    return map;
  }

  assess(value: unknown): Assessment {
    const composition = parseComposition(value);
    const references = this.#referencesFor(composition);
    const state = this.vault.state(composition.identityId);
    const identity = state.state === "verified" && state.identity.approvedRevision === composition.identityRevision ? state.identity : null;
    return { ...evaluateComposition(composition, references, state), references: [...references.values()],
      prompt: buildPrompt(composition, references, identity), negativeConstraints: buildNegativeConstraints(composition, identity) };
  }

  #project(id: string): Project | null {
    const raw = this.workspace.readJson(`projects/${id}.json`);
    if (raw === undefined) return null;
    const o = asObject(raw, "project");
    onlyKeys(o, ["schemaVersion", "revision", "updatedAt", "composition"], "project");
    return { schemaVersion: 1, revision: asRevision(o.revision, "project.revision"), updatedAt: asTimestamp(o.updatedAt, "project.updatedAt"), composition: parseComposition(o.composition, "project.composition") };
  }

  projects(): ProjectSummary[] {
    const ids = fs.readdirSync(this.workspace.path("projects")).filter((f) => /^[a-z0-9][a-z0-9-]{2,63}\.json$/.test(f)).map((f) => f.slice(0, -5));
    return ids.map((id): ProjectSummary => {
      try {
        const p = this.#project(id)!;
        return { id, title: p.composition.title, updatedAt: p.updatedAt, revision: p.revision, identityId: p.composition.identityId };
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        return { id, title: id, updatedAt: "", revision: 0, identityId: null, damaged: true };
      }
    }).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }

  project(id: string): Project & { assessment: Assessment } {
    if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)) throw new AppError("PROJECT_NOT_FOUND", "That project could not be found.", 404);
    const project = this.#project(id);
    if (!project) throw new AppError("PROJECT_NOT_FOUND", "That project could not be found.", 404);
    return { ...project, assessment: this.assess(project.composition) };
  }

  /** `expectedRevision` is 0 for a new project. A stale value is refused, never merged. */
  save(value: unknown, expectedRevision: number): Project & { assessment: Assessment } {
    const composition = parseComposition(value);
    const previous = this.#project(composition.id);
    if ((previous?.revision ?? 0) !== expectedRevision) {
      throw new AppError("SAVE_CONFLICT", "This project was changed somewhere else. Reopen it before saving, or save a copy.", 409);
    }
    if (previous?.composition.identityLocked && composition.identityLocked
      && (previous.composition.identityId !== composition.identityId || previous.composition.identityRevision !== composition.identityRevision)) {
      throw new AppError("IDENTITY_LOCKED", "The identity is locked in this project. Unlock it before choosing another.", 409);
    }
    const assessment = this.assess(composition);
    this.#persist(assessment.references);
    const project: Project = { schemaVersion: 1, revision: expectedRevision + 1, updatedAt: new Date().toISOString(), composition: { ...composition, conflicts: assessment.findings } };
    this.workspace.writeJson(`projects/${composition.id}.json`, project);
    return { ...project, assessment };
  }

  // ------------------------------------------------------------ packets

  async export(projectId: string, options: { includeIdentityImages?: boolean } = {}): Promise<{ id: string; packet: Packet; reused: boolean }> {
    this.workspace.assertWritable();
    const { composition } = this.project(projectId);
    const references = this.#referencesFor(composition);
    const bytes = new Map<string, Uint8Array>();
    for (const reference of references.values()) {
      if (!reference.sha256) continue;
      const bundled = this.#bundled.has(reference.id);
      const asset = bundled ? (await this.image(reference.id, "full")).bytes : this.assets.get(reference.sha256)?.bytes;
      if (asset) bytes.set(reference.id, asset);
    }
    const identity = this.vault.state(composition.identityId);
    const identityAssets = options.includeIdentityImages && identity.state === "verified"
      ? identity.identity.referenceHashes.map((h) => ({ id: h, bytes: this.vault.image(identity.identity.id, h).bytes })) : [];
    const { packet, files } = await buildPacket({ composition, references, identity, bytes, identityAssets, exportedAt: new Date().toISOString() });
    const id = `${composition.id}-${packet.contentDigest.slice(0, 12)}`;
    const target = this.workspace.path("exports", id);
    if (fs.existsSync(target)) {
      // Same content, same folder: hand back the existing export once it still verifies.
      return { id, packet: await verifyPacket(this.#packetFiles(id)), reused: true };
    }
    const temporary = this.workspace.path("exports", `.tmp-${randomBytes(6).toString("hex")}`);
    try {
      for (const [name, data] of files) {
        const file = path.join(temporary, name);
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        fs.writeFileSync(file, data, { mode: 0o600 });
      }
      fs.renameSync(temporary, target);
    } catch (error) { fs.rmSync(temporary, { recursive: true, force: true }); throw error; }
    return { id, packet: await verifyPacket(this.#packetFiles(id)), reused: false };
  }

  #packetFiles(id: string): FileMap {
    if (!PACKET_ID.test(id)) throw new AppError("PACKET_NOT_FOUND", "That packet could not be found.", 404);
    const root = this.workspace.path("exports", id);
    if (!fs.existsSync(root)) throw new AppError("PACKET_NOT_FOUND", "That packet could not be found.", 404);
    return readFolder(root);
  }

  async packet(id: string): Promise<{ packet: Packet; markdown: string }> {
    const files = this.#packetFiles(id);
    return { packet: await verifyPacket(files), markdown: new TextDecoder().decode(files.get("packet.md")) };
  }

  async packetZip(id: string): Promise<Uint8Array> {
    const files = this.#packetFiles(id);
    await verifyPacket(files);
    return writeZip(files);
  }

  async packets(): Promise<PacketSummary[]> {
    const ids = fs.readdirSync(this.workspace.path("exports")).filter((name) => PACKET_ID.test(name));
    const list = await Promise.all(ids.map(async (id): Promise<PacketSummary> => {
      try {
        const packet = await verifyPacket(this.#packetFiles(id));
        return { id, title: packet.composition.title, canonical: packet.canonical, exportedAt: packet.exportedAt, contentDigest: packet.contentDigest, identityId: packet.composition.identityId, status: "verified" };
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        let identityId: string | null = "unknown";
        try { identityId = parsePacket(this.workspace.readJson(`exports/${id}/packet.json`)).composition.identityId; } catch { /* Stays unknown, which agents treat as private. */ }
        return { id, title: id, canonical: false, exportedAt: "", contentDigest: "", identityId, status: "damaged" };
      }
    }));
    return list.sort((a, b) => (a.exportedAt < b.exportedAt ? 1 : -1));
  }

  /**
   * Opens a packet made elsewhere as an unsaved composition. Its claims about rights are
   * not trusted: unknown references come in as "rights unknown".
   */
  async openPacket(zip: Uint8Array): Promise<{ packet: Packet; composition: Composition; assessment: Assessment }> {
    const files = await readZip(zip);
    const packet = await verifyPacket(files);
    for (const incoming of packet.references) {
      if (this.lookup(incoming.id)) continue;
      if (incoming.provider === "synthetic" || incoming.provider === "quadruped") continue;
      if (incoming.provider === "gallery") for (const url of [incoming.imageUrl, incoming.thumbnailUrl]) if (url) this.egress.check(url);
      const asset = packet.assetManifest.find((a) => a.referenceId === incoming.id && a.assetId !== null);
      if (asset) this.assets.put(files.get(asset.assetId!)!, { kept: true });
      this.#persist([{ ...incoming, licenseStatus: "unknown", licenseText: `Claimed by an opened packet, not checked: ${incoming.licenseText}`.slice(0, 500) }]);
    }
    const exists = this.workspace.readJson(`projects/${packet.composition.id}.json`) !== undefined;
    const composition: Composition = { ...packet.composition, conflicts: [], ...(exists ? { id: `packet-${randomBytes(6).toString("hex")}` } : {}) };
    return { packet, composition, assessment: this.assess(composition) };
  }
}

export function readFolder(root: string): FileMap {
  const files: FileMap = new Map();
  const walk = (dir: string, prefix: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".DS_Store") continue;
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), `${name}/`);
      else if (entry.isFile()) files.set(name, new Uint8Array(fs.readFileSync(path.join(dir, entry.name))));
      else throw new AppError("PACKET_INVALID", "The packet folder contains a link or special file.", 422);
      if (files.size > 2000) throw new AppError("PACKET_INVALID", "The folder contains too many files.", 422);
    }
  };
  walk(root, "");
  return files;
}
