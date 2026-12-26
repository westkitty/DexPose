/**
 * Original synthetic mannequins, defined as joints in metres. y is up, +z faces the
 * front camera, +x is the character's left. No outside pose data is used.
 */
export type Vec = readonly [number, number, number];
export type Side = "left" | "right" | "centre";
export interface Bone { a: Vec; b: Vec; ra: number; rb: number; side: Side }
export interface Figure { id: string; title: string; anatomy: "human" | "canine" | "feline"; tags: string[]; bones: Bone[] }

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const rad = (d: number) => (d * Math.PI) / 180;

/** Direction for a limb. Pitch 0 hangs down and 90 points forward. Spread moves it outward. */
function limb(pitch: number, spread: number, side: 1 | -1): Vec {
  const p = rad(pitch), s = rad(spread);
  return [side * Math.sin(s), -Math.cos(p) * Math.cos(s), Math.sin(p) * Math.cos(s)];
}
const along = (from: Vec, d: Vec, length: number): Vec => add(from, [d[0] * length, d[1] * length, d[2] * length]);

interface HumanPose {
  hipHeight: number; lean?: number; tilt?: number; twist?: number; head?: number;
  /** [thigh pitch, thigh spread, shin pitch] */
  legL: [number, number, number]; legR: [number, number, number];
  /** [upper pitch, upper spread, forearm pitch, forearm spread] */
  armL: [number, number, number, number]; armR: [number, number, number, number];
}

function human(id: string, title: string, tags: string[], p: HumanPose): Figure {
  const bones: Bone[] = [];
  const lean = rad(p.lean ?? 0), tilt = rad(p.tilt ?? 0), twist = rad(p.twist ?? 0);
  const pelvis: Vec = [0, p.hipHeight, 0];
  const up: Vec = [Math.sin(tilt), Math.cos(lean) * Math.cos(tilt), Math.sin(lean)];
  const waist = along(pelvis, up, 0.16);
  const chest = along(pelvis, up, 0.36);
  const neck = along(pelvis, up, 0.52);
  const nod = lean * 0.4 + rad(p.head ?? 0);
  const headDir: Vec = [Math.sin(tilt * 0.4), Math.cos(nod), Math.sin(nod)];
  const skull = along(neck, headDir, 0.17);
  const face: Vec = [0, -Math.sin(nod), Math.cos(nod)];
  bones.push(
    { a: pelvis, b: waist, ra: 0.135, rb: 0.112, side: "centre" },
    { a: waist, b: chest, ra: 0.112, rb: 0.15, side: "centre" },
    { a: chest, b: neck, ra: 0.13, rb: 0.055, side: "centre" },
    { a: neck, b: skull, ra: 0.05, rb: 0.105, side: "centre" },
    { a: skull, b: along(skull, headDir, 0.05), ra: 0.105, rb: 0.1, side: "centre" },
    { a: along(skull, face, 0.09), b: along(skull, face, 0.13), ra: 0.028, rb: 0.012, side: "centre" },
  );
  for (const side of [1, -1] as const) {
    const name: Side = side === 1 ? "left" : "right";
    const [tp, ts, sp] = side === 1 ? p.legL : p.legR;
    const hip = add(pelvis, [side * 0.095, -0.02 + side * Math.sin(tilt) * 0.05, 0]);
    const knee = along(hip, limb(tp, ts, side), 0.43);
    const ankle = along(knee, limb(sp, ts * 0.4, side), 0.42);
    const toeTilt = Math.max(-60, Math.min(40, sp));
    const toe = along(ankle, [side * 0.12, Math.sin(rad(toeTilt)) * 0.8 - 0.15, Math.cos(rad(toeTilt))], 0.17);
    bones.push(
      { a: hip, b: knee, ra: 0.088, rb: 0.058, side: name },
      { a: knee, b: ankle, ra: 0.056, rb: 0.038, side: name },
      { a: ankle, b: toe, ra: 0.042, rb: 0.03, side: name },
    );
    const [ap, as, fp, fs] = side === 1 ? p.armL : p.armR;
    const shoulder = add(along(pelvis, up, 0.46), [side * 0.185 * Math.cos(twist), 0, -side * 0.185 * Math.sin(twist)]);
    const elbow = along(shoulder, limb(ap, as, side), 0.29);
    const wrist = along(elbow, limb(fp, fs, side), 0.25);
    bones.push(
      { a: add(chest, [side * 0.04, 0.07, 0]), b: shoulder, ra: 0.075, rb: 0.06, side: name },
      { a: shoulder, b: elbow, ra: 0.055, rb: 0.042, side: name },
      { a: elbow, b: wrist, ra: 0.041, rb: 0.03, side: name },
      { a: wrist, b: along(wrist, limb(fp, fs, side), 0.1), ra: 0.036, rb: 0.024, side: name },
    );
  }
  return { id, title, anatomy: "human", tags, bones };
}

interface QuadrupedPose {
  shoulder: number; hip: number; length: number;
  /** Neck angle above horizontal, then head angle above horizontal. */
  neck: number; head: number;
  /** [upper pitch, lower pitch, foot pitch] for fore left, fore right, hind left, hind right */
  legs: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];
  tail: [number, number];
}

function quadruped(anatomy: "canine" | "feline", id: string, title: string, tags: string[], p: QuadrupedPose): Figure {
  const dog = anatomy === "canine";
  const size = dog ? 1 : 0.72;
  const bones: Bone[] = [];
  const bone = (a: Vec, b: Vec, ra: number, rb: number, side: Side = "centre") => bones.push({ a, b, ra: ra * size, rb: rb * size, side });
  const S = (v: number) => v * size;
  const withers: Vec = [0, S(p.shoulder), S(p.length / 2)];
  const croup: Vec = [0, S(p.hip), -S(p.length / 2)];
  const mid: Vec = [0, (withers[1] + croup[1]) / 2 - S(dog ? 0.0 : 0.01), 0];
  bone(withers, mid, dog ? 0.125 : 0.1, dog ? 0.1 : 0.092);
  bone(mid, croup, dog ? 0.1 : 0.092, dog ? 0.1 : 0.098);
  const brisket: Vec = add(withers, [0, -S(0.07), S(0.04)]);
  bone(brisket, add(mid, [0, -S(0.03), 0]), dog ? 0.105 : 0.08, 0.075);
  const n = rad(p.neck), h = rad(p.head);
  const poll = along(add(withers, [0, S(0.03), S(0.05)]), [0, Math.sin(n), Math.cos(n)], S(dog ? 0.27 : 0.18));
  bone(add(withers, [0, 0, S(0.04)]), poll, dog ? 0.085 : 0.07, dog ? 0.068 : 0.062);
  const forward: Vec = [0, Math.sin(h), Math.cos(h)], upward: Vec = [0, Math.cos(h), -Math.sin(h)];
  const brow = along(poll, forward, S(0.06));
  bone(poll, brow, dog ? 0.078 : 0.088, dog ? 0.07 : 0.082);
  bone(along(brow, forward, S(0.03)), along(along(brow, forward, S(dog ? 0.17 : 0.075)), upward, -S(0.03)), dog ? 0.05 : 0.045, dog ? 0.032 : 0.034);
  for (const side of [1, -1] as const) {
    const name: Side = side === 1 ? "left" : "right";
    const base = add(along(poll, upward, S(0.06)), [side * S(0.05), 0, 0]);
    bone(base, add(along(base, upward, S(dog ? 0.085 : 0.075)), [side * S(0.022), 0, 0]), dog ? 0.03 : 0.036, 0.008, name);
  }
  p.legs.forEach(([up, low, foot], i) => {
    const side = i % 2 === 0 ? 1 : -1, fore = i < 2;
    const name: Side = side === 1 ? "left" : "right";
    const root: Vec = fore ? add(withers, [side * S(0.075), -S(0.05), S(0.02)]) : add(croup, [side * S(0.075), -S(0.02), 0]);
    const reach = fore ? [0.24, 0.2, 0.09] : [0.23, 0.2, 0.13];
    const joint = along(root, limb(up, 3, side), S(reach[0]!));
    const lower = along(joint, limb(low, 0, side), S(reach[1]!));
    const pastern = along(lower, limb(foot, 0, side), S(reach[2]!));
    const slim = dog ? 1 : 0.92;
    bone(root, joint, (fore ? 0.07 : 0.088) * slim, (fore ? 0.043 : 0.048) * slim, name);
    bone(joint, lower, (fore ? 0.041 : 0.045) * slim, 0.03 * slim, name);
    bone(lower, pastern, 0.03 * slim, 0.028 * slim, name);
    bone(pastern, add(pastern, [0, -S(0.004), S(0.05)]), 0.032 * slim, 0.027 * slim, name);
  });
  const [t1, t2] = p.tail;
  const dir = (deg: number): Vec => [0, Math.sin(rad(deg)), -Math.cos(rad(deg))];
  const root = add(croup, [0, S(0.05), -S(0.06)]);
  const bend = along(root, dir(t1), S(dog ? 0.17 : 0.2));
  bone(root, bend, dog ? 0.035 : 0.026, dog ? 0.03 : 0.022);
  bone(bend, along(bend, dir(t2), S(dog ? 0.15 : 0.2)), dog ? 0.03 : 0.022, dog ? 0.014 : 0.018);
  return { id, title, anatomy, tags, bones };
}

export const FIGURES: readonly Figure[] = [
  human("h01-stand", "Standing, relaxed", ["standing", "neutral", "relaxed"], {
    hipHeight: 0.93, legL: [2, 4, -2], legR: [2, 4, -2], armL: [2, 9, 12, 5], armR: [2, 9, 12, 5] }),
  human("h02-contrapposto", "Contrapposto, hand on hip", ["standing", "contrapposto", "hand on hip"], {
    hipHeight: 0.92, tilt: -5, twist: 6, legL: [14, 9, -6], legR: [-1, 2, -1], armL: [4, 10, 16, 6], armR: [-14, 44, 38, -58] }),
  human("h03-walk", "Walking, mid-stride", ["walking", "stride", "movement"], {
    hipHeight: 0.89, lean: 4, twist: 10, legL: [27, 2, 8], legR: [-18, 2, -38], armL: [-28, 6, -6, 3], armR: [28, 6, 58, 0] }),
  human("h04-sit", "Seated, hands on knees", ["sitting", "seated", "rest"], {
    hipHeight: 0.5, lean: 6, legL: [86, 9, 3], legR: [86, 9, 3], armL: [34, 9, 72, -3], armR: [34, 9, 72, -3] }),
  human("h05-reach", "Reaching up, one arm", ["reaching", "standing", "stretch"], {
    hipHeight: 0.94, tilt: 6, head: -16, legL: [-6, 5, -10], legR: [7, 4, -2], armL: [-12, 14, 6, 8], armR: [168, 8, 174, 3] }),
  human("h06-crouch", "Crouching, alert", ["crouching", "low", "alert"], {
    hipHeight: 0.42, lean: 32, head: -26, legL: [102, 16, -8], legR: [64, 14, -68], armL: [40, 14, 56, -8], armR: [6, 16, 24, 6] }),
  quadruped("canine", "d01-stand", "Dog, standing square", ["dog", "standing", "neutral"], {
    shoulder: 0.6, hip: 0.6, length: 0.56, neck: 48, head: -8, legs: [[-10, 5, 8], [-10, 5, 8], [22, -34, 4], [22, -34, 4]], tail: [-30, 5] }),
  quadruped("canine", "d02-sit", "Dog, sitting", ["dog", "sitting", "attentive"], {
    shoulder: 0.6, hip: 0.24, length: 0.4, neck: 62, head: -6, legs: [[-6, 3, 8], [-6, 3, 8], [82, -62, 78], [82, -62, 78]], tail: [-28, -2] }),
  quadruped("canine", "d03-trot", "Dog, trotting", ["dog", "trot", "movement"], {
    shoulder: 0.61, hip: 0.6, length: 0.58, neck: 38, head: -4, legs: [[26, 14, -10], [-24, -34, -70], [-6, -52, -24], [42, -14, 14]], tail: [12, 34] }),
  quadruped("canine", "d04-down", "Dog, lying down", ["dog", "lying", "rest"], {
    shoulder: 0.25, hip: 0.19, length: 0.56, neck: 56, head: -6, legs: [[-28, 84, 88], [-28, 84, 88], [84, -80, 86], [84, -80, 86]], tail: [-20, 0] }),
  quadruped("feline", "c01-stand", "Cat, standing", ["cat", "standing", "neutral"], {
    shoulder: 0.54, hip: 0.57, length: 0.56, neck: 38, head: -6, legs: [[-8, 5, 8], [-8, 5, 8], [26, -34, 6], [26, -34, 6]], tail: [40, 78] }),
  quadruped("feline", "c02-sit", "Cat, sitting upright", ["cat", "sitting", "attentive"], {
    shoulder: 0.54, hip: 0.22, length: 0.34, neck: 66, head: -4, legs: [[-4, 2, 8], [-4, 2, 8], [84, -64, 80], [84, -64, 80]], tail: [-26, 4] }),
  quadruped("feline", "c03-stretch", "Cat, stretching", ["cat", "stretch", "play bow"], {
    shoulder: 0.23, hip: 0.56, length: 0.62, neck: 24, head: 6, legs: [[62, 84, 88], [62, 84, 88], [14, -26, 4], [14, -26, 4]], tail: [58, 88] }),
  quadruped("feline", "c04-stalk", "Cat, stalking", ["cat", "stalking", "low"], {
    shoulder: 0.4, hip: 0.42, length: 0.62, neck: 8, head: 2, legs: [[30, 6, 24], [-46, 34, 14], [62, -62, 20], [34, -74, 10]], tail: [-14, 10] }),
];

export const CAMERAS = [
  { view: "front", yaw: 0, pitch: 0 },
  { view: "three-quarter", yaw: -40, pitch: 6 },
  { view: "side", yaw: -90, pitch: 0 },
  { view: "high", yaw: -25, pitch: 42 },
  { view: "low", yaw: -25, pitch: -28 },
] as const;
