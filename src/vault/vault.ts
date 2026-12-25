/**
 * Identity vault. Originals stay where the person keeps them and are only ever opened for
 * reading. Nothing here can approve an identity, only check an approval that exists.
 */
import fs from "node:fs";
import path from "node:path";
import { AppError } from "../contracts/errors.ts";
import { ANATOMIES, LICENSE_STATUSES, VIEWS, asBoolean, asEnum, asIdentityId, asObject, asRevision, asSha256, asString, asTimestamp, onlyKeys, parseIdentity } from "../contracts/types.ts";
import type { Identity, LicenseStatus, View } from "../contracts/types.ts";
import type { IdentityState } from "../composition/rules.ts";
import { MAX_IMAGE_BYTES, inspectImage } from "../media/image.ts";
import type { ImageInfo } from "../media/image.ts";
import { isSafePath } from "../export/zip.ts";
import { hash } from "../server/assets.ts";
import type { Workspace } from "../server/workspace.ts";

interface ManifestReference { file: string; sha256: string; view: View; licenseStatus: LicenseStatus; attribution: string }
interface Manifest { synthetic: boolean; displayName: string; identity: Identity; approvedAt: string; approvedBy: string; references: ManifestReference[] }
interface IndexEntry {
  manifestPath: string; manifestSha256: string; revision: number; importedAt: string;
  /** Kept here so searches stay protected even when the manifest is offline or damaged. */
  terms: { names: string[]; phrases: string[] };
}

export interface IdentitySummary {
  id: string;
  displayName: string;
  synthetic: boolean;
  state: "verified" | "failed";
  problem?: { code: string; message: string };
  identity?: Identity;
  approvedAt?: string;
  approvedBy?: string;
  images: Array<{ sha256: string; view: View; attribution: string; licenseStatus: LicenseStatus }>;
}

const reject = (code: string, message: string) => new AppError(code, message, 422);

function readRegular(file: string, max: number, what: string): Uint8Array {
  let fd: number;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP") throw reject("VAULT_SYMLINK", `The ${what} is a symbolic link. Use the real file.`);
    throw reject("VAULT_FILE_MISSING", `The ${what} could not be opened.`);
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw reject("VAULT_FILE_MISSING", `The ${what} is not a regular file.`);
    if (stat.size > max) throw reject("VAULT_FILE_TOO_LARGE", `The ${what} is too large.`);
    return new Uint8Array(fs.readFileSync(fd));
  } finally { fs.closeSync(fd); }
}

export function parseManifest(value: unknown): Manifest {
  const o = asObject(value, "manifest");
  onlyKeys(o, ["schemaVersion", "kind", "synthetic", "displayName", "identity", "approval", "references"], "manifest");
  if (o.schemaVersion !== 1 || o.kind !== "dexpose.identity-manifest") throw reject("MANIFEST_UNKNOWN", "This file is not a DexPose identity manifest.");
  if (o.approval === undefined || o.approval === null) throw reject("APPROVAL_MISSING", "This manifest has no approval record. Only approved identities can be imported.");
  const a = asObject(o.approval, "manifest.approval");
  onlyKeys(a, ["status", "eventId", "revision", "approvedAt", "approvedBy"], "manifest.approval");
  if (a.status !== "approved") throw reject("APPROVAL_NOT_GRANTED", "This identity is not marked as approved.");
  const identity = parseIdentity(o.identity, "manifest.identity");
  if (asString(a.eventId, "manifest.approval.eventId", 120) !== identity.approvalEventId) throw reject("APPROVAL_MISMATCH", "The approval event does not match the identity.");
  if (asRevision(a.revision, "manifest.approval.revision") !== identity.approvedRevision) throw reject("APPROVAL_MISMATCH", "The approved revision does not match the identity.");
  if (["unspecified", "not-applicable"].includes(identity.anatomy)) throw reject("ANATOMY_MISSING", "The identity has to state its anatomy.");
  if (!Array.isArray(o.references) || o.references.length === 0 || o.references.length > 100) throw reject("CONTRACT_INVALID", "manifest.references: expected 1 to 100 images");
  const references = o.references.map((item, i): ManifestReference => {
    const at = `manifest.references[${i}]`;
    const r = asObject(item, at);
    onlyKeys(r, ["file", "sha256", "anatomy", "view", "licenseStatus", "attribution"], at);
    const file = asString(r.file, `${at}.file`, 200);
    if (!isSafePath(file)) throw reject("VAULT_PATH_TRAVERSAL", "A manifest image path leaves the manifest folder.");
    if (asEnum(r.anatomy, ANATOMIES, `${at}.anatomy`) !== identity.anatomy) throw reject("ANATOMY_MISMATCH", `Image ${i + 1} is not a ${identity.anatomy} reference.`);
    return { file, sha256: asSha256(r.sha256, `${at}.sha256`), view: asEnum(r.view, VIEWS, `${at}.view`),
      licenseStatus: asEnum(r.licenseStatus, LICENSE_STATUSES, `${at}.licenseStatus`), attribution: asString(r.attribution, `${at}.attribution`, 300) };
  });
  const approved = new Set(identity.referenceHashes), listed = new Set(references.map((r) => r.sha256));
  if (approved.size !== identity.referenceHashes.length || listed.size !== references.length) throw reject("HASH_LIST_MISMATCH", "The manifest lists the same image twice.");
  if (approved.size !== listed.size || [...listed].some((h) => !approved.has(h))) throw reject("HASH_LIST_MISMATCH", "The listed images are not the ones that were approved.");
  return { synthetic: asBoolean(o.synthetic, "manifest.synthetic"), displayName: asString(o.displayName, "manifest.displayName", 80), identity, references,
    approvedAt: asTimestamp(a.approvedAt, "manifest.approval.approvedAt"), approvedBy: asString(a.approvedBy, "manifest.approval.approvedBy", 120) };
}

type Terms = IndexEntry["terms"];
/** Built-in synthetic identities are public, so their notes may be searched for. */
const termsOf = (m: Manifest): Terms => m.synthetic
  ? { names: [], phrases: [m.displayName] }
  : { names: [m.identity.id, m.displayName], phrases: [...m.identity.locks, ...m.identity.forbiddenChanges] };
const mergeTerms = (a: Terms | undefined, b: Terms): Terms => ({
  names: [...new Set([...(a?.names ?? []), ...b.names])], phrases: [...new Set([...(a?.phrases ?? []), ...b.phrases])] });

export class Vault {
  readonly #ws: Workspace;
  constructor(workspace: Workspace) { this.#ws = workspace; }

  #index(): Record<string, IndexEntry> { return (this.#ws.readJson("vault/index.json") as Record<string, IndexEntry> | undefined) ?? {}; }

  #load(manifestPath: string): { manifest: Manifest; sha256: string } {
    const bytes = readRegular(manifestPath, 1024 * 1024, "manifest");
    let value: unknown;
    try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw reject("MANIFEST_UNREADABLE", "The manifest is not valid JSON."); }
    return { manifest: parseManifest(value), sha256: hash(bytes) };
  }

  #image(manifestPath: string, reference: ManifestReference): { bytes: Uint8Array; info: ImageInfo } {
    const root = fs.realpathSync(path.dirname(manifestPath));
    const file = path.join(root, reference.file);
    let real: string;
    try { real = fs.realpathSync(path.dirname(file)); } catch { throw reject("VAULT_FILE_MISSING", "An approved image is missing."); }
    if (real !== root && !real.startsWith(root + path.sep)) throw reject("VAULT_PATH_TRAVERSAL", "An approved image is outside the manifest folder.");
    const bytes = readRegular(file, MAX_IMAGE_BYTES, "approved image");
    if (hash(bytes) !== reference.sha256) throw reject("HASH_MISMATCH", "An approved image was changed after approval.");
    return { bytes, info: inspectImage(bytes) };
  }

  /** Checks the approval and every byte, then records where the manifest lives. */
  import(manifestPath: string): IdentitySummary {
    if (!path.isAbsolute(manifestPath) || path.extname(manifestPath) !== ".json") throw reject("MANIFEST_PATH", "Enter the full path to a .json manifest.");
    const { manifest, sha256 } = this.#load(manifestPath);
    for (const reference of manifest.references) this.#image(manifestPath, reference);
    const index = this.#index();
    const { id, approvedRevision } = manifest.identity;
    const known = Object.hasOwn(index, id) ? index[id] : undefined;
    if (known && approvedRevision < known.revision) throw reject("REVISION_ROLLBACK", `Revision ${known.revision} is already in the vault. An older revision cannot replace it.`);
    if (known && approvedRevision === known.revision && sha256 !== known.manifestSha256) {
      throw reject("REVISION_CONFLICT", `Revision ${approvedRevision} is already in the vault with different content. A change needs a new approved revision.`);
    }
    index[id] = { manifestPath: fs.realpathSync(manifestPath), manifestSha256: sha256, revision: approvedRevision, importedAt: known?.importedAt ?? new Date().toISOString(),
      terms: mergeTerms(known?.terms, termsOf(manifest)) };
    this.#ws.writeJson("vault/index.json", index);
    return this.summary(id);
  }

  #verified(id: string): { manifest: Manifest; entry: IndexEntry } {
    const index = this.#index();
    const entry = Object.hasOwn(index, id) ? index[id] : undefined;
    if (!entry) throw new AppError("IDENTITY_NOT_FOUND", "This identity is not in the vault.", 404);
    const { manifest, sha256 } = this.#load(entry.manifestPath);
    if (sha256 !== entry.manifestSha256) throw reject("MANIFEST_CHANGED", "The manifest changed after import. Import the new approved revision.");
    return { manifest, entry };
  }

  /** Re-verifies the manifest and all images. Called for every validation and export. */
  state(id: string | null): IdentityState {
    if (id === null) return { state: "none" };
    try {
      const { manifest, entry } = this.#verified(id);
      for (const reference of manifest.references) this.#image(entry.manifestPath, reference);
      return { state: "verified", identity: manifest.identity };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.code === "IDENTITY_NOT_FOUND") return { state: "none" };
      return { state: "failed", code: error.code, message: error.message };
    }
  }

  summary(id: string): IdentitySummary {
    const state = this.state(id);
    if (state.state === "none") throw new AppError("IDENTITY_NOT_FOUND", "This identity is not in the vault.", 404);
    if (state.state === "failed") return { id, displayName: id, synthetic: false, state: "failed", problem: { code: state.code, message: state.message }, images: [] };
    const { manifest } = this.#verified(id);
    return { id, displayName: manifest.displayName, synthetic: manifest.synthetic, state: "verified", identity: state.identity,
      approvedAt: manifest.approvedAt, approvedBy: manifest.approvedBy,
      images: manifest.references.map(({ sha256, view, attribution, licenseStatus }) => ({ sha256, view, attribution, licenseStatus })) };
  }

  list(): IdentitySummary[] { return Object.keys(this.#index()).sort().map((id) => this.summary(id)); }

  image(id: string, sha256: string): { bytes: Uint8Array; info: ImageInfo } {
    asIdentityId(id);
    const { manifest, entry } = this.#verified(id);
    const reference = manifest.references.find((r) => r.sha256 === sha256);
    if (!reference) throw new AppError("IDENTITY_IMAGE_NOT_FOUND", "That image is not part of the approved identity.", 404);
    return this.#image(entry.manifestPath, reference);
  }

  /** Words that must never leave this computer. */
  privateTerms(): { names: string[]; phrases: string[] } {
    return Object.values(this.#index()).reduce((all, entry) => mergeTerms(all, entry.terms), { names: [] as string[], phrases: [] as string[] });
  }

  isPrivate(id: string): boolean {
    try { return !this.#verified(id).manifest.synthetic; } catch { return true; }
  }
}
