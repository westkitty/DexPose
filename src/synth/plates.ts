/** Original 2D plates for the expression, costume and style slots. */
import { quantise } from "./render.ts";

type RGB = readonly [number, number, number];
type Shape = (x: number, y: number) => boolean;
type Ink = RGB | ((x: number, y: number) => RGB | null);

const PAPER: RGB = [236, 235, 230], LINE: RGB = [38, 43, 46];

/** Paints in a 0..100 square with 3x3 supersampling. Later layers cover earlier ones. */
export function paint(layers: ReadonlyArray<readonly [Shape, Ink]>, size = 400): { rgb: Uint8Array; size: number } {
  const rgb = new Uint8Array(size * size * 3);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const sum = [0, 0, 0];
    for (let s = 0; s < 9; s++) {
      const x = ((i + ((s % 3) + 0.5) / 3) / size) * 100, y = ((j + (Math.floor(s / 3) + 0.5) / 3) / size) * 100;
      let c: RGB = PAPER;
      for (const [shape, ink] of layers) if (shape(x, y)) c = (typeof ink === "function" ? ink(x, y) : ink) ?? c;
      for (let k = 0; k < 3; k++) sum[k]! += c[k]!;
    }
    for (let k = 0; k < 3; k++) rgb[(j * size + i) * 3 + k] = quantise(sum[k]! / 9);
  }
  return { rgb, size };
}

const ellipse = (cx: number, cy: number, rx: number, ry: number): Shape => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const poly = (...p: Array<readonly [number, number]>): Shape => (x, y) => {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]!, [xj, yj] = p[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const stroke = (w: number, ...p: Array<readonly [number, number]>): Shape => (x, y) => {
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1]!, [bx, by] = p[i]!;
    const dx = bx - ax, dy = by - ay;
    const h = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(x - ax - dx * h, y - ay - dy * h) <= w) return true;
  }
  return false;
};
const curve = (w: number, x0: number, x1: number, y: number, bend: number): Shape =>
  stroke(w, ...Array.from({ length: 17 }, (_, i) => { const t = i / 16; return [x0 + (x1 - x0) * t, y + bend * 4 * t * (1 - t)] as const; }));
const closed = (w: number, ...p: Array<readonly [number, number]>): Shape => stroke(w, ...p, p[0]!);
const garment = (fill: RGB, ...p: Array<readonly [number, number]>) => [[poly(...p), fill], [closed(0.55, ...p), LINE]] as const;

interface Face { brow: [number, number]; eye: number; mouth: Array<readonly [Shape, Ink]> }
const dark: RGB = [92, 44, 40];
const FACES: Record<string, Face> = {
  neutral: { brow: [0, 0], eye: 4.4, mouth: [[curve(0.8, 42, 58, 73, 0), LINE]] },
  joy: { brow: [-1, -1], eye: 3.4, mouth: [[(x, y) => ellipse(50, 70, 12, 9)(x, y) && y > 70, dark], [stroke(0.8, [38, 70], [62, 70]), LINE]] },
  surprise: { brow: [-5, -5], eye: 6, mouth: [[ellipse(50, 74, 5, 6.5), dark]] },
  worry: { brow: [-4, 2], eye: 4.6, mouth: [[curve(0.8, 42, 58, 75, -3), LINE]] },
  anger: { brow: [5, -2], eye: 3.6, mouth: [[curve(0.9, 41, 59, 76, -4), LINE]] },
};

function face(f: Face) {
  const layers: Array<readonly [Shape, Ink]> = [
    [poly([42, 82], [58, 82], [60, 100], [40, 100]), [176, 176, 170]],
    [ellipse(50, 50, 30.8, 38.8), LINE], [ellipse(50, 50, 30, 38), [206, 206, 200]],
    [stroke(0.6, [50, 54], [47.5, 62], [51, 62.5]), LINE],
  ];
  for (const s of [-1, 1]) {
    layers.push([ellipse(50 + s * 12, 48, 6.4, f.eye), LINE], [ellipse(50 + s * 12, 48, 5.7, f.eye - 0.7), [250, 250, 246]],
      [ellipse(50 + s * 12, 48, 2.5, Math.min(2.8, f.eye - 0.9)), LINE],
      [stroke(1, [50 + s * 5.5, 38 + f.brow[0]], [50 + s * 19, 38 + f.brow[1]]), LINE]);
  }
  return [...layers, ...f.mouth];
}

const TEAL: RGB = [62, 116, 116], OCHRE: RGB = [206, 156, 72], NAVY: RGB = [54, 68, 92], RUST: RGB = [172, 84, 52], CREAM: RGB = [222, 212, 188];
const COSTUMES = {
  courier: [
    ...garment(NAVY, [38, 52], [62, 52], [64, 94], [53, 94], [50, 62], [47, 94], [36, 94]),
    ...garment(TEAL, [36, 10], [64, 10], [80, 44], [72, 48], [65, 32], [65, 56], [35, 56], [35, 32], [28, 48], [20, 44]),
    ...garment(CREAM, [43, 8], [57, 8], [50, 22]),
    [stroke(1.5, [37, 14], [66, 52]), OCHRE], [stroke(0.4, [50, 22], [50, 56]), LINE],
  ],
  cloak: [
    ...garment(RUST, [42, 14], [58, 14], [72, 34], [84, 92], [16, 92], [28, 34]),
    ...garment([134, 62, 40], [50, 5], [62, 16], [59, 30], [41, 30], [38, 16]),
    [ellipse(50, 20, 6.5, 7.5), LINE], [stroke(0.4, [50, 30], [50, 92]), LINE], [ellipse(50, 33, 2, 2), OCHRE],
  ],
  workwear: [
    ...garment(CREAM, [36, 12], [64, 12], [78, 40], [70, 44], [64, 30], [64, 50], [36, 50], [36, 30], [30, 44], [22, 40]),
    ...garment(NAVY, [40, 26], [60, 26], [65, 52], [66, 94], [54, 94], [50, 64], [46, 94], [34, 94], [35, 52]),
    [stroke(1.3, [41, 27], [39, 12]), NAVY], [stroke(1.3, [59, 27], [61, 12]), NAVY],
    ...garment([80, 96, 122], [44, 34], [56, 34], [56, 44], [44, 44]),
  ],
  harness: [
    ...garment(OCHRE, [22, 38], [44, 32], [74, 34], [78, 50], [70, 66], [42, 68], [26, 60]),
    ...garment(TEAL, [36, 40], [60, 39], [62, 55], [38, 57]),
    [stroke(1.6, [28, 60], [30, 78], [44, 80], [48, 67]), NAVY], [stroke(1.6, [62, 67], [64, 80], [74, 76], [73, 62]), NAVY],
    [stroke(1.1, [46, 32], [52, 24], [60, 32]), LINE],
  ],
} satisfies Record<string, ReadonlyArray<readonly [Shape, Ink]>>;

/** One sphere and one block, drawn four ways, so only the rendering differs. */
function style(kind: "flat" | "soft" | "hatch" | "halftone"): Array<readonly [Shape, Ink]> {
  const shade = (v: number, base: RGB) => (x: number, y: number): RGB => {
    const mix = (k: number): RGB => [base[0] * k, base[1] * k, base[2] * k];
    if (kind === "flat") return mix(v > 0.45 ? 1 : 0.72);
    if (kind === "soft") return mix(0.45 + 0.65 * v);
    if (kind === "hatch") {
      const on = (a: number, gap: number) => ((a % gap) + gap) % gap < 0.7;
      return (v < 0.75 && on(x + y, 3.2)) || (v < 0.45 && on(x - y, 3.2)) || (v < 0.2 && on(x, 2.4)) ? LINE : PAPER;
    }
    const u = (x + y) / 3.4, w = (x - y) / 3.4;
    return Math.hypot(u - Math.round(u), w - Math.round(w)) < 0.68 * (1 - v) ? mix(0.6) : mix(1.05);
  };
  const ball = (x: number, y: number): RGB => {
    const nx = (x - 36) / 24, ny = (y - 42) / 24, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    return shade(Math.max(0, Math.min(1, -nx * 0.5 - ny * 0.6 + nz * 0.62)), [206, 122, 84])(x, y);
  };
  const outline = kind === "soft" ? 0 : 0.6;
  const front = [[52, 52], [80, 52], [80, 86], [52, 86]] as const, top = [[52, 52], [62, 42], [90, 42], [80, 52]] as const, side = [[80, 52], [90, 42], [90, 76], [80, 86]] as const;
  const base: RGB = [98, 148, 152];
  const layers: Array<readonly [Shape, Ink]> = [
    [poly([0, 72], [100, 72], [100, 100], [0, 100]), kind === "hatch" ? PAPER : [218, 214, 202]],
    [ellipse(44, 68, 26, 4), shade(0.15, [190, 184, 170])],
    [ellipse(36, 42, 24 + outline, 24 + outline), kind === "soft" ? ball : LINE], [ellipse(36, 42, 24, 24), ball],
    [poly(...front), shade(0.62, base)], [poly(...top), shade(1, base)], [poly(...side), shade(0.18, base)],
  ];
  if (outline) for (const f of [front, top, side]) layers.push([closed(outline, ...f), LINE]);
  return layers;
}

export interface Plate { id: string; title: string; role: "expression" | "costume" | "style"; anatomy: "human" | "canine" | "not-applicable"; tags: string[]; layers: ReadonlyArray<readonly [Shape, Ink]> }

export const PLATES: readonly Plate[] = [
  ...([["neutral", "Neutral"], ["joy", "Open smile"], ["surprise", "Surprise"], ["worry", "Worry"], ["anger", "Anger"]] as const)
    .map(([id, title]) => ({ id: `expression-${id}`, title, role: "expression" as const, anatomy: "human" as const, tags: ["face", id], layers: face(FACES[id]!) })),
  { id: "costume-courier", title: "Courier jacket and trousers", role: "costume", anatomy: "human", tags: ["jacket", "trousers", "strap"], layers: COSTUMES.courier },
  { id: "costume-cloak", title: "Hooded travel cloak", role: "costume", anatomy: "human", tags: ["cloak", "hood", "travel"], layers: COSTUMES.cloak },
  { id: "costume-workwear", title: "Work shirt and overalls", role: "costume", anatomy: "human", tags: ["overalls", "shirt", "work"], layers: COSTUMES.workwear },
  { id: "costume-harness", title: "Dog service harness", role: "costume", anatomy: "canine", tags: ["dog", "harness", "vest"], layers: COSTUMES.harness },
  ...([["flat", "Flat two-tone"], ["soft", "Soft gradient"], ["hatch", "Ink hatching"], ["halftone", "Halftone print"]] as const)
    .map(([id, title]) => ({ id: `style-${id}`, title, role: "style" as const, anatomy: "not-applicable" as const, tags: ["rendering", id], layers: style(id) })),
];
