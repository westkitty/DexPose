/** Build and verify portable packets. Pure module, shared with the browser. */
import { canonicalJson, sha256Hex } from "../contracts/canonical.ts";
import { AppError } from "../contracts/errors.ts";
import { mayRedistribute } from "../contracts/license.ts";
import { parsePacket } from "../contracts/types.ts";
import type { Composition, Identity, Packet, PacketAsset, Reference, ReferenceSlotName } from "../contracts/types.ts";
import { evaluateComposition, REFERENCE_SLOTS } from "../composition/rules.ts";
import type { IdentityState } from "../composition/rules.ts";
import { buildNegativeConstraints, buildPrompt, label } from "../composition/prompt.ts";
import { inspectImage } from "../media/image.ts";
import type { FileMap } from "./zip.ts";

export interface IdentityAsset { id: string; bytes: Uint8Array }

export interface PacketInput {
  composition: Composition;
  references: ReadonlyMap<string, Reference>;
  identity: IdentityState;
  exportedAt: string;
  /** Verified full-size bytes by reference id. Missing entries become links. */
  bytes: ReadonlyMap<string, Uint8Array>;
  /** Supplied only when the person chose to include identity images. */
  identityAssets?: readonly IdentityAsset[];
}

const encode = (text: string) => new TextEncoder().encode(text);

export async function buildPacket(input: PacketInput): Promise<{ packet: Packet; files: FileMap }> {
  const evaluation = evaluateComposition(input.composition, input.references, input.identity);
  if (evaluation.status === "blocked") {
    const reasons = evaluation.findings.filter((f) => f.severity === "error").map((f) => f.message);
    throw new AppError("EXPORT_BLOCKED", `Fix these before exporting: ${reasons.join(" ")}`, 409);
  }
  const identity: Identity | null = input.composition.identityId !== null && input.identity.state === "verified" ? input.identity.identity : null;
  const files: FileMap = new Map();
  const assetManifest: PacketAsset[] = [];
  const used: Reference[] = [];
  const provenance: Packet["provenance"] = [];

  const embed = async (slot: PacketAsset["slot"], referenceId: string, bytes: Uint8Array, expected: string, reason: string, sourceUrl: string | null) => {
    const sha256 = await sha256Hex(bytes);
    if (sha256 !== expected) throw new AppError("ASSET_TAMPERED", `The stored image for ${slot} no longer matches its recorded checksum.`, 409);
    const info = inspectImage(bytes);
    const assetId = `assets/${slot}-${sha256.slice(0, 12)}.${info.extension}`;
    files.set(assetId, bytes);
    assetManifest.push({ assetId, referenceId, slot, sha256, mediaType: info.mediaType, byteLength: bytes.length, disposition: "embedded", reason, sourceUrl });
  };

  for (const slot of REFERENCE_SLOTS) {
    const value = input.composition.slots[slot];
    if (value?.kind !== "reference") continue;
    const reference = input.references.get(value.referenceId)!;
    if (!used.some((r) => r.id === reference.id)) {
      used.push(reference);
      provenance.push({
        referenceId: reference.id, provider: reference.provider, sourceId: reference.sourceId, sourceUrl: reference.sourceUrl,
        attribution: reference.attribution, licenseText: reference.licenseText, retrievedAt: reference.retrievedAt,
        bytesVerified: reference.sha256 !== undefined,
      });
    }
    const bytes = input.bytes.get(reference.id);
    if (bytes && reference.sha256 && mayRedistribute(reference.licenseStatus)) {
      await embed(slot, reference.id, bytes, reference.sha256, "The license permits redistribution.", reference.sourceUrl);
    } else {
      assetManifest.push({
        assetId: null, referenceId: reference.id, slot, sha256: reference.sha256 ?? null, mediaType: null, byteLength: null,
        disposition: "link-only",
        reason: mayRedistribute(reference.licenseStatus) ? "The image bytes were not available locally."
          : reference.licenseStatus === "unknown" ? "The redistribution rights are unknown." : "The license is reference-only.",
        sourceUrl: reference.imageUrl ?? reference.sourceUrl,
      });
    }
  }
  if (identity) {
    const supplied = new Map((input.identityAssets ?? []).map((asset) => [asset.id, asset.bytes]));
    for (const hash of identity.referenceHashes) {
      const bytes = supplied.get(hash);
      if (bytes) await embed("identity", `identity:${identity.id}`, bytes, hash, "You chose to include identity images.", null);
      else assetManifest.push({
        assetId: null, referenceId: `identity:${identity.id}`, slot: "identity", sha256: hash, mediaType: null, byteLength: null,
        disposition: "link-only", reason: "Identity images stay in the private vault.", sourceUrl: null,
      });
    }
  }

  const content: Omit<Packet, "exportedAt" | "contentDigest"> = {
    schemaVersion: 1,
    kind: "dexpose.packet",
    canonical: identity !== null,
    composition: { ...input.composition, conflicts: evaluation.findings },
    identity,
    references: used,
    assetManifest,
    prompt: buildPrompt(input.composition, input.references, identity),
    negativeConstraints: buildNegativeConstraints(input.composition, identity),
    provenance,
    validation: { status: evaluation.status, findings: evaluation.findings },
  };
  const packet: Packet = { ...content, contentDigest: await sha256Hex(canonicalJson(content)), exportedAt: input.exportedAt };
  files.set("packet.json", encode(canonicalJson(packet)));
  files.set("packet.md", encode(renderMarkdown(packet)));
  const names = [...files.keys()].sort();
  const sums: string[] = [];
  for (const name of names) sums.push(`${await sha256Hex(files.get(name)!)}  ${name}\n`);
  files.set("checksums.sha256", encode(sums.join("")));
  return { packet, files };
}

const cell = (text: string) => label(text).slice(1, -1).replace(/[|\\*_#!]/g, "\\$&");

/** Contains no timestamp of its own, so it is identical for identical content. */
export function renderMarkdown(packet: Packet): string {
  const { composition: c } = packet;
  const lines = [
    `# ${cell(c.title)}`, "",
    packet.canonical
      ? `Canonical packet for approved identity \`${packet.identity!.id}\`, revision ${packet.identity!.approvedRevision} (approval event ${cell(packet.identity!.approvalEventId)}).`
      : "**Study packet, not canonical.** No approved identity is bound.",
    "", `Content digest: \`${packet.contentDigest}\``, "", "## Prompt", "", "```text", packet.prompt.trimEnd(), "```", "", "## Avoid", "",
    ...(packet.negativeConstraints.length ? packet.negativeConstraints.map((n) => `- ${cell(n)}`) : ["- None recorded"]),
    "", "## References", "", "| Slot | Reference | File or link | Rights | Attribution |", "| --- | --- | --- | --- | --- |",
  ];
  for (const asset of packet.assetManifest) {
    const reference = packet.references.find((r) => r.id === asset.referenceId);
    const where = asset.assetId ? `[${asset.assetId}](${asset.assetId})` : asset.sourceUrl ? `<${asset.sourceUrl}>` : `Not included: ${asset.reason}`;
    lines.push(`| ${asset.slot} | ${cell(reference?.title ?? asset.referenceId)} | ${where} | ${cell(reference?.licenseText ?? asset.reason)} | ${cell(reference?.attribution ?? "Private vault")} |`);
  }
  lines.push("", "## Checks", "", `Status: ${packet.validation.status}`, "");
  for (const finding of packet.validation.findings) lines.push(`- ${finding.severity}: ${cell(finding.message)}`);
  lines.push("", "Verify the files with `shasum -a 256 -c checksums.sha256`.", "");
  return lines.join("\n");
}

/** Verifies every file, the content digest and the schema. Needs no network. */
export async function verifyPacket(files: FileMap): Promise<Packet> {
  const invalid = (message: string) => new AppError("PACKET_INVALID", message, 422);
  const sums = files.get("checksums.sha256");
  const json = files.get("packet.json");
  if (!sums || !json) throw invalid("This is not a DexPose packet: packet.json or checksums.sha256 is missing.");
  const listed = new Set<string>();
  for (const line of new TextDecoder().decode(sums).split("\n")) {
    if (line === "") continue;
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) throw invalid("The checksum list is damaged.");
    const data = files.get(match[2]!);
    if (!data) throw invalid(`A file is missing from the packet: ${match[2]!.slice(0, 120)}`);
    if (await sha256Hex(data) !== match[1]) throw invalid(`A file was changed after export: ${match[2]!.slice(0, 120)}`);
    listed.add(match[2]!);
  }
  for (const name of files.keys()) {
    if (name !== "checksums.sha256" && !listed.has(name)) throw invalid(`The packet contains an unlisted file: ${name.slice(0, 120)}`);
  }
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)); } catch { throw invalid("packet.json is not valid JSON."); }
  const packet = parsePacket(raw);
  const { exportedAt: _at, contentDigest, ...content } = packet;
  if (await sha256Hex(canonicalJson(content)) !== contentDigest) throw invalid("The packet content does not match its digest.");
  const embedded = packet.assetManifest.filter((asset) => asset.assetId !== null);
  for (const asset of embedded) {
    const data = files.get(asset.assetId!);
    if (!data || await sha256Hex(data) !== asset.sha256) throw invalid(`An image does not match the manifest: ${asset.assetId}`);
    inspectImage(data, asset.mediaType);
  }
  const expected = new Set(["packet.json", "packet.md", "checksums.sha256", ...embedded.map((a) => a.assetId!)]);
  for (const name of files.keys()) if (!expected.has(name)) throw invalid(`The packet contains an undeclared file: ${name.slice(0, 120)}`);
  return packet;
}

export type { ReferenceSlotName };
