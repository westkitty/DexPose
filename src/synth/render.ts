/** Render a mannequin and its depth map in one pass, so the pair always matches exactly. */
import type { Bone, Figure } from "./figures.ts";

export interface Camera { yaw: number; pitch: number }
export interface Render { color: Uint8Array; depth: Uint8Array }

export type V3 = [number, number, number];
interface Prim { ax: number; ay: number; az: number; bx: number; by: number; bz: number; ll: number; ra: number; rb: number; tint: number }

const PAPER: V3 = [236, 235, 230];
const INK: V3 = [38, 43, 46];
/** Left limbs lean blue and right limbs lean rust, so crossed limbs stay readable. */
export const TINTS: readonly V3[] = [[186, 187, 182], [142, 170, 190], [206, 160, 134]];
const BANDS = [0.5, 0.68, 0.84, 1, 1.12];

function toCamera(p: readonly [number, number, number], cam: Camera): V3 {
  const y = (cam.yaw * Math.PI) / 180, t = (cam.pitch * Math.PI) / 180;
  const x1 = p[0] * Math.cos(y) - p[2] * Math.sin(y) * -1;
  const z1 = p[0] * -Math.sin(y) + p[2] * Math.cos(y);
  return [x1, p[1] * Math.cos(t) - z1 * Math.sin(t), p[1] * Math.sin(t) + z1 * Math.cos(t)];
}

function project(bones: readonly Bone[], cam: Camera): Prim[] {
  return bones.map((bone) => {
    const a = toCamera(bone.a, cam), b = toCamera(bone.b, cam);
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    return { ax: a[0], ay: a[1], az: a[2], bx: d[0], by: d[1], bz: d[2], ll: d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1e-9,
      ra: bone.ra, rb: bone.rb, tint: bone.side === "centre" ? 0 : bone.side === "left" ? 1 : 2 };
  });
}

/** Steps of four keep files small. White must clamp to 255 and not wrap to 0. */
export const quantise = (value: number): number => Math.min(255, Math.round(value / 4) * 4);

const BLEND = 0.022;
let nearest = 0;

function field(prims: readonly Prim[], x: number, y: number, z: number): number {
  let result = 1e9, best = 1e9;
  for (let i = 0; i < prims.length; i++) {
    const p = prims[i]!;
    const px = x - p.ax, py = y - p.ay, pz = z - p.az;
    let h = (px * p.bx + py * p.by + pz * p.bz) / p.ll;
    h = h < 0 ? 0 : h > 1 ? 1 : h;
    const dx = px - p.bx * h, dy = py - p.by * h, dz = pz - p.bz * h;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - (p.ra + (p.rb - p.ra) * h);
    if (d < best) { best = d; nearest = p.tint; }
    const k = Math.max(BLEND - Math.abs(result - d), 0) / BLEND;
    result = Math.min(result, d) - k * k * BLEND * 0.25;
  }
  return result;
}

export function renderFigure(figure: Figure, cam: Camera, width: number, height: number, samples = 2, tints: readonly V3[] = TINTS): Render {
  const prims = project(figure.bones, cam);
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const p of prims) {
    for (const [x, y, z, r] of [[p.ax, p.ay, p.az, p.ra], [p.ax + p.bx, p.ay + p.by, p.az + p.bz, p.rb]] as const) {
      x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r);
      y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r);
      z0 = Math.min(z0, z - r); z1 = Math.max(z1, z + r);
    }
  }
  const W = width * samples, H = height * samples;
  const unit = Math.max((x1 - x0) / (W * 0.84), (y1 - y0) / (H * 0.88));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const zs = new Float32Array(W * H).fill(-1e9);
  const tint = new Uint8Array(W * H);
  const light = new Float32Array(W * H);
  const L: V3 = [-0.46, 0.68, 0.57];
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const x = cx + (i + 0.5 - W / 2) * unit, y = cy - (j + 0.5 - H / 2) * unit;
      let z = z1 + 0.01, hit = false;
      for (let step = 0; step < 90 && z > z0 - 0.05; step++) {
        const d = field(prims, x, y, z);
        if (d < 0.0009) { hit = true; break; }
        z -= d * 0.92;
      }
      if (!hit) continue;
      const at = j * W + i, e = 0.0015;
      field(prims, x, y, z);
      tint[at] = nearest;
      zs[at] = z;
      const nx = field(prims, x + e, y, z) - field(prims, x - e, y, z);
      const ny = field(prims, x, y + e, z) - field(prims, x, y - e, z);
      const nz = field(prims, x, y, z + e) - field(prims, x, y, z - e);
      const n = Math.hypot(nx, ny, nz) || 1;
      light[at] = (nx * L[0] + ny * L[1] + nz * L[2]) / n;
    }
  }
  const color = new Uint8Array(width * height * 3), depth = new Uint8Array(width * height * 3);
  const span = z1 - z0 || 1;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let r = 0, g = 0, b = 0, zSum = 0, hits = 0;
      for (let sj = 0; sj < samples; sj++) {
        for (let si = 0; si < samples; si++) {
          const x = i * samples + si, y = j * samples + sj, at = y * W + x;
          const z = zs[at]!;
          let c: V3 = PAPER;
          const edge = [x > 0 ? at - 1 : at, x < W - 1 ? at + 1 : at, y > 0 ? at - W : at, y < H - 1 ? at + W : at];
          if (z > -1e8) {
            hits++; zSum += z;
            const v = light[at]!;
            const band = BANDS[v < -0.15 ? 0 : v < 0.2 ? 1 : v < 0.55 ? 2 : v < 0.88 ? 3 : 4]!;
            const t = tints[tint[at]!]!;
            c = [Math.min(255, t[0] * band), Math.min(255, t[1] * band), Math.min(255, t[2] * band)];
            if (edge.some((n) => z - zs[n]! > 0.035)) c = INK;
          } else if (edge.some((n) => zs[n]! > -1e8)) c = INK;
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const at = (j * width + i) * 3, n = samples * samples;
      color[at] = quantise(r / n); color[at + 1] = quantise(g / n); color[at + 2] = quantise(b / n);
      const shade = hits * 2 >= n ? Math.round(48 + ((zSum / hits - z0) / span) * 207) : 0;
      depth[at] = depth[at + 1] = depth[at + 2] = Math.max(0, Math.min(255, shade));
    }
  }
  return { color, depth };
}
