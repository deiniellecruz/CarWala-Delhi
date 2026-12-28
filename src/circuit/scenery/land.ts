import type { Track } from '../Track';
import { LAYER, MISC } from './tiles';
import { frame, type Build, type Frame, type Look } from './kit';

/** The country round the circuit: a brown plain with thin trees, ring roads, car parks full on race day, the expressway, half-built towers in the haze. */
export type Ground = (x: number, z: number) => number;

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** A road along points (world x, z), `w` wide, laid on the ground. */
function road(B: Build, g: Ground, pts: [number, number][], w: number, k: Look, lift = 0.12, step = 22) {
  const line: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / step));
    for (let j = 0; j < n; j++) line.push([ax + ((bx - ax) * j) / n, az + ((bz - az) * j) / n]);
  }
  line.push(pts[pts.length - 1]);
  const edge = line.map(([x, z], i) => {
    const [px, pz] = line[Math.max(0, i - 1)], [qx, qz] = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(qx - px, qz - pz), nx = (-(qz - pz) / l) * (w / 2), nz = ((qx - px) / l) * (w / 2);
    return [x + nx, z + nz, x - nx, z - nz] as const;
  });
  B.at({ x: 0, y: 0, z: 0, ax: 1, az: 0, bx: 0, bz: 1 });
  for (let i = 0; i + 1 < edge.length; i++) {
    const p = edge[i], q = edge[i + 1], y = (x: number, z: number) => g(x, z) + lift;
    B.quad([p[0], y(p[0], p[1]), p[1]], [q[0], y(q[0], q[1]), q[1]], [q[2], y(q[2], q[3]), q[3]], [p[2], y(p[2], p[3]), p[3]], [0, 1, 0], k);
  }
}

const TAR: Look = { c: 0x54534f, l: LAYER.plain, su: 14, rough: 0.92 }, DIRT: Look = { c: 0x9c8a6b, l: LAYER.plain, su: 16, rough: 1 };
const PAINTS = [0xe9e9e6, 0xe9e9e6, 0xc3c7ca, 0x8d9296, 0x33363a, 0xa3201f, 0x1f3f77, 0x6b5b45, 0xd8d2c0];

/** A parked car: body, cabin with dark glass, 18 triangles. */
function parked(B: Build, f: Frame, c: number, tall: number) {
  B.at(f);
  B.box(-2.05, 2.05, 0.28, 0.88, -0.85, 0.85, { c, rough: 0.35 }, 'y');
  B.box(-1.25, 0.95, 0.88, 1.42 + tall, -0.72, 0.72, { c: 0x1c2024, rough: 0.12 }, 'y', { c, rough: 0.35 });
  B.box(-1.9, 1.9, 0.02, 0.28, -0.7, 0.7, { c: 0x111214, ao: 0.7 }, 'yY');
}

/** Car parks: middle, rows, length, direction, on bare earth. The paved one by the entry building, and fields behind the main stand and turn 4. */
export const PARKS: readonly [number, number, number, number, number, number, 0 | 1][] = [[-287, 171, 5, 74, 0.27, 0.963, 0], [292, 45, 8, 150, 0.339, 0.941, 1], [-565, -330, 6, 110, 0.26, 0.966, 1]];

export function near(B: Build, g: Ground, oz: number, clear: (x: number, z: number, r: number) => boolean) {
  const r = rng(77);
  for (const [cx, cz, rows, len, ax, az, soil] of PARKS) {
    const f = frame(cx, 0, cz + oz, ax, az), W = rows * 12.5;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
      const P = (a: number, b: number): [number, number, number] => { const x = f.x + a * ax + b * f.bx, z = f.z + a * az + b * f.bz; return [a, g(x, z) + 0.1, b]; }, a0 = -len / 2 + (len * i) / 6, a1 = a0 + len / 6, b0 = -W / 2 + (W * j) / 4, b1 = b0 + W / 4;
      B.at({ ...f, y: 0 }).quad(P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1), [0, 1, 0], soil ? DIRT : TAR);
    }
    for (let q = 0; q < rows; q++) for (const s of [-2.7, 2.7]) for (let a = -len / 2 + 2; a < len / 2 - 2; a += 2.75) {
      if (r() < 0.2) continue;
      const b = -W / 2 + 6.2 + q * 12.5 + s, x = f.x + a * ax + b * f.bx, z = f.z + a * az + b * f.bz, t = r() < 0.5 ? 1 : -1;
      if (!clear(x, z, 3)) continue;
      parked(B, { x, y: g(x, z) + 0.12, z, ax: f.bx * t, az: f.bz * t, bx: -ax * t, bz: -az * t }, PAINTS[Math.floor(r() * PAINTS.length)], r() < 0.35 ? 0.28 : 0);
    }
  }
  // The entry building, long and curved in front, cream with dark glass.
  const e = frame(-331, g(-331, 235 + oz), 235 + oz, -0.247, 0.969);
  B.at(e);
  B.box(-46, 46, -1, 10, -14, 14, { c: 0xe6ddc6, l: LAYER.cladding, su: 8, rough: 0.7 }, 'y');
  for (const [b, n] of [[-14.05, -1], [14.05, 1]] as const) B.quad([-44, 1, b], [44, 1, b], [44, 7.4, b], [-44, 7.4, b], [0, 0, n], { c: 0xcfd8d8, l: LAYER.glass, su: 12, sv: 6.4, g: 0.45, rough: 0.1 });
  B.box(-49, 49, 10, 10.9, -18, 18, { c: 0xf3f1ea, rough: 0.5 }, '');
  B.quad([-22, 7.7, 14.1], [22, 7.7, 14.1], [22, 9.8, 14.1], [-22, 9.8, 14.1], [0, 0, 1], { l: LAYER.misc, g: 0.5 }, MISC.name);
  // Ring road inside the fence, the road to the expressway, tracks in the scrub.
  road(B, g, [[-262, 330], [-300, 120], [-398, -60], [-452, -250], [-520, -420], [-545, -640], [-430, -760], [-200, -720], [-60, -640]].map(([x, z]) => [x, z + oz]), 7, TAR);
  road(B, g, [[-331, 262], [-420, 285], [-560, 330]].map(([x, z]) => [x, z + oz]), 12, TAR);
  road(B, g, [[190, 420], [262, 260], [214, 60], [150, -110], [196, -120], [390, -110], [420, -330], [470, -560], [560, -880]].map(([x, z]) => [x, z + oz]), 7, TAR);
  // Sheds behind turn 1.
  for (const [x, z, l, w] of [[-14, 291, 97, 32], [-101, 326, 32, 19]] as const) {
    B.at(frame(x, g(x, z + oz), z + oz, -0.936, 0.352));
    B.box(-l / 2, l / 2, -1, 7.5, -w / 2, w / 2, { c: 0xc9ccca, l: LAYER.ribs, su: 5, rough: 0.6 }, 'yY');
    for (const s of [-1, 1]) B.quad([-l / 2 - 0.5, 7.2, s * (w / 2 + 0.6)], [l / 2 + 0.5, 7.2, s * (w / 2 + 0.6)], [l / 2 + 0.5, 10, 0], [-l / 2 - 0.5, 10, 0], [0, 1, s * 0.18], { c: 0x7e95a3, l: LAYER.ribs, su: 5, rough: 0.5 });
    for (const s of [-1, 1]) B.tri([s * (l / 2), 7.2, -w / 2], [s * (l / 2), 7.2, w / 2], [s * (l / 2), 10, 0], [s, 0, 0], { c: 0xc9ccca });
  }
}

/** What stands far off: the expressway on its bank with its lamps, and the towers. */
export function far(B: Build, g: Ground, oz: number) {
  const r = rng(5), P: [number, number][] = [[-1180, -1660], [-892, -1007], [-602, 97], [-312, 1201], [-90, 1980]];
  // Expressway: a low bank, two carriageways, a white rail, lamps between them.
  for (let i = 0; i + 1 < P.length; i++) {
    const [ax, az] = P[i], [bx, bz] = P[i + 1], l = Math.hypot(bx - ax, bz - az), n = Math.round(l / 90), dx = (bx - ax) / l, dz = (bz - az) / l;
    for (let j = 0; j < n; j++) {
      const a0 = (l * j) / n, a1 = (l * (j + 1)) / n, y0 = g(ax + dx * a0, az + dz * a0 + oz) + 3.4, y1 = g(ax + dx * a1, az + dz * a1 + oz) + 3.4;
      B.at({ ...frame(ax, 0, az + oz, dx, dz) });
      B.quad([a0, y0, -17], [a1, y1, -17], [a1, y1, 17], [a0, y0, 17], [0, 1, 0], { c: 0x6a6964, l: LAYER.plain, su: 20 });
      for (const s of [-1, 1]) {
        B.quad([a0, y0, s * 17], [a1, y1, s * 17], [a1, y1 - 5, s * 27], [a0, y0 - 5, s * 27], [0, 0.8, s * 0.6], { c: 0x857a55, l: LAYER.grass, su: 12, rough: 1 });
        B.quad([a0, y0, s * 17], [a1, y1, s * 17], [a1, y1 + 0.9, s * 17], [a0, y0 + 0.9, s * 17], [0, 0, s], { c: 0xc9ccca, rough: 0.5 });
      }
      B.bar([a0, y0, 0], [a0, y0 + 11, 0], 0.12, { c: 0x9a9fa3 });
      B.box(a0 - 0.2, a0 + 0.2, y0 + 10.9, y0 + 11.1, -2.4, 2.4, { c: 0xffe2b0, g: 1 }, '');
      // Lorries and cars, standing in the haze.
      if (r() < 0.55) {
        const q = a0 + r() * 60, s = r() < 0.5 ? -8 : 8, h = r() < 0.5 ? 3.6 : 1.5;
        B.box(q, q + h * 2.6, y0 + 0.4, y0 + h, s - 1.2, s + 1.2, { c: PAINTS[Math.floor(r() * PAINTS.length)], rough: 0.5 }, 'y');
      }
    }
  }
  // Half-built towers, bare frames with brick filled in below; a few finished ones further on.
  const T: [number, number, number][] = [[815, 777, 17], [776, 818, 17], [593, 631, 11], [639, 736, 14], [570, 799, 14], [519, 836, 19], [451, 798, 12], [980, 620, 22], [1060, 700, 22], [1130, 560, 20], [1240, 380, 24], [1310, 470, 24], [900, 1080, 26], [760, 1190, 21], [1420, 60, 23], [1500, -140, 25], [1460, -420, 18], [-1050, 420, 20], [-1120, 560, 24], [-980, 760, 22], [-1210, 140, 19], [350, 1420, 25], [180, 1500, 22], [-1300, -520, 21], [900, -1500, 20], [640, -1620, 23]];
  T.forEach(([x, z, floors], i) => {
    const w = 11 + r() * 5, d = 9 + r() * 4, turn = r() * 1.2, y = g(x, z + oz) - 1, H = floors * 3.1, bare = i < 9 || r() < 0.4, done = bare ? Math.floor(floors * (0.25 + r() * 0.45)) : floors, brick = [0xa8775a, 0xb08a6c, 0xb9b3a6][i % 3];
    B.at(frame(x, y, z + oz, Math.cos(turn), Math.sin(turn)));
    B.box(-w, w, 0, done * 3.1, -d, d, bare ? { c: brick, l: LAYER.shell, su: 18.6, sv: 12.4, rough: 0.95 } : { c: [0xe5dccb, 0xd9c4a6, 0xcfd6da][i % 3], l: LAYER.shell, su: 18.6, sv: 12.4, g: 0.18 }, 'y');
    if (!bare) return;
    // Slabs and columns above the brick.
    const cc: Look = { c: 0xa9a59b, l: LAYER.plain, su: 12 };
    for (let f = done + 1; f <= floors; f += 1) B.box(-w, w, f * 3.1 - 0.25, f * 3.1, -d, d, cc, '');
    for (const a of [-w + 0.4, 0, w - 0.4]) for (const b of [-d + 0.4, d - 0.4]) B.box(a - 0.35, a + 0.35, done * 3.1, H + 1.4, b - 0.35, b + 0.35, cc, 'yY');
    if (i % 4 === 0) {
      B.bar([w + 3, 0, 0], [w + 3, H + 16, 0], 0.5, { c: 0xd9a21b });
      B.bar([w - 9, H + 14, 0], [w + 36, H + 14, 0], 0.4, { c: 0xd9a21b });
    }
  });
}

/** Where trees stand: [x, y, z, height] ... in rows along the roads and thinly over the plain. */
export function trees(track: Track, g: Ground, oz: number, clear: (x: number, z: number, r: number) => boolean) {
  const out: number[] = [], r = rng(31), loc = { s: 0, d: 0, on: 'grass' as const };
  const parked = (x: number, z: number) => PARKS.some(([cx, cz, rows, len, ax, az]) => Math.abs((x - cx) * ax + (z - cz) * az) < len / 2 + 3 && Math.abs((x - cx) * az - (z - cz) * ax) < rows * 6.25 + 3);
  const put = (x: number, z: number, h: number) => {
    track.locate(x, z + oz, undefined, loc as never);
    if (Math.abs(loc.d) < track.wall(loc.s, loc.d > 0 ? 1 : -1) + 9 || parked(x, z) || !clear(x, z + oz, 5)) return;
    out.push(x, g(x, z + oz), z + oz, h);
  };
  const row = (pts: [number, number][], off: number, gap: number, h: number) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], l = Math.hypot(bx - ax, bz - az);
      for (let q = 0; q < l; q += gap * (0.75 + r() * 0.5)) for (const s of [-1, 1]) if (r() < 0.82) put(ax + ((bx - ax) * q) / l - ((bz - az) / l) * off * s + r(), az + ((bz - az) * q) / l + ((bx - ax) / l) * off * s + r(), h * (0.75 + r() * 0.5));
    }
  };
  row([[-262, 330], [-300, 120], [-398, -60], [-452, -250], [-520, -420], [-545, -640], [-430, -760], [-200, -720], [-60, -640]], 7, 13, 6.5);
  row([[190, 420], [262, 260], [214, 60], [150, -110], [196, -120], [390, -110], [420, -330], [470, -560], [560, -880]], 7, 13, 6.5);
  row([[-1180, -1660], [-892, -1007], [-602, 97], [-312, 1201], [-90, 1980]], 34, 26, 7);
  // Scrub and lone trees, in loose groups.
  for (let i = 0; i < 520; i++) {
    const a = r() * 6.283, q = 380 + Math.pow(r(), 0.7) * 1500, x = Math.cos(a) * q * 0.85, z = -140 + Math.sin(a) * q, n = r() < 0.35 ? 3 : 1;
    for (let k = 0; k < n; k++) put(x + (r() - 0.5) * 26 * k, z + (r() - 0.5) * 26 * k, r() < 0.5 ? 3 + r() * 2.5 : 6 + r() * 4.5);
  }
  // Inside the lap: bushes and young trees on the open ground.
  for (let i = 0; i < 420; i++) put(-420 + r() * 900, -960 + r() * 1550, r() < 0.6 ? 2 + r() * 2 : 4.5 + r() * 3.5);
  return out;
}

/** The two dark ponds and their pale rims, and the cricket ground. */
export function ponds(B: Build, g: Ground, oz: number) {
  for (const p of [[[-186, -418], [-166, -270], [-180, -230], [-261, -212], [-310, -356], [-311, -451], [-281, -455]], [[72, 317], [83, 360], [6, 392], [-83, 470], [-110, 390], [-60, 372]]] as [number, number][][]) {
    let cx = 0, cz = 0, y = Infinity;
    for (const [x, z] of p) { cx += x / p.length; cz += z / p.length; y = Math.min(y, g(x, z + oz)); }
    y += 0.35;
    B.at({ x: 0, y: 0, z: oz, ax: 1, az: 0, bx: 0, bz: 1 });
    p.forEach(([x, z], i) => {
      const [qx, qz] = p[(i + 1) % p.length], o = (vx: number, vz: number, k: number): [number, number] => [cx + (vx - cx) * k, cz + (vz - cz) * k], a = o(x, z, 1.07), b = o(qx, qz, 1.07);
      B.tri([cx, y, cz], [x, y, z], [qx, y, qz], [0, 1, 0], { c: 0x2a3a33, rough: 0.06 }, 0.02);
      B.quad([x, y + 0.15, z], [qx, y + 0.15, qz], [b[0], y - 0.5, b[1]], [a[0], y - 0.5, a[1]], [0, 1, 0], { c: 0xb9b09a, l: LAYER.concrete, su: 8 });
    });
  }
  const cx = -191, cz = -858, y = Math.max(g(cx, cz + oz), g(cx + 50, cz + oz), g(cx - 50, cz + oz), g(cx, cz + 50 + oz), g(cx, cz - 50 + oz)) + 0.2;
  B.at({ x: cx, y, z: cz + oz, ax: 1, az: 0, bx: 0, bz: 1 });
  for (let i = 0; i < 28; i++) {
    const a = (i * Math.PI) / 14, b = ((i + 1) * Math.PI) / 14, R = 66;
    B.tri([0, 0, 0], [Math.cos(a) * R, 0, Math.sin(a) * R], [Math.cos(b) * R, 0, Math.sin(b) * R], [0, 1, 0], { c: 0x5d8440, l: LAYER.grass, rough: 1 }, 0.2);
  }
  B.quad([-1.6, 0.05, -11], [1.6, 0.05, -11], [1.6, 0.05, 11], [-1.6, 0.05, 11], [0, 1, 0], { c: 0xc9b78a });
}
