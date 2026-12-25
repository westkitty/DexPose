/**
 * Versioned data contracts. Pure module: it also runs in the browser, so it must
 * not import anything from Node.
 */
import { AppError } from "./errors.ts";

export const SCHEMA_VERSION = 1;

export const ROLES = ["pose", "depth", "expression", "costume", "style", "portrait", "character-sheet", "identity"] as const;
export type Role = (typeof ROLES)[number];

export const ANATOMIES = ["human", "canine", "feline", "quadruped", "other", "unspecified", "not-applicable"] as const;
export type Anatomy = (typeof ANATOMIES)[number];

export const VIEWS = ["front", "three-quarter", "side", "back", "high", "low", "unspecified"] as const;
export type View = (typeof VIEWS)[number];

export const LICENSE_STATUSES = ["public-domain", "owned", "redistributable", "reference-only", "unknown"] as const;
export type LicenseStatus = (typeof LICENSE_STATUSES)[number];

export const PROVIDER_IDS = ["synthetic", "quadruped", "gallery", "library"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const SLOTS = ["pose", "camera", "expression", "costume", "style", "depth"] as const;
export type SlotName = (typeof SLOTS)[number];
export type ReferenceSlotName = Exclude<SlotName, "camera">;

export interface Reference {
  schemaVersion: 1;
  id: string;
  provider: ProviderId;
  sourceId: string;
  sourceUrl: string | null;
  title: string;
  role: Role;
  anatomy: Anatomy;
  view: View;
  tags: string[];
  licenseStatus: LicenseStatus;
  /** The provider's own wording, kept verbatim so a person can check our classification. */
  licenseText: string;
  attribution: string;
  retrievedAt: string;
  /** Equal for a pose and the depth map rendered from the same pose and camera. */
  pairId?: string;
  /** Equal for every camera view of one pose. */
  poseGroupId?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  /** Set only once the full-size bytes have actually been retrieved and hashed. */
  sha256?: string;
  localAssetId?: string;
}

export interface Identity {
  id: string;
  anatomy: Anatomy;
  approvalEventId: string;
  approvedRevision: number;
  referenceHashes: string[];
  locks: string[];
  forbiddenChanges: string[];
}

export type SlotValue =
  | { kind: "reference"; referenceId: string; acknowledgedRole?: Role }
  | { kind: "text"; text: string };

export interface Slots {
  pose: SlotValue | null;
  camera: { kind: "view"; view: View } | null;
  expression: SlotValue | null;
  costume: SlotValue | null;
  style: SlotValue | null;
  depth: SlotValue | null;
}

export interface Finding {
  code: string;
  severity: "error" | "warning" | "info";
  slot?: SlotName | "identity";
  message: string;
}

export interface Composition {
  schemaVersion: 1;
  id: string;
  title: string;
  identityId: string | null;
  identityRevision: number | null;
  identityLocked: boolean;
  slots: Slots;
  constraints: string[];
  conflicts: Finding[];
  createdAt: string;
}

export type ValidationStatus = "valid" | "warnings" | "blocked";

export interface PacketAsset {
  /** Path inside the packet, or null when the bytes are not included. */
  assetId: string | null;
  referenceId: string;
  slot: ReferenceSlotName | "identity";
  sha256: string | null;
  mediaType: string | null;
  byteLength: number | null;
  disposition: "embedded" | "link-only";
  reason: string;
  sourceUrl: string | null;
}

export interface Provenance {
  referenceId: string;
  provider: ProviderId;
  sourceId: string;
  sourceUrl: string | null;
  attribution: string;
  licenseText: string;
  retrievedAt: string;
  bytesVerified: boolean;
}

export interface Packet {
  schemaVersion: 1;
  kind: "dexpose.packet";
  /** True only when an approved, byte-verified identity was bound at export time. */
  canonical: boolean;
  exportedAt: string;
  /** SHA-256 of the canonical packet JSON without exportedAt and contentDigest. */
  contentDigest: string;
  composition: Composition;
  identity: Identity | null;
  references: Reference[];
  assetManifest: PacketAsset[];
  prompt: string;
  negativeConstraints: string[];
  provenance: Provenance[];
  validation: { status: ValidationStatus; findings: Finding[] };
}

// ---------------------------------------------------------------- parsing

function fail(path: string, expected: string): never {
  throw new AppError("CONTRACT_INVALID", `${path}: expected ${expected}`, 422);
}

type Obj = Record<string, unknown>;

export function asObject(value: unknown, path: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "an object");
  return value as Obj;
}

export function asString(value: unknown, path: string, max = 500, min = 1): string {
  if (typeof value !== "string" || value.length < min || value.length > max) {
    fail(path, `a string of ${min} to ${max} characters`);
  }
  return value;
}

export function asEnum<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    fail(path, `one of ${allowed.join(", ")}`);
  }
  return value as T;
}

export function asStrings(value: unknown, path: string, maxItems = 50, maxLength = 300): string[] {
  if (!Array.isArray(value) || value.length > maxItems) fail(path, `an array of at most ${maxItems} strings`);
  return value.map((item, i) => asString(item, `${path}[${i}]`, maxLength));
}

export function asBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") fail(path, "true or false");
  return value;
}

/** Rejects unknown keys, so a typo or a smuggled field is an error instead of being ignored. */
export function onlyKeys(object: Obj, keys: readonly string[], path: string): void {
  const extra = Object.keys(object).find((key) => !keys.includes(key));
  if (extra !== undefined) fail(`${path}.${extra.slice(0, 60)}`, "no such field");
}

const SHA256 = /^[0-9a-f]{64}$/;
const COMPOSITION_ID = /^[a-z0-9][a-z0-9-]{2,63}$/;
const REFERENCE_ID = /^[a-z]+:[A-Za-z0-9_.:-]{1,160}$/;
const IDENTITY_ID = /^[a-z0-9][a-z0-9-]{1,63}$/;

export function asSha256(value: unknown, path: string): string {
  if (typeof value !== "string" || !SHA256.test(value)) fail(path, "a lowercase SHA-256 hex digest");
  return value;
}

export function asCompositionId(value: unknown, path = "composition.id"): string {
  if (typeof value !== "string" || !COMPOSITION_ID.test(value)) fail(path, "lowercase letters, digits and hyphens (3 to 64)");
  return value;
}

export function asIdentityId(value: unknown, path = "identity.id"): string {
  if (typeof value !== "string" || !IDENTITY_ID.test(value)) fail(path, "lowercase letters, digits and hyphens (2 to 64)");
  return value;
}

export function asReferenceId(value: unknown, path = "reference.id"): string {
  if (typeof value !== "string" || !REFERENCE_ID.test(value) || value.includes("..")) fail(path, "a reference id");
  return value;
}

export function asTimestamp(value: unknown, path: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(value) || Number.isNaN(Date.parse(value))) {
    fail(path, "a UTC ISO 8601 timestamp");
  }
  return value;
}

export function asRevision(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) fail(path, "a positive whole number");
  return value;
}

export function asHttpsUrl(value: unknown, path: string): string {
  const text = asString(value, path, 2000);
  let url: URL;
  try { url = new URL(text); } catch { fail(path, "an https URL"); }
  if (url.protocol !== "https:" || url.username || url.password) fail(path, "an https URL without credentials");
  return url.href;
}

const REFERENCE_KEYS = ["schemaVersion", "id", "provider", "sourceId", "sourceUrl", "title", "role", "anatomy", "view", "tags",
  "licenseStatus", "licenseText", "attribution", "retrievedAt", "pairId", "poseGroupId", "imageUrl", "thumbnailUrl", "sha256", "localAssetId"];

export function parseReference(value: unknown, path = "reference"): Reference {
  const o = asObject(value, path);
  onlyKeys(o, REFERENCE_KEYS, path);
  if (o.schemaVersion !== SCHEMA_VERSION) fail(`${path}.schemaVersion`, String(SCHEMA_VERSION));
  const reference: Reference = {
    schemaVersion: 1,
    id: asReferenceId(o.id, `${path}.id`),
    provider: asEnum(o.provider, PROVIDER_IDS, `${path}.provider`),
    sourceId: asString(o.sourceId, `${path}.sourceId`, 160),
    sourceUrl: o.sourceUrl === null ? null : asHttpsUrl(o.sourceUrl, `${path}.sourceUrl`),
    title: asString(o.title, `${path}.title`, 200),
    role: asEnum(o.role, ROLES, `${path}.role`),
    anatomy: asEnum(o.anatomy, ANATOMIES, `${path}.anatomy`),
    view: asEnum(o.view, VIEWS, `${path}.view`),
    tags: asStrings(o.tags, `${path}.tags`, 40, 80),
    licenseStatus: asEnum(o.licenseStatus, LICENSE_STATUSES, `${path}.licenseStatus`),
    licenseText: asString(o.licenseText, `${path}.licenseText`, 500),
    attribution: asString(o.attribution, `${path}.attribution`, 300),
    retrievedAt: asTimestamp(o.retrievedAt, `${path}.retrievedAt`),
  };
  if (!reference.id.startsWith(`${reference.provider}:`)) fail(`${path}.id`, `an id starting with ${reference.provider}:`);
  if (o.pairId !== undefined) reference.pairId = asString(o.pairId, `${path}.pairId`, 200);
  if (o.poseGroupId !== undefined) reference.poseGroupId = asString(o.poseGroupId, `${path}.poseGroupId`, 200);
  if (o.imageUrl !== undefined) reference.imageUrl = asHttpsUrl(o.imageUrl, `${path}.imageUrl`);
  if (o.thumbnailUrl !== undefined) reference.thumbnailUrl = asHttpsUrl(o.thumbnailUrl, `${path}.thumbnailUrl`);
  if (o.sha256 !== undefined) reference.sha256 = asSha256(o.sha256, `${path}.sha256`);
  if (o.localAssetId !== undefined) {
    reference.localAssetId = asString(o.localAssetId, `${path}.localAssetId`, 80);
    if (reference.localAssetId !== `sha256:${reference.sha256}`) fail(`${path}.localAssetId`, "sha256:<reference.sha256>");
  }
  return reference;
}

function parseSlot(value: unknown, path: string): SlotValue | null {
  if (value === null) return null;
  const o = asObject(value, path);
  if (o.kind === "text") {
    onlyKeys(o, ["kind", "text"], path);
    return { kind: "text", text: asString(o.text, `${path}.text`, 400) };
  }
  if (o.kind === "reference") {
    onlyKeys(o, ["kind", "referenceId", "acknowledgedRole"], path);
    const slot: SlotValue = { kind: "reference", referenceId: asReferenceId(o.referenceId, `${path}.referenceId`) };
    if (o.acknowledgedRole !== undefined) slot.acknowledgedRole = asEnum(o.acknowledgedRole, ROLES, `${path}.acknowledgedRole`);
    return slot;
  }
  return fail(`${path}.kind`, "reference or text");
}

function parseFinding(value: unknown, path: string): Finding {
  const o = asObject(value, path);
  onlyKeys(o, ["code", "severity", "slot", "message"], path);
  const finding: Finding = {
    code: asString(o.code, `${path}.code`, 80),
    severity: asEnum(o.severity, ["error", "warning", "info"] as const, `${path}.severity`),
    message: asString(o.message, `${path}.message`, 1000),
  };
  if (o.slot !== undefined) finding.slot = asEnum(o.slot, [...SLOTS, "identity"] as const, `${path}.slot`);
  return finding;
}

function parseFindings(value: unknown, path: string): Finding[] {
  if (!Array.isArray(value) || value.length > 200) fail(path, "an array of findings");
  return value.map((item, i) => parseFinding(item, `${path}[${i}]`));
}

export function parseComposition(value: unknown, path = "composition"): Composition {
  const o = asObject(value, path);
  onlyKeys(o, ["schemaVersion", "id", "title", "identityId", "identityRevision", "identityLocked", "slots", "constraints", "conflicts", "createdAt"], path);
  if (o.schemaVersion !== SCHEMA_VERSION) fail(`${path}.schemaVersion`, String(SCHEMA_VERSION));
  const s = asObject(o.slots, `${path}.slots`);
  onlyKeys(s, SLOTS, `${path}.slots`);
  let camera: Slots["camera"] = null;
  if (s.camera !== null) {
    const c = asObject(s.camera, `${path}.slots.camera`);
    onlyKeys(c, ["kind", "view"], `${path}.slots.camera`);
    if (c.kind !== "view") fail(`${path}.slots.camera.kind`, "view");
    camera = { kind: "view", view: asEnum(c.view, VIEWS, `${path}.slots.camera.view`) };
  }
  const identityId = o.identityId === null ? null : asIdentityId(o.identityId, `${path}.identityId`);
  const identityRevision = o.identityRevision === null ? null : asRevision(o.identityRevision, `${path}.identityRevision`);
  if ((identityId === null) !== (identityRevision === null)) fail(`${path}.identityRevision`, "a revision exactly when an identity is set");
  const identityLocked = asBoolean(o.identityLocked, `${path}.identityLocked`);
  if (identityLocked && identityId === null) fail(`${path}.identityLocked`, "false when no identity is set");
  return {
    schemaVersion: 1,
    id: asCompositionId(o.id, `${path}.id`),
    title: asString(o.title, `${path}.title`, 120),
    identityId, identityRevision, identityLocked,
    slots: {
      pose: parseSlot(s.pose, `${path}.slots.pose`),
      camera,
      expression: parseSlot(s.expression, `${path}.slots.expression`),
      costume: parseSlot(s.costume, `${path}.slots.costume`),
      style: parseSlot(s.style, `${path}.slots.style`),
      depth: parseSlot(s.depth, `${path}.slots.depth`),
    },
    constraints: asStrings(o.constraints, `${path}.constraints`, 40, 300),
    conflicts: parseFindings(o.conflicts, `${path}.conflicts`),
    createdAt: asTimestamp(o.createdAt, `${path}.createdAt`),
  };
}

export function parseIdentity(value: unknown, path = "identity"): Identity {
  const o = asObject(value, path);
  onlyKeys(o, ["id", "anatomy", "approvalEventId", "approvedRevision", "referenceHashes", "locks", "forbiddenChanges"], path);
  if (!Array.isArray(o.referenceHashes) || o.referenceHashes.length === 0 || o.referenceHashes.length > 100) {
    fail(`${path}.referenceHashes`, "1 to 100 SHA-256 digests");
  }
  return {
    id: asIdentityId(o.id, `${path}.id`),
    anatomy: asEnum(o.anatomy, ANATOMIES, `${path}.anatomy`),
    approvalEventId: asString(o.approvalEventId, `${path}.approvalEventId`, 120),
    approvedRevision: asRevision(o.approvedRevision, `${path}.approvedRevision`),
    referenceHashes: o.referenceHashes.map((h, i) => asSha256(h, `${path}.referenceHashes[${i}]`)),
    locks: asStrings(o.locks, `${path}.locks`),
    forbiddenChanges: asStrings(o.forbiddenChanges, `${path}.forbiddenChanges`),
  };
}

export function parsePacket(value: unknown, path = "packet"): Packet {
  const o = asObject(value, path);
  onlyKeys(o, ["schemaVersion", "kind", "canonical", "exportedAt", "contentDigest", "composition", "identity", "references",
    "assetManifest", "prompt", "negativeConstraints", "provenance", "validation"], path);
  if (o.schemaVersion !== SCHEMA_VERSION) fail(`${path}.schemaVersion`, String(SCHEMA_VERSION));
  if (o.kind !== "dexpose.packet") fail(`${path}.kind`, "dexpose.packet");
  if (!Array.isArray(o.references) || o.references.length > 20) fail(`${path}.references`, "an array of references");
  if (!Array.isArray(o.assetManifest) || o.assetManifest.length > 200) fail(`${path}.assetManifest`, "an array of assets");
  if (!Array.isArray(o.provenance) || o.provenance.length > 20) fail(`${path}.provenance`, "an array of provenance records");
  const validation = asObject(o.validation, `${path}.validation`);
  return {
    schemaVersion: 1,
    kind: "dexpose.packet",
    canonical: asBoolean(o.canonical, `${path}.canonical`),
    exportedAt: asTimestamp(o.exportedAt, `${path}.exportedAt`),
    contentDigest: asSha256(o.contentDigest, `${path}.contentDigest`),
    composition: parseComposition(o.composition, `${path}.composition`),
    identity: o.identity === null ? null : parseIdentity(o.identity, `${path}.identity`),
    references: o.references.map((r, i) => parseReference(r, `${path}.references[${i}]`)),
    assetManifest: o.assetManifest.map((a, i) => parseAsset(a, `${path}.assetManifest[${i}]`)),
    prompt: asString(o.prompt, `${path}.prompt`, 20000),
    negativeConstraints: asStrings(o.negativeConstraints, `${path}.negativeConstraints`, 100, 400),
    provenance: o.provenance.map((p, i) => parseProvenance(p, `${path}.provenance[${i}]`)),
    validation: {
      status: asEnum(validation.status, ["valid", "warnings", "blocked"] as const, `${path}.validation.status`),
      findings: parseFindings(validation.findings, `${path}.validation.findings`),
    },
  };
}

function parseAsset(value: unknown, path: string): PacketAsset {
  const o = asObject(value, path);
  onlyKeys(o, ["assetId", "referenceId", "slot", "sha256", "mediaType", "byteLength", "disposition", "reason", "sourceUrl"], path);
  const asset: PacketAsset = {
    assetId: o.assetId === null ? null : asString(o.assetId, `${path}.assetId`, 120),
    referenceId: asString(o.referenceId, `${path}.referenceId`, 200),
    slot: asEnum(o.slot, ["pose", "expression", "costume", "style", "depth", "identity"] as const, `${path}.slot`),
    sha256: o.sha256 === null ? null : asSha256(o.sha256, `${path}.sha256`),
    mediaType: o.mediaType === null ? null : asString(o.mediaType, `${path}.mediaType`, 40),
    byteLength: o.byteLength === null ? null : asRevision(o.byteLength, `${path}.byteLength`),
    disposition: asEnum(o.disposition, ["embedded", "link-only"] as const, `${path}.disposition`),
    reason: asString(o.reason, `${path}.reason`, 300),
    sourceUrl: o.sourceUrl === null ? null : asHttpsUrl(o.sourceUrl, `${path}.sourceUrl`),
  };
  if (asset.assetId !== null && !/^assets\/[a-z]+-[0-9a-f]{12}\.(png|jpg|webp)$/.test(asset.assetId)) {
    fail(`${path}.assetId`, "a relative path inside assets/");
  }
  if ((asset.assetId !== null) !== (asset.disposition === "embedded")) fail(`${path}.assetId`, "a path exactly when embedded");
  if (asset.disposition === "embedded" && asset.sha256 === null) fail(`${path}.sha256`, "a digest for embedded bytes");
  return asset;
}

function parseProvenance(value: unknown, path: string): Provenance {
  const o = asObject(value, path);
  onlyKeys(o, ["referenceId", "provider", "sourceId", "sourceUrl", "attribution", "licenseText", "retrievedAt", "bytesVerified"], path);
  return {
    referenceId: asReferenceId(o.referenceId, `${path}.referenceId`),
    provider: asEnum(o.provider, PROVIDER_IDS, `${path}.provider`),
    sourceId: asString(o.sourceId, `${path}.sourceId`, 160),
    sourceUrl: o.sourceUrl === null ? null : asHttpsUrl(o.sourceUrl, `${path}.sourceUrl`),
    attribution: asString(o.attribution, `${path}.attribution`, 300),
    licenseText: asString(o.licenseText, `${path}.licenseText`, 500),
    retrievedAt: asTimestamp(o.retrievedAt, `${path}.retrievedAt`),
    bytesVerified: asBoolean(o.bytesVerified, `${path}.bytesVerified`),
  };
}

export function emptyComposition(id: string, title: string, createdAt: string): Composition {
  return {
    schemaVersion: 1, id, title, identityId: null, identityRevision: null, identityLocked: false,
    slots: { pose: null, camera: null, expression: null, costume: null, style: null, depth: null },
    constraints: [], conflicts: [], createdAt,
  };
}
