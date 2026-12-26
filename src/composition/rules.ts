/** Composition rules. Pure module: the server and the static demo run the same code. */
import { mayRedistribute } from "../contracts/license.ts";
import type { Anatomy, Composition, Finding, Identity, Reference, ReferenceSlotName, Role, SlotName, ValidationStatus } from "../contracts/types.ts";

export type IdentityState =
  | { state: "none" }
  | { state: "verified"; identity: Identity }
  | { state: "failed"; code: string; message: string };

export interface Evaluation {
  status: ValidationStatus;
  findings: Finding[];
}

export const REFERENCE_SLOTS = ["pose", "depth", "expression", "costume", "style"] as const satisfies readonly ReferenceSlotName[];

/**
 * Roles that may fill a slot other than their own, but only when the person
 * acknowledged it. Pose and depth never accept a stand-in.
 */
export const SUBSTITUTES: Record<ReferenceSlotName, readonly Role[]> = {
  pose: [],
  depth: [],
  expression: ["portrait"],
  costume: ["character-sheet"],
  style: ["portrait", "character-sheet", "costume"],
};

const QUADRUPED: readonly Anatomy[] = ["canine", "feline", "quadruped"];

export type AnatomyMatch = "match" | "species-differs" | "mismatch" | "unverified";

export function compareAnatomy(identity: Anatomy, reference: Anatomy): AnatomyMatch {
  if (reference === "unspecified" || identity === "unspecified" || reference === "not-applicable" || identity === "not-applicable") return "unverified";
  if (identity === reference) return "match";
  if (QUADRUPED.includes(identity) && QUADRUPED.includes(reference)) {
    return identity === "quadruped" || reference === "quadruped" ? "match" : "species-differs";
  }
  return "mismatch";
}

function normalise(text: string): string {
  return ` ${text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

export function evaluateComposition(
  composition: Composition,
  references: ReadonlyMap<string, Reference>,
  identityState: IdentityState,
): Evaluation {
  const findings: Finding[] = [];
  const add = (severity: Finding["severity"], code: string, message: string, slot?: Finding["slot"]) =>
    findings.push(slot ? { code, severity, slot, message } : { code, severity, message });

  const { slots } = composition;
  const found = new Map<ReferenceSlotName, Reference>();

  // Identity
  let identity: Identity | null = null;
  if (composition.identityId === null) {
    add("warning", "identity-none", "No approved character is selected. The packet will be a study, not a canonical reference.", "identity");
  } else if (identityState.state === "failed") {
    add("error", "identity-unverified", `The character could not be verified: ${identityState.message}`, "identity");
  } else if (identityState.state === "none" || identityState.identity.id !== composition.identityId) {
    add("error", "identity-missing", "This character is not in the vault. Add its approved manifest first.", "identity");
  } else if (identityState.identity.approvedRevision !== composition.identityRevision) {
    add("error", "identity-revision-stale",
      `This composition was built on revision ${composition.identityRevision}, but the approved revision is ${identityState.identity.approvedRevision}. Review it and choose the character again.`, "identity");
  } else {
    identity = identityState.identity;
  }

  // Each reference must exist and carry the role of its slot
  for (const slot of REFERENCE_SLOTS) {
    const value = slots[slot];
    if (value?.kind === "text" && (slot === "pose" || slot === "depth")) {
      if (slot === "depth") add("error", "depth-needs-image", "Depth has to be an image. A text note cannot constrain it.", slot);
      continue;
    }
    if (value?.kind !== "reference") continue;
    const reference = references.get(value.referenceId);
    if (!reference) {
      add("error", "reference-missing", `The ${slot} reference is no longer available. Assign it again.`, slot);
      continue;
    }
    found.set(slot, reference);
    if (reference.role === slot) continue;
    if (!SUBSTITUTES[slot].includes(reference.role)) {
      add("error", "role-mismatch", `“${reference.title}” is a ${reference.role} reference and cannot fill the ${slot} slot.`, slot);
    } else if (value.acknowledgedRole !== reference.role) {
      add("error", "role-unacknowledged", `“${reference.title}” is a ${reference.role} reference. Confirm that you want to use it for ${slot}.`, slot);
    } else {
      add("warning", "role-substituted", `A ${reference.role} reference is standing in for ${slot}, as you confirmed.`, slot);
    }
  }

  const pose = found.get("pose");
  const depth = found.get("depth");

  // Anatomy
  if (identity) {
    for (const slot of ["pose", "depth", "costume"] as const) {
      const reference = found.get(slot);
      if (!reference) continue;
      const result = compareAnatomy(identity.anatomy, reference.anatomy);
      if (slot === "costume") {
        if (result === "mismatch") add("warning", "costume-anatomy", `This costume was made for a ${reference.anatomy} body. It needs redesigning for a ${identity.anatomy} character.`, slot);
        continue;
      }
      if (result === "mismatch") {
        add("error", "anatomy-mismatch", `A ${reference.anatomy} ${slot} cannot constrain a ${identity.anatomy} character.`, slot);
      } else if (result === "unverified") {
        add("error", "anatomy-unverified", `The anatomy of this ${slot} reference is not recorded, so it cannot constrain a ${identity.anatomy} character.`, slot);
      } else if (result === "species-differs") {
        add("warning", "anatomy-species", `This ${slot} is ${reference.anatomy} and the character is ${identity.anatomy}. Check proportions and joint placement.`, slot);
      }
    }
  }

  // Depth has to come from the selected pose and camera
  if (slots.depth) {
    if (!pose) {
      if (depth) add("error", "depth-without-pose", "Depth is set without a pose image to match. Assign the pose it was rendered from.", "depth");
    } else if (depth) {
      if (!pose.pairId || !depth.pairId) {
        add("error", "depth-unpaired", "There is no record that this depth map was rendered from the selected pose.", "depth");
      } else if (pose.pairId !== depth.pairId) {
        const samePose = pose.poseGroupId !== undefined && pose.poseGroupId === depth.poseGroupId;
        add("error", "depth-mismatch", samePose
          ? `The depth map shows the ${depth.view} view but the pose shows the ${pose.view} view.`
          : "The depth map belongs to a different pose.", "depth");
      }
      if (pose.anatomy !== depth.anatomy) add("error", "depth-anatomy", "The pose and depth map have different anatomy.", "depth");
    }
  }

  // Camera
  if (slots.camera && pose && slots.camera.view !== "unspecified") {
    if (pose.view === "unspecified") {
      add("warning", "camera-unverified", "The pose reference does not record its camera view, so it cannot be checked against the camera slot.", "camera");
    } else if (pose.view !== slots.camera.view) {
      add("error", "camera-mismatch", `The camera is set to ${slots.camera.view} but the pose was rendered from ${pose.view}.`, "camera");
    }
  }

  // Forbidden changes, compared against everything the person typed
  if (identity) {
    const written: Array<[string, Finding["slot"]]> = composition.constraints.map((text) => [text, undefined]);
    for (const slot of REFERENCE_SLOTS) {
      const value = slots[slot];
      if (value?.kind === "text") written.push([value.text, slot]);
    }
    for (const rule of identity.forbiddenChanges) {
      const needle = normalise(rule);
      if (needle.trim() === "") continue;
      const hit = written.find(([text]) => normalise(text).includes(needle));
      if (hit) add("error", "forbidden-change", `The approved character rules forbid this change: “${rule}”.`, hit[1] ?? "identity");
    }
  }

  // Rights and completeness
  for (const [slot, reference] of found) {
    if (!mayRedistribute(reference.licenseStatus)) {
      add("info", "link-only", reference.licenseStatus === "unknown"
        ? "The rights are unknown, so the packet will link to this image without including it."
        : "The license is reference-only, so the packet will link to this image without including it.", slot);
    }
  }
  const filled = (Object.keys(slots) as SlotName[]).filter((slot) => slots[slot] !== null);
  if (filled.length === 0) add("error", "composition-empty", "Assign at least one slot before exporting.");
  else if (!slots.pose) add("warning", "pose-empty", "No pose is set, so the packet will not constrain the body.", "pose");

  const status: ValidationStatus = findings.some((f) => f.severity === "error") ? "blocked"
    : findings.some((f) => f.severity === "warning") ? "warnings" : "valid";
  return { status, findings };
}
