/**
 * Builds the people of the pits: node scripts/people/bake-crew.ts [--out FILE]
 * Their shapes are in crew/shape.ts, the skeleton that moves them in src/circuit/scenery/crew/skeleton.ts; the bare
 * heads and faces are those of the city's people (public/people.bin). Writes public/crew.bin, read by
 * src/circuit/scenery/crew/bodies.ts when a race opens.
 *
 * File: u32 header length, JSON header (padded to 4 bytes), then for each level of detail, one after another for all its
 * vertices: int16 x, y, z, 0 (steps of 1/Q m) · int8 normal · u8 four bones · u8 their shares · int8 x, y, z, 0 how far
 * a stocky man differs (steps of 1/MQ m) · the same for a woman · u8 colour (r, g, b, slot) · u16 place in the picture ·
 * u8 part, roughness, 0, 0; then uint16 indices (padded to 4). Then three pictures as WebP: shade and the two cuts of
 * the second colour (or a face's colours); direction x, y of the cloth as it hangs, with hair; the same of it bent.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { B, BONES, REST } from '../../src/circuit/scenery/crew/skeleton.ts';
import { execFileSync } from 'node:child_process';
import { clamp, image, lerp, ramp, webp, type Img, type V3 } from './geom.ts';
import { armAt, bootBones, boot, brim, cap, crease, figure, glove, gloveBones, goggles, headset, helmet, hood, dark, LEAN, legAt, neckHood, panels, sole, STOCKY, suitBones, visorEdge, VISOR_END, WOMAN, GROUND } from './crew/shape.ts';
import { mesh, type Sdf } from './sdf.ts';

const Q = 16000, MQ = 1400;
const args = process.argv.slice(2), oi = args.indexOf('--out');
const out = oi >= 0 ? args[oi + 1] : new URL('../../public/crew.bin', import.meta.url).pathname;
await MeshoptSimplifier.ready;
const t0 = performance.now(), say = (s: string) => console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${s}`);

/** What a vertex takes its colour from. */
export const SLOT = { skin: 0, cloth: 1, first: 2, second: 3, fixed: 4, hair: 5, helmet: 6, face: 7 } as const;
/** Parts only some have (0: all): the bits of `features` in bodies.ts are 1 << (part - 1). */
export const PART = { helmet: 1, open: 2, goggles: 3, headset: 4, cap: 5, man: 6, woman: 7, hair: 8, bun: 9, beard: 10 } as const;

/** What the picture's 200 of 255 stands for: the colour as it is. */
const EVEN = 200 / 255;
const W = 1024, H = 1024;
/** Charts of the picture: x, y, w, h (pixels). */
const C = { trunk: [6, 6, 556, 330], arm: [574, 6, 230, 340], leg: [6, 346, 300, 450], helmet: [318, 356, 440, 176], face: [318, 544, 128, 0], plain: [1000, 1000, 16, 16] } as const;
type Chart = keyof typeof C;
const Y0 = 1.545, Y1 = 0.845, A0 = -0.09, A1 = 0.6, L0 = -0.07, L1 = 0.835, H1 = 1.8, H2 = 1.485, TAU = Math.PI * 2;

interface Soup { p: number[]; n: number[]; uv: number[]; b: [number, number][][]; m1: number[]; m2: number[]; c: number[]; slot: number[]; part: number[]; rough: number[]; t: number[] }
const soup = (): Soup => ({ p: [], n: [], uv: [], b: [], m1: [], m2: [], c: [], slot: [], part: [], rough: [], t: [] });
const lods = [soup(), soup(), soup()];

const grad = (f: Sdf, x: number, y: number, z: number, e = 0.002): V3 => {
  const a = f(x + e, y, z) - f(x - e, y, z), b = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e), l = Math.hypot(a, b, c) || 1;
  return [a / l, b / l, c / l];
};
/** How far along n from p another figure's surface is. */
const shift = (f: Sdf, p: V3, n: V3, most: number) => {
  let d = 0;
  for (let i = 0; i < 14; i++) {
    const v = f(p[0] + n[0] * d, p[1] + n[1] * d, p[2] + n[2] * d);
    d = clamp(d - v * 0.8, -most, most);
  }
  return d;
};

interface Skin {
  f: Sdf; lo: V3; hi: V3; h: number; tris: [number, number, number]; part?: number; mirror?: boolean;
  bones: (x: number, y: number, z: number) => [number, number][];
  /** Colour, slot and roughness from the place and the way it faces. */
  look: (x: number, y: number, z: number, n: V3) => [r: number, g: number, b: number, slot: number, rough: number];
  chart?: (x: number, y: number, z: number, n: V3) => Chart;
  other?: [Sdf, Sdf];
  keepLook?: number;
}
/** Place in the picture of a point of chart c, u not yet wrapped. */
const place = (c: Chart, x: number, y: number, z: number): [number, number] => {
  const X = Math.abs(x);
  if (c === 'trunk') return [(((Math.atan2(x, z) / TAU + 0.25) % 1) + 1) % 1, (Y0 - y) / (Y0 - Y1)];
  if (c === 'arm') { const [a, q, b] = armAt(X, y, z); return [Math.atan2(b, q) / TAU + 0.5, (a - A0) / (A1 - A0)]; }
  if (c === 'leg') { const [a, q, b] = legAt(X, y, z); return [Math.atan2(b, q) / TAU + 0.5, (a - L0) / (L1 - L0)]; }
  if (c === 'helmet') return [Math.atan2(x, z) / TAU + 0.5, (H1 - y) / (H1 - H2)];
  return [0.5, 0.5];
};
const PAD = 0.04;
const inPicture = (c: Chart, u: number, v: number): [number, number] => { const [x, y, w, h] = C[c], round = c === 'plain' ? 0 : PAD; return [(x + ((clamp(u, -PAD, 1 + PAD) + round) / (1 + 2 * round)) * w) / W, (y + clamp(v) * h) / H]; };

function skin(s: Skin) {
  const m = mesh(s.f, s.lo, s.hi, s.h), nv = m.p.length / 3, P = Float32Array.from(m.p), T = Uint32Array.from(m.t), N = new Float32Array(nv * 3), attr = new Float32Array(nv * 7), bones: [number, number][][] = [];
  for (let i = 0; i < nv; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], n = grad(s.f, x, y, z, s.h * 0.4), b = s.bones(x, y, z), k = s.look(x, y, z, n);
    N.set(n, i * 3);
    bones.push(b);
    // (Where a joint bends the mesh stays finer: how much of the half-way bones is in it counts as shape.)
    const half = b.reduce((a, [q, w]) => a + ((q >= B.armH && q < B.arm) || (q >= B.elbowH && q < B.fore) || (q >= B.thighH && q < B.thigh) || (q >= B.kneeH && q < B.shin) ? w : 0), 0);
    attr.set([n[0], n[1], n[2], half, k[0] * 0.5 + k[3], k[1], k[2]], i * 7);
  }
  s.tris.forEach((want, l) => {
    if (!want) return;
    const k = 1, [t] = MeshoptSimplifier.simplifyWithAttributes(T, P, 3, attr, 7, [0.012 * k, 0.012 * k, 0.012 * k, l ? 0.02 : 0.035, s.keepLook ?? 0.02, s.keepLook ?? 0.02, s.keepLook ?? 0.02], null, want * 3, 1, []);
    const o = lods[l], id = new Map<string, number>();
    for (let q = 0; q < t.length; q += 3) {
      const cx = (P[t[q] * 3] + P[t[q + 1] * 3] + P[t[q + 2] * 3]) / 3, cy = (P[t[q] * 3 + 1] + P[t[q + 1] * 3 + 1] + P[t[q + 2] * 3 + 1]) / 3, cz = (P[t[q] * 3 + 2] + P[t[q + 1] * 3 + 2] + P[t[q + 2] * 3 + 2]) / 3;
      const n: V3 = [0, 1, 2].map((c) => (N[t[q] * 3 + c] + N[t[q + 1] * 3 + c] + N[t[q + 2] * 3 + c]) / 3) as V3, c = s.chart?.(cx, cy, cz, n) ?? 'plain', [mu] = place(c, cx, cy, cz);
      // One colour a triangle where slots meet, so that edges between them are clean.
      const look = s.look(cx, cy, cz, n);
      for (let k2 = 0; k2 < 3; k2++) {
        const i = t[q + k2], x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], [u0, v] = place(c, x, y, z), u = u0 - Math.round(u0 - mu), key = `${i}/${c}/${Math.round(u - u0)}/${look[3]}/${look[0].toFixed(2)}`;
        let j = id.get(key);
        if (j === undefined) {
          j = o.p.length / 3;
          id.set(key, j);
          const nn: V3 = [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], wide = s.other ? grad(s.f, x, y, z, 0.03) : nn, own = s.look(x, y, z, nn), col = own[3] === look[3] && Math.abs(own[0] - look[0]) < 0.12 ? own : look;
          o.p.push(x, y, z);
          o.n.push(...nn);
          o.uv.push(...inPicture(c, u, v));
          o.b.push(bones[i]);
          for (const [m1, f] of [[o.m1, s.other?.[0]], [o.m2, s.other?.[1]]] as const) { const d = f ? shift(f, [x, y, z], wide, 0.085) : 0; m1.push(wide[0] * d, wide[1] * d, wide[2] * d); }
          o.c.push(col[0], col[1], col[2]);
          o.slot.push(look[3]);
          o.rough.push(look[4]);
          o.part.push(s.part ?? 0);
        }
        o.t.push(j);
      }
    }
    if (l === 0) say(`${s.part ?? 0}: ${nv} points, ${t.length / 3} triangles`);
  });
}
const mirrorBones = (f: (x: number, y: number, z: number) => [number, number][]) => (x: number, y: number, z: number) => f(Math.abs(x), y, z).map(([b, w]) => [b >= B.clav && x < 0 ? b + 1 : b, w] as [number, number]);
const both = (f: Sdf): Sdf => (x, y, z) => f(Math.abs(x), y, z);
const headBones = (): [number, number][] => [[B.head, 1]];
const neckBones = (_x: number, y: number): [number, number][] => { const t = ramp(y, 1.47, 1.52), h = ramp(y, 1.53, 1.6); return [[B.chest, 1 - t], [B.neck, t * (1 - h)], [B.head, t * h]]; };

// --- The overalls ---------------------------------------------------------------------------------------------------
const lean = figure(LEAN), stocky = figure(STOCKY), woman = figure(WOMAN);
skin({
  f: lean.suit, lo: [-0.64, 0.06, -0.21], hi: [0.64, 1.54, 0.2], h: 0.0085, tris: [3000, 900, 260], bones: suitBones, look: () => [1, 1, 1, SLOT.cloth, 0.78], other: [stocky.suit, woman.suit], keepLook: 0.006,
  // Whichever chart comes closest to the place.
  chart: (x, y, z) => {
    const X = Math.abs(x), [a, c] = armAt(X, y, z), [l] = legAt(X, y, z);
    if (a > 0.16 && c > -0.1 && y > 0.8) return 'arm';
    if (l > 0.035 && y < 0.88) return 'leg';
    let best: Chart = 'trunk', d = Infinity;
    for (const q of ['trunk', a > -0.06 && y > 1.15 ? 'arm' : null, l > -0.04 && y < 1 ? 'leg' : null] as const) {
      if (!q) continue;
      const [u, v] = place(q, X, y, z), s = surface(q, u, v), e = Math.hypot(s[0] - X, s[1] - y, s[2] - z);
      if (e < d) { d = e; best = q; }
    }
    return best;
  },
});
skin({ f: both(glove), lo: [-0.76, 0.85, -0.08], hi: [0.76, 1.09, 0.09], h: 0.0042, tris: [1100, 220, 40], bones: mirrorBones(gloveBones), look: () => [0.075, 0.078, 0.085, SLOT.fixed, 0.62] });
skin({ f: both(boot), lo: [-0.27, 0, -0.1], hi: [0.27, 0.19, 0.24], h: 0.0062, tris: [420, 120, 40], bones: mirrorBones(bootBones), look: () => [0.06, 0.06, 0.066, SLOT.fixed, 0.55] });
skin({ f: both(sole), lo: [-0.27, 0, -0.1], hi: [0.27, 0.07, 0.24], h: 0.0052, tris: [220, 60, 0], bones: mirrorBones(bootBones), look: () => [0.24, 0.23, 0.22, SLOT.fixed, 0.9] });
say('dressed');

// --- What is on their heads -------------------------------------------------------------------------------------------
const HEADBOX = { lo: [-0.16, 1.42, -0.18] as V3, hi: [0.16, 1.82, 0.22] as V3 };
type Look = readonly [r: number, g: number, b: number, slot: number, rough: number];
/** What the strap lies on: the hood with its opening filled. */
const strapOn: Sdf = (x, y, z) => Math.min(hood(x, y, z), Math.hypot(x / 0.087, (y - 1.632) / 0.118, (z - 0.004) / 0.106) * 0.1 - 0.1);
const PAINT: Look = [1, 1, 1, SLOT.helmet, 0.22], LINING: Look = [0.05, 0.05, 0.055, SLOT.fixed, 0.8], PEAK: Look = [0.05, 0.05, 0.055, SLOT.fixed, 0.5];
/** Where a line out from the head's axis at height y, turned a from ahead and up by e, leaves f. */
const cast = (f: Sdf, y: number, a: number, e: number): V3 => {
  const d: V3 = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
  let n = 0.01, o = 0.2;
  for (let i = 0; i < 24; i++) { const m = (n + o) / 2; if (f(d[0] * m, y + d[1] * m, 0.006 + d[2] * m) < 0) n = m; else o = m; }
  return [d[0] * n, y + d[1] * n, 0.006 + d[2] * n];
};
/**
 * A sheet laid out by hand, rows down and columns to the left ear (side 1) or its mirror image: helmets stay round and
 * their edges whole however few triangles they have. `f` or `n` say which way it faces.
 */
const sheet = (S: Soup, part: number, bones: (x: number, y: number, z: number) => [number, number][], side: number, cols: number[], rows: number, at: (a: number, t: number) => V3, look: Look, f: Sdf | V3) => {
  const e = S.p.length / 3, w = cols.length, painted = look[3] === SLOT.helmet;
  for (let r = 0; r <= rows; r++) for (let c = 0; c < w; c++) {
    const p = at(cols[c], r / rows), n = typeof f === 'function' ? grad(f, ...p, 0.011) : f;
    S.p.push(p[0] * side, p[1], p[2]);
    S.n.push(n[0] * side, n[1], n[2]);
    S.uv.push(...inPicture(painted ? 'helmet' : 'plain', painted ? 0.5 + (side * cols[c]) / TAU : 0.5, painted ? place('helmet', 0, p[1], 1)[1] : 0.5));
    S.b.push(bones(...p));
    S.m1.push(0, 0, 0);
    S.m2.push(0, 0, 0);
    S.c.push(look[0], look[1], look[2]);
    S.slot.push(look[3]);
    S.rough.push(look[4]);
    S.part.push(part);
    if (r === rows || c === w - 1) continue;
    const i = e + r * w + c, q = [i, i + w, i + 1, i + 1, i + w, i + w + 1];
    for (let k = 0; k < 6; k += 3) S.t.push(q[k], q[side > 0 ? k + 1 : k + 2], q[side > 0 ? k + 2 : k + 1]);
  }
};
/** Angles from a to b in n steps. */
const fan = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));
const UP = Math.PI * 0.49995;
// The closed one. Columns over half the visor and half the back; rows over the crown, the visor, the jaw.
([[7, 7, 6, 3, 4], [4, 4, 4, 2, 2], [2, 3, 2, 1, 1]] as const).forEach(([across, back, crown, pane, jaw], l) => {
  const low = 1.497, front = fan(0, VISOR_END, across), rear = fan(VISOR_END, Math.PI, back), all = [...front, ...rear.slice(1)];
  const band = (a: number, t: number) => { const [u, v] = visorEdge(a); return cast(helmet, lerp(u, v, t), a, 0); };
  for (const side of [1, -1]) {
    const lay = (cols: number[], rows: number, at: (a: number, t: number) => V3, look: Look, f: Sdf | V3 = helmet) => sheet(lods[l], PART.helmet, headBones, side, cols, rows, at, look, f);
    lay(all, crown, (a, t) => cast(helmet, visorEdge(a)[0], a, (1 - t) * UP), PAINT);
    lay(front, pane, band, [0.02, 0.022, 0.028, SLOT.fixed, 0.08]);
    lay(rear, pane, band, PAINT);
    lay(all, jaw, (a, t) => cast(helmet, lerp(visorEdge(a)[1], low, t), a, 0), PAINT);
    if (l < 2) lay(all, 1, (a, t) => (t ? [Math.sin(a) * 0.07, 1.515, Math.cos(a) * 0.07 - 0.004] : cast(helmet, low, a, 0)), LINING, [0, -1, 0]);
  }
});
// The open one: from the brow over the crown, down behind the face's sides; ear shells, a peak, a strap under the chin.
([[6, 6, 6, 4], [3, 4, 4, 2], [2, 3, 2, 1]] as const).forEach(([across, back, crown, down], l) => {
  const S = lods[l], END = 1.42, brow = (a: number) => 1.678 - 0.012 * ramp(a, 0.9, END), low = (a: number) => 1.545 - 0.032 * ramp(a, 1.7, 2.6), front = fan(0, END, across), rear = fan(END, Math.PI, back), all = [...front, ...rear.slice(1)];
  for (const side of [1, -1]) {
    const lay = (cols: number[], rows: number, at: (a: number, t: number) => V3, look: Look, f: Sdf | V3, bones = headBones as (x: number, y: number, z: number) => [number, number][]) => sheet(S, PART.open, bones, side, cols, rows, at, look, f);
    lay(all, crown, (a, t) => cast(helmet, brow(a), a, (1 - t) * UP), PAINT, helmet);
    lay(rear, down, (a, t) => cast(helmet, lerp(brow(a), low(a), t), a, 0), PAINT, helmet);
    // Its thickness, in to the hood: under the brow, down the edge by the cheek, below.
    const inn = (p: V3, k = 0.8): V3 => [p[0] * k, p[1], 0.002 + (p[2] - 0.002) * k];
    lay(front, 1, (a, t) => { const p = cast(helmet, brow(a), a, 0); return t ? inn(p) : p; }, LINING, [0, -1, 0]);
    lay([0, 1], l ? 1 : 3, (a, t) => { const p = cast(helmet, lerp(brow(END), low(END), t), END, 0); return a ? p : inn(p); }, LINING, [0, 0, 1]);
    if (l < 2) lay(rear, 1, (a, t) => { const p = cast(helmet, low(a), a, 0); return t ? inn(p, 0.6) : p; }, LINING, [0, -1, 0]);
    // Ear shell.
    const seg = [10, 6, 4][l], ear: Sdf = (x, y, z) => Math.hypot((x - 0.108) / 0.028, (y - 1.606) / 0.042, (z + 0.004) / 0.037) - 1;
    lay(fan(0, TAU, seg), l ? 1 : 2, (a, t) => { const e = (1 - t) * UP; return [0.108 + 0.028 * Math.sin(e), 1.606 + 0.042 * Math.cos(a) * Math.cos(e), -0.004 + 0.037 * Math.sin(a) * Math.cos(e)]; }, [0.07, 0.07, 0.08, SLOT.fixed, 0.5], ear);
    // Peak: wide at the brow, round in front, bowed; above and below.
    const lip = (u: number, t: number, y: number): V3 => { const p = cast(helmet, 1.69, u * 0.86, 0), z = lerp(p[2] - 0.004, 0.205 - 0.042 * u * u, t); return [lerp(p[0], 0.082 * u, t), 1.69 - 0.022 * t - 0.018 * u * u + y, z]; };
    const bill = fan(0, 1, [4, 2, 1][l]);
    lay(bill, l ? 1 : 2, (u, t) => lip(u, t, 0.0025 * (1 - t)), PEAK, [0, 0.97, 0.24]);
    if (l < 2) lay(bill, 1, (u, t) => lip(u, 1 - t, -0.0025 * t), PEAK, [0, -1, 0]);
    if (!l) lay(fan(0, 1.5, 6), 1, (a, t) => { const p = cast(strapOn, 1.528 + 0.045 * ramp(a, 0.35, 1.5) - 0.017 * t, a, 0), k = 1 + 0.003 / Math.hypot(p[0], p[2]); return [p[0] * k, p[1], p[2] * k]; }, [0.42, 0.43, 0.45, SLOT.fixed, 0.8], strapOn, neckBones);
  }
});
const DARK: [number, number, number, number, number] = [0.085, 0.087, 0.095, SLOT.fixed, 0.9];
skin({ f: neckHood, lo: [-0.09, 1.44, -0.11], hi: [0.09, 1.58, 0.07], h: 0.009, tris: [90, 36, 0], part: PART.helmet, bones: neckBones, look: () => DARK });
skin({ f: hood, lo: [-0.12, 1.4, -0.13], hi: [0.12, 1.77, 0.13], h: 0.0085, tris: [300, 70, 24], part: PART.open, bones: neckBones, look: () => DARK });
skin({ f: goggles, lo: [-0.1, 1.58, 0.0], hi: [0.1, 1.68, 0.13], h: 0.0062, tris: [150, 30, 0], part: PART.goggles, bones: headBones, keepLook: 0.02, look: (x, y, _z, n) => (Math.max(Math.abs(x) - 0.056, Math.abs(y - 1.63) - 0.018) < 0 && n[2] > 0.3 ? [0.05, 0.06, 0.075, SLOT.fixed, 0.08] : [0.12, 0.12, 0.13, SLOT.fixed, 0.6]) });
skin({ f: headset, lo: [-0.14, 1.52, -0.06], hi: [0.14, 1.78, 0.15], h: 0.0048, tris: [320, 70, 0], part: PART.headset, bones: headBones, look: (x, y) => (Math.abs(x) > 0.104 && y < 1.66 ? [1, 1, 1, SLOT.first, 0.4] : [0.07, 0.072, 0.08, SLOT.fixed, 0.5]) });
skin({ f: cap, lo: [-0.12, 1.64, -0.13], hi: [0.12, 1.79, 0.13], h: 0.0062, tris: [240, 60, 24], part: PART.cap, bones: headBones, look: () => [1, 1, 1, SLOT.first, 0.8] });
skin({ f: brim, lo: [-0.1, 1.64, 0.06], hi: [0.1, 1.7, 0.2], h: 0.0045, tris: [90, 24, 8], part: PART.cap, bones: headBones, look: () => [1, 1, 1, SLOT.second, 0.8] });

// Heads and hair of the city's people.
const FACES = [0, 1, 2, 4, 5];
let faceImg: Img[] = [];
{
  const f = readFileSync(new URL('../../public/people.bin', import.meta.url)), hl = f.readUInt32LE(0), h = JSON.parse(f.subarray(4, 4 + hl).toString()) as { q: number; types: { name: string; lods: { at: number; v: number; i: number }[] }[]; faces: { step: number }; pictures: { at: number; size: number }[] }, o = 4 + hl;
  const pics = h.pictures.map(({ at, size }): Img => { const b = execFileSync('magick', ['WEBP:-', '-depth', '8', 'RGB:-'], { input: f.subarray(o + at, o + at + size), maxBuffer: 1 << 28 }); const w = Math.sqrt((b.length / 3) * 2); return { w, h: b.length / 3 / w, c: 3, d: Float32Array.from(b, (v) => v / 255) }; });
  let u0 = 9, u1 = -9, v0 = 9, v1 = -9;
  const take = (name: string, parts: { slot: number[]; part: number; out: number; hair?: boolean }[], dy: number, dz: number) => {
    const ty = h.types.find((q) => q.name === name)!;
    ty.lods.forEach(({ at, v, i }, l) => {
      const buf = f.buffer.slice(f.byteOffset + o + at, f.byteOffset + o + at + v * 24), P = new Int16Array(buf, 0, v * 4), by = new Uint8Array(buf), nb = new Int8Array(buf);
      const UV = new Uint16Array(f.buffer.slice(f.byteOffset + o + at + v * 24, f.byteOffset + o + at + v * 28)), T = new Uint16Array(f.buffer.slice(f.byteOffset + o + at + v * 28, f.byteOffset + o + at + v * 28 + i * 2));
      for (const want of parts) {
        const S = lods[l], id = new Map<number, number>();
        for (let k = 0; k < i; k += 3) {
          const ok = [0, 1, 2].every((c) => { const a = T[k + c]; return by[v * 12 + a * 4] === 2 && want.slot.includes(by[v * 16 + a * 4 + 3] % 8) && by[v * 20 + a * 4 + 3] === want.part && P[a * 4 + 1] / h.q + dy > 1.43; });
          if (!ok) continue;
          for (let c = 0; c < 3; c++) {
            const a = T[k + c];
            let j = id.get(a);
            if (j === undefined) {
              j = S.p.length / 3;
              id.set(a, j);
              const slot = by[v * 16 + a * 4 + 3] % 8, x = P[a * 4] / h.q, y = P[a * 4 + 1] / h.q + dy, z = P[a * 4 + 2] / h.q + dz, U = UV[a * 2] / 65535, Vv = UV[a * 2 + 1] / 65535;
              S.p.push(x, y, z);
              S.n.push(nb[v * 8 + a * 4] / 127, nb[v * 8 + a * 4 + 1] / 127, nb[v * 8 + a * 4 + 2] / 127);
              S.b.push(neckBones(x, y));
              S.m1.push(0, 0, 0);
              S.m2.push(0, 0, 0);
              const col = [0, 1, 2].map((q) => by[v * 16 + a * 4 + q] / 255) as V3;
              if (slot === 7) { u0 = Math.min(u0, U); u1 = Math.max(u1, U); v0 = Math.min(v0, Vv); v1 = Math.max(v1, Vv); }
              // (Everything but the face has its picture's colour put into the vertices here.)
              const px = slot === 7 ? [EVEN, EVEN, EVEN] : pick(pics[0], U, Vv);
              S.c.push(...col.map((q, n) => clamp((q * px[n]) / EVEN)));
              S.uv.push(slot === 7 ? U : -1, slot === 7 ? Vv : 0);
              S.slot.push(slot === 7 ? SLOT.face : slot === 0 ? SLOT.skin : slot === 3 ? SLOT.hair : SLOT.fixed);
              S.rough.push(by[v * 20 + a * 4 + 2] / 255);
              S.part.push(want.out);
            }
            S.t.push(j);
          }
        }
      }
    });
  };
  take('man', [{ slot: [7, 0, 6], part: 0, out: PART.man }, { slot: [3], part: 12, out: PART.hair }], 0.042, -0.05);
  take('sikh', [{ slot: [3], part: 1, out: PART.beard }], 0.042, -0.05);
  take('salwar', [{ slot: [7, 0, 6], part: 0, out: PART.woman }, { slot: [3], part: 0, out: PART.bun }, { slot: [3], part: 14, out: PART.bun }], 0.066, -0.026);
  // The faces' cells, side by side, and the heads' places moved there.
  const [fx, fy, fw] = C.face, fh = Math.round((fw * (v1 - v0) * pics[0].h) / ((u1 - u0) * pics[0].w)), g = 2;
  say(`faces ${(u1 - u0).toFixed(3)} x ${(v1 - v0).toFixed(3)}, cells ${fw} x ${fh}`);
  for (const S of lods) for (let i = 0; i < S.slot.length; i++) {
    if (S.slot[i] === SLOT.face && S.uv[i * 2] >= 0) {
      S.uv[i * 2] = (fx + g + ((S.uv[i * 2] - u0) / (u1 - u0)) * (fw - 2 * g)) / W;
      S.uv[i * 2 + 1] = (fy + g + ((S.uv[i * 2 + 1] - v0) / (v1 - v0)) * (fh - 2 * g)) / H;
    } else if (S.uv[i * 2] < 0) { const [a, b] = inPicture('plain', 0.5, 0.5); S.uv[i * 2] = a; S.uv[i * 2 + 1] = b; }
  }
  faceImg = [image(fw * FACES.length, fh, 3), image(fw * FACES.length, fh, 3)];
  faceImg.forEach((m, k) => { for (let c = 0; c < FACES.length; c++) for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) m.d.set(pick(pics[k], u0 + FACES[c] * h.faces.step + ((x + 0.5 - g) / (fw - 2 * g)) * (u1 - u0), v0 + ((y + 0.5 - g) / (fh - 2 * g)) * (v1 - v0)), (y * m.w + c * fw + x) * 3); });
}
function pick(m: Img, u: number, v: number): V3 {
  const x = clamp(u * m.w - 0.5, 0, m.w - 1.001), y = clamp(v * m.h - 0.5, 0, m.h - 1.001), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, I = Math.min(i + 1, m.w - 1), J = Math.min(j + 1, m.h - 1);
  return [0, 1, 2].map((k) => lerp(lerp(m.d[(j * m.w + i) * 3 + k], m.d[(j * m.w + I) * 3 + k], a), lerp(m.d[(J * m.w + i) * 3 + k], m.d[(J * m.w + I) * 3 + k], a), b)) as V3;
}
say('heads');

// --- The pictures ---------------------------------------------------------------------------------------------------------
const colour = image(W, H, 3), hang = image(W, H, 3, 0.5), bent = image(W, H, 3, 0.5);
for (let i = 0; i < W * H; i++) { colour.d.set([EVEN, 0, 0], i * 3); hang.d[i * 3 + 2] = 0; bent.d[i * 3 + 2] = 0; }
/** The surface at a place of a chart: found along a line out from the middle of the trunk or limb. */
function surface(c: Chart, u: number, v: number): V3 {
  let o: V3, d: V3, f: Sdf, far = 0.24;
  const D = Math.SQRT1_2, S = REST.sho, HP = REST.hip, K = REST.ankle, L = Math.hypot(K[0] - HP[0], K[1] - HP[1]), lx = (K[0] - HP[0]) / L, ly = (K[1] - HP[1]) / L;
  if (c === 'trunk') { const a = (u - 0.25) * TAU, y = lerp(Y0, Y1, v); o = [0, y, 0]; d = [Math.sin(a), 0, Math.cos(a)]; f = lean.torso; }
  else if (c === 'arm') { const a = (u - 0.5) * TAU, l = lerp(A0, A1, v); o = [S[0] + l * D, S[1] - l * D, S[2]]; d = [Math.cos(a) * D, Math.cos(a) * D, Math.sin(a)]; f = lean.arm; far = 0.09; }
  else if (c === 'leg') { const a = (u - 0.5) * TAU, l = lerp(L0, L1, v); o = [HP[0] + l * lx, HP[1] + l * ly, HP[2]]; d = [-ly * Math.cos(a), lx * Math.cos(a), Math.sin(a)]; f = lean.trouser; far = 0.13; }
  else { const a = (u - 0.5) * TAU; o = [0, lerp(H1, H2, v), 0.006]; d = [Math.sin(a), 0, Math.cos(a)]; f = helmet; far = 0.18; }
  let a = 0.012, b = far;
  if (c === 'trunk' && o[1] > 1.488) { const r = 0.066; return [o[0] + d[0] * r, o[1], o[2] - 0.016 + d[2] * r]; }
  for (let i = 0; i < 13; i++) { const m = (a + b) / 2; if (f(o[0] + d[0] * m, o[1] + d[1] * m, o[2] + d[2] * m) < 0) a = m; else b = m; }
  return [o[0] + d[0] * a, o[1] + d[1] * a, o[2] + d[2] * a];
}
for (const c of ['trunk', 'arm', 'leg'] as const) {
  const [X, Y, w, h] = C[c], P = new Float32Array(w * h * 3), h0 = new Float32Array(w * h), h1 = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = surface(c, ((x + 0.5) / w) * (1 + 2 * PAD) - PAD, (y + 0.5) / h), i = y * w + x;
    P.set(p, i * 3);
    h0[i] = crease(p[0], p[1], p[2], 0);
    h1[i] = crease(p[0], p[1], p[2], 1);
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1), y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1), iu = [y * w + x0, y * w + x1], iv = [y0 * w + x, y1 * w + x], j = ((Y + y) * W + X + x) * 3;
    const dist = (a: number, b: number) => Math.max(0.0008, Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2])), du = dist(iu[0], iu[1]), dv = dist(iv[0], iv[1]);
    for (const [m, q] of [[hang, h0], [bent, h1]] as const) {
      let a = -(q[iu[1]] - q[iu[0]]) / du, b = -(q[iv[1]] - q[iv[0]]) / dv;
      const l = Math.hypot(a, b, 1);
      a /= l;
      b /= l;
      m.d[j] = 0.5 + a * 0.5;
      m.d[j + 1] = 0.5 + b * 0.5;
    }
    // Shade: darker down in the folds and where the body shuts out the sky.
    const p: V3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], n = grad(c === 'trunk' ? lean.torso : c === 'arm' ? lean.arm : lean.trouser, ...p, 0.004), up = clamp(shift(lean.suit, p, n, 0.07), 0, 0.07);
    for (let k = 0; k < 3; k++) p[k] += n[k] * up;
    let ao = 1;
    for (const s of [0.025, 0.06, 0.12]) ao *= 1 - 0.3 * clamp(1 - lean.suit(p[0] + n[0] * s, p[1] + n[1] * s, p[2] + n[2] * s) / s);
    const [one, two] = panels(...p);
    colour.d[j] = clamp(EVEN * lerp(1, ao, 0.8) * dark(...p) * (1 + clamp(h0[i] * 42, -0.16, 0.05)));
    colour.d[j + 1] = clamp(0.5 + one / 0.024);
    colour.d[j + 2] = clamp(0.5 + two / 0.024);
  }
  say(`painted ${c}`);
}
{
  // Helmets: a band over the crown and a wedge along the sides; the visor's seal, vents over the brow and in the chin.
  const [X, Y, w, h] = C.helmet, slot = (d: number) => 1 - 0.85 * clamp(0.5 - d / 0.003);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = ((x + 0.5) / w) * (1 + 2 * PAD) - PAD, a = (u - 0.5) * TAU, Yp = lerp(H1, H2, (y + 0.5) / h), p = surface('helmet', u, (y + 0.5) / h), j = ((Y + y) * W + X + x) * 3, q = Math.abs(a), r = q - Math.max(0, q - 2.2) ** 2 / (2 * (Math.PI - 2.2)), ax = Math.abs(p[0]), [top, low] = visorEdge(q);
    const seal = Math.max(Yp - top, low - Yp, (q - VISOR_END) * 0.12) - 0.0045, brow = Math.max(Math.abs(ax - 0.036) - 0.014, Math.abs(Yp - 1.734 + (ax - 0.036) * 0.25) - 0.0035, -p[2]), chin = Math.max(ax - 0.03, Math.abs(Yp - 1.556) - 0.006, -p[2]), rear = Math.max(Math.abs(ax - 0.03) - 0.013, Math.abs(Yp - 1.668) - 0.0035, p[2]);
    colour.d[j] = EVEN * slot(Math.min(seal, brow, chin, rear));
    colour.d[j + 1] = clamp(0.5 + (0.03 - ax + (Yp < 1.7 && p[2] > 0 ? -1 : 0)) / 0.012);
    colour.d[j + 2] = clamp(0.5 + Math.min(0.028 - Math.abs(Yp - 1.62 + 0.03 * (r - 1.6)) - 0.012 * (r - 1.5), (r - 1.1) * 0.1) / 0.012);
  }
}
{
  const [X, Y] = C.face;
  faceImg.forEach((m, k) => { for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) for (let c = 0; c < 3; c++) (k ? hang : colour).d[((Y + y) * W + X + x) * 3 + c] = m.d[(y * m.w + x) * 3 + c]; });
}
say('pictures');

// --- Writing --------------------------------------------------------------------------------------------------------------------
const parts: Uint8Array[] = [];
let size = 0;
const push = (b: Uint8Array) => { const at = size, pad = (4 - (b.length % 4)) % 4; parts.push(b, new Uint8Array(pad)); size += b.length + pad; return at; };
const head = { q: Q, mq: MQ, bones: BONES, faces: { n: FACES.length, step: C.face[2] / W }, charts: Object.fromEntries(Object.entries(C).map(([k, v]) => [k, [v[0] / W, v[1] / H, v[2] / W, v[3] / H]])), pad: PAD, lods: [] as { at: number; v: number; i: number }[], pictures: [] as { at: number; size: number }[] };
const i8 = (v: number) => clamp(Math.round(v * 127), -127, 127), u8 = (v: number) => clamp(Math.round(v * 255), 0, 255);
for (const S of lods) {
  const v = S.p.length / 3, buf = new ArrayBuffer(v * 40), pos = new Int16Array(buf, 0, v * 4), nor = new Int8Array(buf, v * 8, v * 4), bo = new Uint8Array(buf, v * 12, v * 4), we = new Uint8Array(buf, v * 16, v * 4), m1 = new Int8Array(buf, v * 20, v * 4), m2 = new Int8Array(buf, v * 24, v * 4), pa = new Uint8Array(buf, v * 28, v * 4), uv = new Uint16Array(buf, v * 32, v * 2), ex = new Uint8Array(buf, v * 36, v * 4);
  for (let i = 0; i < v; i++) {
    pos.set([Math.round(S.p[i * 3] * Q), Math.round((S.p[i * 3 + 1]) * Q), Math.round(S.p[i * 3 + 2] * Q), 0], i * 4);
    nor.set([i8(S.n[i * 3]), i8(S.n[i * 3 + 1]), i8(S.n[i * 3 + 2]), 0], i * 4);
    const b = [...S.b[i]].filter(([, w]) => w > 0.01).sort((a, c) => c[1] - a[1]).slice(0, 4), sum = b.reduce((a, q) => a + q[1], 0);
    let left = 255;
    b.forEach(([k, w], c) => { const q = c === b.length - 1 ? left : Math.min(left, Math.round((w / sum) * 255)); left -= q; bo[i * 4 + c] = k; we[i * 4 + c] = q; });
    m1.set([0, 1, 2].map((c) => clamp(Math.round(S.m1[i * 3 + c] * MQ), -127, 127)), i * 4);
    m2.set([0, 1, 2].map((c) => clamp(Math.round(S.m2[i * 3 + c] * MQ), -127, 127)), i * 4);
    pa.set([u8(S.c[i * 3]), u8(S.c[i * 3 + 1]), u8(S.c[i * 3 + 2]), S.slot[i]], i * 4);
    uv.set([Math.round(S.uv[i * 2] * 65535), Math.round(S.uv[i * 2 + 1] * 65535)], i * 2);
    ex.set([S.part[i], u8(S.rough[i]), 0, 0], i * 4);
  }
  if (v > 65535) throw new Error('too many points');
  const at = push(new Uint8Array(buf));
  push(new Uint8Array(Uint16Array.from(S.t).buffer));
  head.lods.push({ at, v, i: S.t.length });
}
for (const [m, q] of [[colour, 86], [hang, 82], [bent, 78]] as const) { const b = webp(m, q); head.pictures.push({ at: push(b), size: b.length }); }
const js = new TextEncoder().encode(JSON.stringify(head)), jl = js.length + ((4 - (js.length % 4)) % 4), all = new Uint8Array(4 + jl + size);
new DataView(all.buffer).setUint32(0, jl, true);
all.fill(32, 4, 4 + jl);
all.set(js, 4);
let o = 4 + jl;
for (const b of parts) { all.set(b, o); o += b.length; }
writeFileSync(out, all);
say(`${out}: ${(all.length / 1024).toFixed(0)} KB; ${head.lods.map((l) => `${l.v} points ${l.i / 3} triangles`).join(', ')}; pictures ${head.pictures.map((p) => `${(p.size / 1024).toFixed(0)} KB`).join(' ')}; ground ${GROUND.toFixed(4)}`);
