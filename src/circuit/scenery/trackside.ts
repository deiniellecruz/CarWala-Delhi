import type { Track } from '../Track';
import { board, LAYER } from './tiles';
import { frame, toWorld, type Build, type Frame, type Look } from './kit';
import { listUv, type Faces } from './live';
import { rail } from './stands';

/** What stands along the lap: the start gantry, bridges, flag panels and marshals' posts, floodlight masts, camera towers, big screens. */
const steel: Look = { c: 0x9ea4a8, rough: 0.45 }, dark: Look = { c: 0x24282d, rough: 0.5 };

/** The frame at s, `d` m to the left: a to the driver's right across the road, b on down the road. Faces looking to -b are seen by who drives up. */
export function across(track: Track, s: number, y?: number): Frame {
  const p = track.at(s);
  return frame(p.x, y ?? p.y, p.z, -p.dz, p.dx, true);
}

/** The gantry past the line with five pairs of red lamps (0..4) and one amber row (5). */
export function startGantry(B: Build, F: Faces, track: Track, s: number) {
  const f = across(track, s), l = track.wall(s, 1) + 0.9, r = track.wall(s, -1) + 0.25;
  B.at(f);
  for (const [a, w] of [[-l, 0.35], [r, 0.2]] as const) {
    for (const b of [-0.5, 0.5]) B.bar([a, -0.6, b], [a, 8.6, b], w * 0.5, steel);
    for (let i = 0; i < 6; i++) B.bar([a, i * 1.4, i % 2 ? -0.5 : 0.5], [a, (i + 1) * 1.4, i % 2 ? 0.5 : -0.5], 0.05, steel);
  }
  for (const y of [7, 8.6]) for (const b of [-0.5, 0.5]) B.bar([-l, y, b], [r, y, b], 0.1, steel);
  const n = 12, w = (l + r) / n;
  for (let i = 0; i < n; i++) for (const b of [-0.5, 0.5]) B.bar([-l + i * w, i % 2 ? 7 : 8.6, b], [-l + (i + 1) * w, i % 2 ? 8.6 : 7, b], 0.05, steel);
  // Boards over it, both ways.
  for (const [b, q] of [[-0.62, -1], [0.62, 1]] as const) for (let i = 0; i < 2; i++) {
    const k = board(0), a = -l + 1 + (i * (l + r - 2)) / 2, e = a + (l + r - 2) / 2 - 0.3;
    const c: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]] = q < 0 ? [[e, 8.75, b], [a, 8.75, b], [a, 10.3, b], [e, 10.3, b]] : [[a, 8.75, b], [e, 8.75, b], [e, 10.3, b], [a, 10.3, b]];
    B.quad(...c, [0, 0, q], { l: k.l, rough: 0.5, g: 0.3 }, k.uv);
  }
  // The lamps: five black boxes over the middle of the road.
  for (let i = 0; i < 5; i++) {
    const a = (i - 2) * 1.35;
    B.box(a - 0.5, a + 0.5, 4.9, 7, -0.75, -0.4, dark, '');
    for (let k = 0; k < 2; k++) F.add(f, a - 0.36, 5.98 - k * 0.92, -0.78, 0.72, 0.72, [0, 0, 1, 1], i);
    F.add(f, a - 0.36, 6.72, -0.78, 0.72, 0.16, [0.3, 0.3, 0.7, 0.7], 5);
  }
}
type Quad4 = [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];

/** A bridge with boards on both faces. */
export function bridge(B: Build, C: Build, track: Track, s: number, brand: number, ground: (x: number, z: number) => number) {
  const f = across(track, s), l = track.wall(s, 1) + 2.2, r = track.wall(s, -1) + 2.2, h = 6.4;
  B.at(f);
  for (const a of [-l, r]) {
    const [x, z] = toWorld(f, a, 0), y = ground(x, z) - f.y - 0.5;
    B.box(a - 0.5, a + 0.5, y, h + 0.2, -1.4, 1.4, { c: 0xc9c5ba, l: LAYER.concrete, su: 6 }, 'yY');
    // Stairs up its outer side.
    const o = a < 0 ? -1 : 1;
    for (let i = 0; i < 8; i++) B.box(a + o * (0.6 + i * 0.75) - 0.38, a + o * (0.6 + i * 0.75) + 0.38, h - 0.15 - (i * (h - y)) / 8, h - (i * (h - y)) / 8, -1.1, 1.1, steel, '');
  }
  B.box(-l, r, h, h + 0.35, -1.5, 1.5, { c: 0xb9bcbd, l: LAYER.cladding, su: 6, rough: 0.5 }, '');
  rail(C, f, -l, r, h + 0.35, -1.45, 1.2);
  rail(C, f, -l, r, h + 0.35, 1.45, 1.2);
  B.at(f);
  const w = l + r, n = Math.max(1, Math.floor(w / 12));
  for (let i = 0; i < n; i++) for (const q of [-1, 1]) {
    const k = board(brand + i), a = -l + (w * (i + 0.5)) / n, b = q * 1.56, hw = 5.4;
    const c: Quad4 = q < 0 ? [[a + hw, h + 0.1, b], [a - hw, h + 0.1, b], [a - hw, h + 1.5, b], [a + hw, h + 1.5, b]] : [[a - hw, h + 0.1, b], [a + hw, h + 0.1, b], [a + hw, h + 1.5, b], [a - hw, h + 1.5, b]];
    B.quad(...c, [0, 0, q], { l: k.l, rough: 0.5, g: 0.3 }, k.uv);
  }
}

export interface Post { s: number; side: 1 | -1; lamp: number; x: number; y: number; z: number; yaw: number }
/** Marshals' posts round the lap, each with a light panel turned to the traffic (lamps from 8 on). */
export function posts(pick: (x: number, z: number) => Build, F: Faces, track: Track, ground: (x: number, z: number) => number, n = 20): Post[] {
  const out: Post[] = [];
  for (let i = 0; i < n; i++) {
    const s = track.wrap(150 + (i * track.length) / n), pit = s > track.pit.enter - 40 || s < track.pit.exit + 40;
    // The outside of the next bend, or the side with more room.
    const side: 1 | -1 = pit ? 1 : track.wall(s, 1) < track.wall(s, -1) ? 1 : -1, d = side * (track.wall(s, side) + 1.6), f = across(track, s), [x, z] = toWorld(f, -d, 0), y = ground(x, z) - f.y, B = pick(x, z);
    B.at(f);
    B.box(-d - 1.1, -d + 1.1, y - 0.3, y + 0.55, -1, 1, { c: 0xc9c5ba, l: LAYER.concrete, su: 5 }, 'y');
    for (const [a, b] of [[-1, -0.9], [1, -0.9], [-1, 0.9], [1, 0.9]]) B.bar([-d + a, y + 0.5, b], [-d + a, y + 3, b], 0.04, steel);
    B.box(-d - 1.2, -d + 1.2, y + 3, y + 3.1, -1.1, 1.1, { c: 0xe8641c, rough: 0.6 }, '');
    B.bar([-d, y + 3, -1.2], [-d, y + 4.1, -1.2], 0.07, dark);
    B.box(-d - 0.85, -d + 0.85, y + 4, y + 5.2, -1.3, -1.12, dark, '');
    F.add(f, -d - 0.78, y + 4.06, -1.34, 1.56, 1.08, [0, 0, 1, 1], 8 + i);
    out.push({ s, side, lamp: 8 + i, x, y: f.y + y + 0.55, z, yaw: Math.atan2(-f.bx, -f.bz) });
  }
  return out;
}

/** Floodlight masts outside the barriers. */
export function masts(B: (x: number, z: number) => Build, track: Track, ground: (x: number, z: number) => number, clear: (x: number, z: number, r: number) => boolean) {
  const out: { x: number; y: number; z: number }[] = [];
  let side: 1 | -1 = 1;
  for (let s = 130; s < track.length - 420; s += 92) {
    let at: [number, number] | null = null;
    for (const sd of [side, -side] as (1 | -1)[]) for (const more of [4, 8, 14]) {
      const f = across(track, s), d = sd * (track.wall(s, sd) + more), [x, z] = toWorld(f, -d, 0), q = track.locate(x, z);
      if (Math.abs(q.d) < track.wall(q.s, q.d > 0 ? 1 : -1) + 2 || !clear(x, z, 3)) continue;
      at = [x, z];
      side = -sd as 1 | -1;
      break;
    }
    if (!at) continue;
    const [x, z] = at, q = track.at(track.locate(x, z).s), l = Math.hypot(q.x - x, q.z - z), b = B(x, z), y = ground(x, z);
    // b to the road.
    b.at({ x, y, z, ax: (q.z - z) / l, az: -(q.x - x) / l, bx: (q.x - x) / l, bz: (q.z - z) / l });
    const H = 27;
    b.box(-0.6, 0.6, -0.6, 0.5, -0.6, 0.6, { c: 0xb9b5aa, l: LAYER.concrete, su: 5 }, 'y');
    b.bar([0, 0.4, 0], [0, 9, 0], 0.21, steel);
    b.bar([0, 9, 0], [0, 18, 0], 0.16, steel);
    b.bar([0, 18, 0], [0, H, 0], 0.11, steel);
    for (const h of [0, 1.1]) {
      b.box(-2.6, 2.6, H - 0.3 + h, H - 0.15 + h, 0.1, 0.25, dark, '');
      for (let i = 0; i < 5; i++) {
        const a = -2.2 + i * 1.1, y0 = H - 0.25 + h;
        b.box(a - 0.42, a + 0.42, y0, y0 + 0.7, 0.1, 0.42, dark, 'B');
        b.quad([a - 0.38, y0 + 0.04, 0.44], [a + 0.38, y0 + 0.04, 0.44], [a + 0.38, y0 + 0.66, 0.62], [a - 0.38, y0 + 0.66, 0.62], [0, -0.4, 1], { c: 0xfdfbf2, g: 1, rough: 0.2, dry: true });
      }
    }
    out.push({ x: x + b.f.bx * 0.5, y: y + H + 0.6, z: z + b.f.bz * 0.5 });
  }
  return out;
}

/** A big screen on legs, its picture the race's list. `f`: a across, looking to -b. */
export function bigScreen(B: Build, F: Faces, f: Frame, y: number, w = 12) {
  const h = w / 2;
  B.at(f);
  B.box(-w / 2 - 0.4, w / 2 + 0.4, y - 0.4, y + h + 0.4, 0.05, 0.9, dark, '');
  if (y > 2) for (const a of [-w * 0.32, w * 0.32]) {
    B.box(a - 0.25, a + 0.25, -1, y - 0.3, 0.3, 0.75, steel, 'yY');
    B.bar([a, 0, 3], [a, y + h * 0.35, 0.9], 0.1, steel);
  }
  F.add(f, -w / 2, y, 0, w, h, listUv, 0);
  const s = board(Math.round(Math.abs(f.x + f.z)));
  B.quad([-w * 0.44, y + h * 0.42, 0.93], [w * 0.44, y + h * 0.42, 0.93], [w * 0.44, y + h * 0.42 + w * 0.11, 0.93], [-w * 0.44, y + h * 0.42 + w * 0.11, 0.93], [0, 0, 1], { l: s.l, g: 0.25, rough: 0.5 }, s.uv);
}

/** A scaffold tower with a camera on top. */
export function cameraTower(B: Build, x: number, y: number, z: number, h: number) {
  B.at({ x, y, z, ax: 1, az: 0, bx: 0, bz: 1 });
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B.bar([a, -0.5, b], [a, h, b], 0.05, steel);
  for (let q = 0; q < h - 1; q += 2) for (const [a0, b0, a1, b1] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) {
    B.bar([a0, q, b0], [a1, q + 2, b1], 0.03, steel);
    B.bar([a0, q + 2, b0], [a1, q + 2, b1], 0.03, steel);
  }
  B.box(-1.2, 1.2, h - 0.1, h, -1.2, 1.2, { c: 0x6e6250 }, '');
  B.box(-1.2, 1.2, h, h + 0.9, -1.22, -1.18, { c: 0x1f3f7a }, 'y');
  B.box(-0.2, 0.2, h + 1.2, h + 1.6, -0.5, 0.5, dark, '');
  B.bar([0, h, 0], [0, h + 1.2, 0], 0.06, dark);
}
