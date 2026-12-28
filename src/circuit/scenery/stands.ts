import type { Track } from '../Track';
import { board, LAYER } from './tiles';
import { frame, type Build, type Frame, type Look, type P3 } from './kit';

/**
 * The stands. Shapes and places are from aerial and ground photos of the circuit: the main stand opposite the pits,
 * 438 m long, two tiers of red, white and green seats under one grey metal wing on white concrete, its back an open
 * frame of stairs and decks; small stands under white stretched roofs outside turn 1 and round the bowl of 10-11-12;
 * open concrete terraces at turns 3, 4, 8, 14 and before the last corner; grass banks behind.
 */

/** A row people sit or stand in, for the crowd: along the frame's `a` from a0 to a1, at (y, b), looking to -b. */
export interface Row { f: Frame; a0: number; a1: number; y: number; b: number; fill: number; shade: number; /** Rain reaches them. */ open: boolean; /** Metres each. */ gap: number }
export interface Stand { name: string; rows: Row[]; /** Where flags are waved. */ lively: number }

const WHITE = 0xe9e7e0, CONCRETE = 0xc9c5ba;
const wall: Look = { c: WHITE, l: LAYER.concrete, su: 8, sv: 8 };
const step: Look = { c: CONCRETE, l: LAYER.concrete, su: 6 };

/** `n` rows of seats climbing away from the track, in bays with stairs between. Returns where it ends. */
function terrace(B: Build, f: Frame, len: number, y0: number, b0: number, n: number, tread: number, rise: number, bay: number, o: { shade: (k: number) => number; dry: boolean; fill: number; rows: Row[]; gap?: number }) {
  B.at(f);
  const bays = Math.max(1, Math.round(len / bay)), w = len / bays;
  for (let i = 0; i < n; i++) {
    const y = y0 + i * rise, b = b0 + i * tread, ao = o.shade(i / n), k = { ...step, ao, dry: o.dry };
    B.quad([0, y, b], [len, y, b], [len, y, b + tread], [0, y, b + tread], [0, 1, 0], k, undefined, [ao, ao, ao * 0.6, ao * 0.6]);
    B.quad([0, y - rise, b], [len, y - rise, b], [len, y, b], [0, y, b], [0, 0, -1], { ...k, ao: ao * 0.8 });
    for (let q = 0; q < bays; q++) {
      const a0 = q * w + 0.7, a1 = (q + 1) * w - 0.7, v = ((i * 5 + q * 3) % 4) / 4, u = ((i * 7 + q * 11) % 16) / 16;
      // The seats' own fronts, leaning back a little.
      B.quad([a0, y, b + tread * 0.35], [a1, y, b + tread * 0.35], [a1, y + 0.62, b + tread * 0.62], [a0, y + 0.62, b + tread * 0.62], [0, 0.3, -1], { c: 0xffffff, l: LAYER.seats, ao: ao * 0.95, dry: o.dry, rough: 0.55 }, [u, v + 0.02, u + (a1 - a0) / 8.6, v + 0.245]);
      o.rows.push({ f, a0, a1, y, b: b + tread * 0.45, fill: o.fill * (0.86 + 0.14 * Math.sin(q * 2.4 + i * 0.4)), shade: ao, open: !o.dry, gap: o.gap ?? 0.56 });
    }
  }
  return { y: y0 + (n - 1) * rise, b: b0 + n * tread };
}

/** The steel handrail along the front of something. */
const rail = (C: Build, f: Frame, a0: number, a1: number, y: number, b: number, h = 1.05) => C.at(f).quad([a0, y, b], [a1, y, b], [a1, y + h, b], [a0, y + h, b], [0, 0, -1], { l: LAYER.rail, su: 4, rough: 0.35 }, [0, 0, (a1 - a0) / 4, 1]);

/** The main stand: `f` starts at the end by the last corner, `b` away from the track. Lamps under its roof come back. */
export function mainStand(B: Build, C: Build, f: Frame, len: number, drop: number): Stand {
  const rows: Row[] = [], dry = true;
  B.at(f);
  // Front wall and the walkway behind it.
  B.box(0, len, -drop, 1.5, 0, 0.35, wall, 'yaA', undefined);
  B.quad([0, 0.9, 0.35], [len, 0.9, 0.35], [len, 0.9, 3], [0, 0.9, 3], [0, 1, 0], { ...step, ao: 0.85, dry });
  const low = terrace(B, f, len, 1.7, 3, 24, 0.8, 0.39, 16.2, { shade: (k) => 0.95 - 0.33 * k, dry, fill: 0.9, rows });
  rail(C, f, 0, len, 0.9, 2.6);
  // Between the tiers: a wall of glazed boxes, set back in the shade.
  B.at(f);
  const y1 = low.y, y2 = 14.6;
  B.quad([0, y1, low.b + 1.6], [len, y1, low.b + 1.6], [len, y2, low.b + 1.6], [0, y2, low.b + 1.6], [0, 0, -1], { c: 0xb9c6c6, l: LAYER.glass, su: 14, g: 0.32, rough: 0.12, ao: 0.6, dry }, [0, 0, len / 14, 0.9]);
  B.quad([0, y1, low.b], [len, y1, low.b], [len, y1, low.b + 1.6], [0, y1, low.b + 1.6], [0, 1, 0], { ...step, ao: 0.5, dry });
  B.box(0, len, y2 - 0.9, y2 + 0.75, low.b - 0.6, low.b - 0.25, { ...wall, ao: 0.85, dry }, 'aA');
  B.quad([0, y2 - 0.9, low.b - 0.6], [len, y2 - 0.9, low.b - 0.6], [len, y2 - 0.9, low.b + 1.6], [0, y2 - 0.9, low.b + 1.6], [0, -1, 0], { ...wall, ao: 0.35, dry });
  const up = terrace(B, f, len, y2, low.b, 22, 0.8, 0.47, 16.2, { shade: (k) => 0.74 - 0.3 * k, dry, fill: 0.82, rows });
  rail(C, f, 0, len, y2 + 0.72, low.b - 0.4, 0.55);
  // Boards along the front of the upper tier.
  B.at(f);
  for (let i = 0, a = 6; a < len - 10; a += 24, i++) {
    const s = board(i);
    B.quad([a, y2 - 0.75, low.b - 0.63], [a + 9.6, y2 - 0.75, low.b - 0.63], [a + 9.6, y2 + 0.45, low.b - 0.63], [a, y2 + 0.45, low.b - 0.63], [0, 0, -1], { l: s.l, ao: 0.92, dry, g: 0.12, rough: 0.5 }, s.uv);
  }
  const top = up.y, bk = up.b, H = 27.4;
  // Back wall inside, gangway, and the outside: a frame of stairs, windows and decks.
  B.quad([0, top, bk], [len, top, bk], [len, top, bk + 3], [0, top, bk + 3], [0, 1, 0], { ...step, ao: 0.4, dry });
  B.quad([0, top, bk + 3], [len, top, bk + 3], [len, H, bk + 3], [0, H, bk + 3], [0, 0, -1], { ...wall, ao: 0.38, dry });
  B.quad([len, -drop, bk + 9], [0, -drop, bk + 9], [0, H - 1.5, bk + 9], [len, H - 1.5, bk + 9], [0, 0, 1], { c: 0xf1efe9, l: LAYER.rear, ao: 0.95 }, [0, 0, 13, 1]);
  B.quad([0, H - 1.5, bk + 3], [len, H - 1.5, bk + 3], [len, H - 1.5, bk + 9], [0, H - 1.5, bk + 9], [0, 1, 0], { ...wall, ao: 0.5 });
  // Raked ends.
  for (const a of [0, len]) {
    const n: P3 = [a ? 1 : -1, 0, 0], k = { ...wall, ao: 0.95 };
    B.quad([a, -drop, 0.3], [a, -drop, low.b], [a, y1 + 1.1, low.b], [a, 1.6, 0.3], n, k);
    B.quad([a, -drop, low.b], [a, -drop, bk], [a, top + 1.1, bk], [a, y2 + 1, low.b], n, k);
    B.quad([a, -drop, bk], [a, -drop, bk + 9], [a, H - 1.5, bk + 9], [a, H - 1.5, bk], n, k);
    // (Seen from inside, over the seats.)
    const m: P3 = [-n[0], 0, 0];
    B.quad([a, 1, 0.3], [a, y1, low.b], [a, y1 + 1.1, low.b], [a, 1.6, 0.3], m, { ...k, ao: 0.7, dry });
    B.quad([a, y2 - 1, low.b], [a, top, bk], [a, top + 1.1, bk], [a, y2 + 1, low.b], m, { ...k, ao: 0.55, dry });
  }
  // Columns behind the top row that carry the roof, 56 trusses' worth in pairs.
  const cols = 28;
  for (let i = 0; i <= cols; i++) {
    const a = 0.6 + (i * (len - 1.2)) / cols;
    B.box(a - 0.45, a + 0.45, H - 1.6, H + 2.2, bk + 3.4, bk + 4.8, { ...wall, ao: 0.6 }, 'yY');
    B.bar([a, top + 0.2, bk + 0.6], [a, H + 0.9, bk - 6], 0.17, { c: 0xdfe0dd, rough: 0.5, ao: 0.6, dry });
  }
  // The roof: a wing, thin in front, its thick back edge rolled over.
  const R: [number, number][] = [[-1.5, 30.1], [-1.2, 30.9], [14, 32.1], [32, 33.2], [bk + 6.5, 33.7], [bk + 10, 33.2], [bk + 12, 31.6], [bk + 12.2, 30], [bk + 10.5, 28.7], [bk + 6, 28.3], [bk - 6, 28.5], [14, 29.4], [-1.5, 30.1]];
  B.at(f);
  const a0 = -2.5, a1 = len + 2.5;
  for (let i = 0; i + 1 < R.length; i++) {
    const [b0, r0] = R[i], [b1, r1] = R[i + 1], over = i < 7, n: P3 = [0, b1 - b0, -(r1 - r0)];
    B.quad([a0, r0, b0], [a1, r0, b0], [a1, r1, b1], [a0, r1, b1], over ? n : [0, b1 - b0, -(r1 - r0)], { c: over ? 0xc3c7c9 : 0x9ea3a5, l: LAYER.ribs, rough: over ? 0.45 : 0.6, ao: over ? 1 : 0.62, dry: !over }, [0, 0, (a1 - a0) / 7, Math.hypot(b1 - b0, r1 - r0) / 7]);
  }
  for (const a of [a0, a1]) for (let i = 1; i + 2 < R.length; i++) B.tri([a, R[0][1], R[0][0]], [a, R[i][1], R[i][0]], [a, R[i + 1][1], R[i + 1][0]], [a > 0 ? 1 : -1, 0, 0], { c: 0xb4b9bb, l: LAYER.cladding, rough: 0.5 });
  // Lamps along the front edge, turned to the track.
  for (let a = 4; a < len; a += 7.6) B.box(a - 0.45, a + 0.45, 29.05, 29.65, 0.9, 1.3, { c: 0x24272a, dry: true }, 'bY'), B.quad([a - 0.4, 29.1, 0.89], [a + 0.4, 29.1, 0.89], [a + 0.4, 29.6, 0.72], [a - 0.4, 29.6, 0.72], [0, -0.4, -1], { c: 0xfff6e0, g: 1, dry: true });
  return { name: 'main', rows, lively: 1 };
}

/** A small stand under a white stretched roof on steel hoops. */
export function canopyStand(B: Build, C: Build, name: string, f: Frame, len: number, drop: number, n = 15): Stand {
  const rows: Row[] = [];
  B.at(f);
  B.box(0, len, -drop, 1.3, 0, 0.3, wall, 'y');
  const t = terrace(B, f, len, 1.2, 1.4, n, 0.85, 0.4, 14, { shade: (k) => 0.95 - 0.25 * k, dry: true, fill: 0.86, rows });
  rail(C, f, 0, len, 1.2, 0.9, 0.9);
  B.at(f);
  B.quad([len, -drop, t.b + 2], [0, -drop, t.b + 2], [0, t.y + 1.2, t.b + 2], [len, t.y + 1.2, t.b + 2], [0, 0, 1], wall);
  B.quad([0, t.y, t.b], [len, t.y, t.b], [len, t.y, t.b + 2], [0, t.y, t.b + 2], [0, 1, 0], { ...step, ao: 0.7, dry: true });
  for (const a of [0, len]) B.quad([a, -drop, 0.2], [a, -drop, t.b + 2], [a, t.y + 1.2, t.b + 2], [a, 1.4, 0.2], [a ? 1 : -1, 0, 0], wall);
  // Roof: hoops every 7 m, the cloth sagging between them, front edge high.
  const bays = Math.max(2, Math.round(len / 7)), w = (len + 2) / bays, D = t.b + 5, prof = (k: number) => 12.6 - 2.4 * k * k + 1.1 * Math.sin(k * Math.PI);
  for (let i = 0; i < bays; i++) {
    const a = -1 + i * w;
    for (let j = 0; j < 5; j++) {
      const k0 = j / 5, k1 = (j + 1) / 5, b0 = -2 + D * k0, b1 = -2 + D * k1, y0 = prof(k0), y1 = prof(k1);
      for (let h = 0; h < 2; h++) {
        const p = a + (h * w) / 2, q = p + w / 2, dip = 0.55, py = h ? dip : 0, qy = h ? 0 : dip, nn: P3 = [(h ? -1 : 1) * 0.3, 1, -(y1 - y0) / (b1 - b0)];
        const c: [P3, P3, P3, P3] = [[p, y0 - py, b0], [q, y0 - qy, b0], [q, y1 - qy, b1], [p, y1 - py, b1]];
        B.quad(...c, nn, { c: 0xf4f5f3, l: LAYER.membrane, rough: 0.6 }, [i + h / 2, k0 * 3, i + (h + 1) / 2, k1 * 3]);
        B.quad(...c, [-nn[0], -1, -nn[2]], { c: 0xe6e8e6, l: LAYER.membrane, rough: 0.7, ao: 0.68, dry: true, g: 0.18 }, [i + h / 2, k0 * 3, i + (h + 1) / 2, k1 * 3]);
      }
    }
  }
  for (let i = 0; i <= bays; i++) {
    const a = -1 + i * w, k = { c: 0xe8eaea, rough: 0.4 };
    if (i % 2 === 0 || i === bays) {
      B.bar([a, 0, t.b + 2.4], [a, 13.8, t.b + 1.2], 0.17, k);
      B.bar([a, 13.8, t.b + 1.2], [a, prof(0.02) + 0.05, -1.7], 0.05, k);
    }
    for (let j = 0; j < 5; j++) B.bar([a, prof(j / 5) + 0.02, -2 + (D * j) / 5], [a, prof((j + 1) / 5) + 0.02, -2 + (D * (j + 1)) / 5], 0.09, k);
  }
  for (let a = 3; a < len; a += 9) B.box(a - 0.4, a + 0.4, 11.6, 12, -1.5, -1.2, { c: 0xfff6e0, g: 1, dry: true });
  return { name, rows, lively: 0.7 };
}

/** An open concrete terrace. */
export function openStand(B: Build, C: Build, name: string, f: Frame, len: number, drop: number, n = 18, fill = 0.8): Stand {
  const rows: Row[] = [];
  B.at(f);
  B.box(0, len, -drop, 1.6, 0, 0.3, wall, 'y');
  const t = terrace(B, f, len, 1.4, 1.4, n, 0.85, 0.42, 12, { shade: () => 1, dry: false, fill, rows });
  rail(C, f, 0, len, 1.4, 0.9, 0.9);
  rail(C, f, 0, len, t.y, t.b + 1.6, 1.2);
  B.at(f);
  B.quad([0, t.y, t.b], [len, t.y, t.b], [len, t.y, t.b + 1.8], [0, t.y, t.b + 1.8], [0, 1, 0], step);
  B.quad([len, -drop, t.b + 1.8], [0, -drop, t.b + 1.8], [0, t.y, t.b + 1.8], [len, t.y, t.b + 1.8], [0, 0, 1], { ...wall, ao: 0.9 });
  for (const a of [0, len]) B.quad([a, -drop, 0.2], [a, -drop, t.b + 1.8], [a, t.y + 0.4, t.b + 1.8], [a, 1.6, 0.2], [a ? 1 : -1, 0, 0], wall);
  // Boards on the front wall.
  for (let i = name.length, a = 3; a < len - 9; a += 11, i++) {
    const s = board(i);
    B.quad([a, 0.25, -0.03], [a + 8.8, 0.25, -0.03], [a + 8.8, 1.35, -0.03], [a, 1.35, -0.03], [0, 0, -1], { l: s.l, rough: 0.5, g: 0.1 }, s.uv);
  }
  return { name, rows, lively: 0.6 };
}

/** A grass bank on the outside of the lap between s0 and s1, its foot `gap` m behind the barrier. People sit on it on cloths. */
export function bank(B: Build, track: Track, ground: (x: number, z: number) => number, name: string, side: 1 | -1, s0: number, s1: number, gap: number, h: number, fill: number): Stand {
  const rows: Row[] = [], step = 14, n = Math.max(1, Math.round((s1 - s0) / step)), world: Frame = { x: 0, y: 0, z: 0, ax: 1, az: 0, bx: 0, bz: 1 };
  // Across: foot, two terraces, the crest, down the back.
  const cut: [number, number][] = [[0, 0], [9, 0.42], [11, 0.45], [20, 0.95], [25, 1], [38, 0]];
  let wide = 0;
  for (let i = 0; i <= n; i++) wide = Math.max(wide, track.wall(s0 + ((s1 - s0) * i) / n, side));
  const ring = (i: number) => {
    const s = s0 + ((s1 - s0) * i) / n, p = track.at(s), e = Math.min(1, Math.min(i, n - i) / 2);
    return cut.map(([o, k]) => {
      const d = side * (wide + gap + o), x = p.x + p.dz * d, z = p.z - p.dx * d;
      return [x, ground(x, z) - 0.15 + k * h * e, z] as P3;
    });
  };
  let a = ring(0);
  for (let i = 0; i < n; i++) {
    const b = ring(i + 1);
    B.at(world);
    for (let j = 0; j + 1 < cut.length; j++) {
      const p = a[j], q = b[j], r = b[j + 1], t = a[j + 1], ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = t[0] - p[0], vy = t[1] - p[1], vz = t[2] - p[2];
      let m: P3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      if (m[1] < 0) m = [-m[0], -m[1], -m[2]];
      const path = j === 1 || j === 3;
      B.quad(p, q, r, t, m, path ? { c: 0xb8ab90, l: LAYER.paving, su: 6 } : { c: 0x66803a, l: LAYER.grass, su: 5, rough: 1 });
    }
    // Rows on the two slopes, facing the track.
    if (i > 0 && i < n - 1) for (const [j, count] of [[0, 4], [2, 4]] as const) for (let k = 0; k < count; k++) {
      const t = (k + 0.6) / count, l = (o: P3, w: P3): P3 => [o[0] + (w[0] - o[0]) * t, o[1] + (w[1] - o[1]) * t, o[2] + (w[2] - o[2]) * t], p = l(a[j], a[j + 1]), q = l(b[j], b[j + 1]);
      const len = Math.hypot(q[0] - p[0], q[2] - p[2]), dx = (q[0] - p[0]) / len, dz = (q[2] - p[2]) / len;
      rows.push({ f: frame(p[0], (p[1] + q[1]) / 2 - 0.12, p[2], dx, dz, side > 0), a0: 0, a1: len, y: 0, b: 0, fill, shade: 1, open: true, gap: 0.9 });
    }
    a = b;
  }
  return { name, rows, lively: 0.4 };
}

export { rail };
