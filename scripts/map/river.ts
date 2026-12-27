import { type P, add, sub, scale, dot, norm, perp, dist, cumulative, at, mulberry32, pointInPoly, centroid, signedArea } from './geo.ts';
import { MAT, PROP, SURF, type TileWorld, type V3, type RGB } from './mesh.ts';
import { carriagewaysNear, noPiers, type OsmWay, type RoadNet } from './roads.ts';
import type { Occupancy } from './buildings.ts';
import { flag, kiosk, stone } from './landmarks-kit.ts';
import { BOOMS, BUND, LAND, YAMUNA, beside, dense, outlineOf, riverside, type XZ } from '../../src/world/yamuna.ts';

/**
 * The Yamuna's banks: sand and mud sloping down to the water, kans grass and reeds, the vegetable patches of the
 * flood plain, two ghats, boats, the old iron bridge on its piers, and the wooded embankment across the river that
 * ends the city there. Old Delhi's build and the Yamuna part's both run this over the whole length; what falls on
 * the other's side of the seam is cut off, as everywhere. (The water itself is drawn by the game from its outline,
 * all of it at once: Wading.ts.)
 */

/** OSM's scrap of the river's outline by the iron bridge, which the whole river takes the place of. */
const SCRAP = 36807989;
/** The iron bridge's two roads and two tracks. */
const LOHA_ROAD = [77617246, 1305188982], LOHA_RAIL = [77603110, 77603072];
/** Of the far road deck to the near one: where the bridge stands on its own piers. */
const LOHA_X = [-6462, -7100];

const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Slow noise along a bank, 0..1. */
const drift = (s: number, k: number) => 0.5 + 0.5 * Math.sin(s / 47 + k) * Math.sin(s / 19 + k * 3.1) * 0.6 + 0.2 * Math.sin(s / 101 + k * 1.7);

/** Before the roads are laid: takes the scrap out, and gives the iron bridge's roads points enough to climb at a ramp's slope. */
export function prepareRiver(ways: OsmWay[], pos: Map<number, P>) {
  const i = ways.findIndex((w) => w.id === SCRAP);
  if (i >= 0) ways.splice(i, 1);
  for (const w of ways) {
    if (!LOHA_ROAD.includes(w.id)) continue;
    const nodes: number[] = [];
    w.nodes.forEach((n, k) => {
      const a = k ? pos.get(w.nodes[k - 1]) : undefined, b = pos.get(n);
      if (a && b) for (let m = Math.floor(dist(a, b) / 26), j = 1; j < m; j++) {
        const id = 8e12 + (w.id % 1e6) * 1e4 + k * 100 + j;
        pos.set(id, add(a, scale(sub(b, a), j / m)));
        nodes.push(id);
      }
      nodes.push(n);
    });
    w.nodes = nodes;
    w.geometry = [];
  }
}

export interface RiverCtx {
  world: TileWorld;
  sky: TileWorld;
  ways: OsmWay[];
  pos: Map<number, P>;
  /** The part's origin in the city's metres. */
  off: P;
}

/** Before the roads are laid: no pier of the usual kind under the iron bridge. */
export function clearLoha({ ways, pos, off }: Omit<RiverCtx, 'world' | 'sky'>) {
  const axis = lohaAxis(ways, pos);
  if (axis) noPiers.at = (p) => p[0] + off[0] < LOHA_X[0] && Math.abs(axis(p[0]) - p[1]) < 22;
}

/** The middle of the iron bridge: z at x (part's metres). */
function lohaAxis(ways: OsmWay[], pos: Map<number, P>) {
  const lines = LOHA_RAIL.map((id) => ways.find((w) => w.id === id)).map((w) => w?.nodes.map((n) => pos.get(n)!).filter(Boolean).sort((a, b) => b[0] - a[0]));
  if (lines.some((l) => !l || l.length < 2)) return null;
  const on = (l: P[], x: number) => {
    let i = 1;
    while (i < l.length - 1 && l[i][0] > x) i++;
    return l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * (x - l[i - 1][0])) / (l[i][0] - l[i - 1][0]);
  };
  return (x: number) => (on(lines[0]!, x) + on(lines[1]!, x)) / 2;
}

const MUD: RGB = [0.34, 0.31, 0.27], WET: RGB = [0.5, 0.45, 0.38], SAND: RGB = [0.98, 0.93, 0.84], EARTH: RGB = [0.62, 0.55, 0.46], SCRUB: RGB = [0.52, 0.52, 0.36];
/** A colour as painted (hex), for faces: theirs are in linear light. */
const hex = (h: number): RGB => [16, 8, 0].map((b) => { const v = ((h >> b) & 255) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as RGB;
const REED: RGB[] = [[0.46, 0.56, 0.24], [0.56, 0.6, 0.28], [0.66, 0.64, 0.36]], KANS: RGB[] = [[0.78, 0.75, 0.55], [0.7, 0.7, 0.44], [0.86, 0.82, 0.66]];
const LEAF: RGB[] = [[0.36, 0.46, 0.22], [0.42, 0.5, 0.26], [0.32, 0.42, 0.2]], CROWN = [0x3f5a2c, 0x4c6834, 0x567040, 0x44603a].map(hex), CROPS = [0x47662a, 0x5a7a30, 0x3a5c2c, 0x6d7f3a].map(hex), CANOPY: RGB[] = [[0.8, 0.92, 0.66], [0.72, 0.85, 0.55], [0.9, 0.95, 0.7], [0.65, 0.8, 0.55]];
const WALL: RGB[] = [[0.85, 0.8, 0.72], [0.8, 0.72, 0.58], [0.79, 0.64, 0.55], [0.7, 0.72, 0.68], [0.72, 0.76, 0.8]];
const TERRACE = stone(MAT.oldstone, 0xbfa583), PAVE = stone(MAT.oldstone, 0xb9a88c).color, TRIM = stone(MAT.oldstone, 0xbd8468).color;

interface Ghat { name: string; at: XZ; len: number; temple: number }
/** Yamuna Bazar's bathing ghats just below the iron bridge, and one by the Ring Road. */
export const GHATS: Ghat[] = [{ name: 'Yamuna Ghat', at: [-6590, 6828], len: 96, temple: -30 }, { name: 'Raj Ghat Bank', at: [-7692, 4452], len: 64, temple: 22 }];

export function emitRiver({ world, sky, ways, pos, off, net, occ, own }: RiverCtx & { net: RoadNet; occ: Occupancy; own: (p: P) => boolean }) {
  const L = (p: XZ): P => [p[0] - off[0], p[1] - off[1]];
  const stats = { reeds: 0, trees: 0, patches: 0, boats: 0, piers: 0 };
  const reach = (l: XZ[], z0 = 4180) => { const a = l.findIndex((p) => p[0] < -6340), b = l.findIndex((p, i) => i > a && p[1] < z0); return l.slice(a, b); };
  const west = reach(dense(YAMUNA.west, 16)).map(L), east = reach(dense(YAMUNA.east, 16)).map(L), wc = cumulative(west), ec = cumulative(east);
  const water = outlineOf().map(L);
  // (No generated building on the bank. Out in the water there is no street to put one by.)
  for (let i = 1; i < west.length; i++) occ.markSegment(west[i - 1], west[i], 60);
  const houses = ways.filter((w) => w.tags.building).map((w) => w.nodes.map((n) => pos.get(n)!).filter(Boolean)).filter((r) => r.length > 3).map((r) => ({ r, c: centroid(r), R: 0 }));
  for (const h of houses) h.R = Math.max(...h.r.map((q) => dist(q, h.c)));
  const built = (p: P, m: number) => houses.some((h) => dist(p, h.c) < h.R + m);
  const room = (p: P) => riverside(p[0] + off[0], p[1] + off[1]) > 0;
  const paths = ways.filter((w) => w.tags.highway === 'track').map((w) => w.nodes.map((n) => pos.get(n)!).filter(Boolean));
  /** Metres to the nearest road at grade or track; `far` if none is near. */
  const toRoad = (p: P, far: number) => {
    let d = far;
    carriagewaysNear(net, p, far, (e, gap, y) => { if (y < 2) d = Math.min(d, gap - Math.max(e.spec.swL, e.spec.swR)); });
    for (const l of paths) for (let i = 1; i < l.length; i++) d = Math.min(d, toSeg(p, l[i - 1], l[i]) - 2.4);
    return d;
  };
  const ghats = GHATS.map((g) => {
    const c = L(g.at);
    let s = 0, bd = Infinity;
    west.forEach((p, i) => { const d = dist(p, c); if (d < bd) { bd = d; s = wc[i]; } });
    const a = at(west, wc, s - g.len / 2).p, b = at(west, wc, s + g.len / 2).p, u = norm(sub(b, a)), v = scale(perp(u), LAND.west);
    // (Far enough out for its lowest step to be under water all along.)
    let out = Infinity;
    for (let k = -g.len / 2; k <= g.len / 2; k += 6) out = Math.min(out, dot(sub(at(west, wc, s + k).p, a), v));
    const o = add(scale(add(a, b), 0.5), scale(v, out - 1.2));
    return { ...g, s, u, v, o, q: (x: number, y: number): P => add(o, add(scale(u, x), scale(v, y))) };
  });
  /** 0 on a ghat, 1 clear of it. */
  const offGhat = (s: number, pad = 10) => ghats.reduce((k, g) => Math.min(k, smooth(g.len / 2 + 2, g.len / 2 + 2 + pad, Math.abs(s - g.s))), 1);

  // --- The banks ------------------------------------------------------------------------------------------------
  /** Lays a strip of ground along a bank: across it, at each of `st` metres from the water, a height and a colour. */
  const lay = (line: P[], cum: number[], side: number, st: number[], h: (s: number, d: number, p: P) => number, c: (s: number, d: number, p: P) => RGB, solid = Infinity) => {
    const rows = st.map((d) => beside(line, d * side) as P[]);
    const V = rows.map((row, j) => row.map((p, i): V3 => [p[0], h(cum[i], st[j], p), p[1]])), C = rows.map((row, j) => row.map((p, i) => c(cum[i], st[j], p)));
    // (Neighbours share their corners: a third of the size of separate faces.)
    const seen = new Map<string, number>(), solids = new Map<string, number>();
    for (let i = 1; i < line.length; i++)
      for (let j = 1; j < st.length; j++) {
        const mid = scale(add(rows[1][i - 1], rows[1][i]), 0.5), t = world.tileAt(mid[0], mid[1]), m = t.mesh(MAT.earth), c = st[j] <= solid ? t.collider(SURF.dirt) : null;
        const ids = ([[j - 1, i - 1], [j, i - 1], [j, i], [j - 1, i]] as const).map(([a, b]) => {
          const k = `${t.ix},${t.iz},${a},${b}`, v = V[a][b];
          let n = seen.get(k), q = solids.get(k);
          if (n === undefined) {
            seen.set(k, (n = m.vert(v, [0, 0, 0], (v[0] + off[0]) / 4.5, (v[2] + off[1]) / 4.5, C[a][b])));
            t.grow(v);
          }
          if (c && q === undefined) solids.set(k, (q = c.vert(v)));
          return [n, q ?? -1];
        });
        for (const [x, y, z] of (i + j) % 2 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]]) {
          const [p, q, r] = [x, y, z].map((n) => [V[j - 1][i - 1], V[j][i - 1], V[j][i], V[j - 1][i]][n]);
          // Upwards.
          const tri = (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]) > 0 ? [x, y, z] : [x, z, y];
          m.idx.push(...tri.map((n) => ids[n][0]));
          if (c) c.idx.push(...tri.map((n) => ids[n][1]));
        }
      }
  };
  /** The Ring Road looks over the water here: the bank stays low. */
  const open = (p: P) => { const z = p[1] + off[1]; return smooth(4860, 5020, z) + smooth(4330, 4260, z); };
  const PROFILE: [number, number][] = [[-3, -0.06], [0, 0], [3, 0.14], [8, 0.52], [15, 1], [25, 0.8], [35, 0.3], [43, 0]];
  const height = (s: number, d: number, p: P) => {
    const k = PROFILE.findIndex((q) => q[0] === d), H = (0.35 + 0.8 * drift(s, 0.7)) * (0.22 + 0.78 * Math.min(1, open(p))) * offGhat(s, 14);
    const y = PROFILE[k][1] * (d > 0 ? H : 1);
    return d <= 0 ? y : Math.max(0.006, y * smooth(0.5, 13, toRoad(p, 14)));
  };
  lay(west, wc, LAND.west, PROFILE.map((q) => q[0]), height, (s, d) => {
    const n = drift(s, d * 0.31), sandy = smooth(0.25, 0.7, drift(s, 5.3));
    if (d < 0) return MUD;
    if (d < 1) return mix(MUD, WET, n);
    if (d < 4) return mix(WET, SAND, 0.35 + 0.5 * sandy);
    if (d < 20) return mix(mix(EARTH, SAND, sandy), SCRUB, d > 10 ? 0.4 * (1 - n) : 0);
    return mix(mix(EARTH, SAND, sandy * 0.45), SCRUB, 0.25 + 0.45 * n);
  });
  // Across the river: a strand, then the embankment that keeps the floods out, wooded on top.
  const UP: [number, number][] = [[-3, -0.06], [0, 0], [4, 0.16], [8.5, 0.5], [BUND - 1.5, 3], [BUND + 4, 3.3], [BUND + 13, 0.6]];
  lay(east, ec, LAND.east, UP.map((q) => q[0]), (s, d) => UP.find((q) => q[0] === d)![1] * (d > 0 && d < 9 ? 0.6 + 0.8 * drift(s, 2.2) : 1), (s, d) => {
    const n = drift(s, 3 + d * 0.4);
    return d < 0 ? MUD : d < 1 ? WET : d < 9 ? mix(WET, SAND, 0.4 + 0.6 * n) : mix(EARTH, SCRUB, 0.45 + 0.5 * n);
  }, BUND + 4);
  const rnd = mulberry32(24944222);
  // (What the game keeps on the skyline while the trees themselves are too far off to be drawn.)
  const lump = (p: P, y: number, h: number, seed: number) => {
    const t = sky.tileAt(p[0], p[1]), r = h * 0.4, c = CROWN[seed % 4], turn = seed * 1.7;
    const ring = Array.from({ length: 5 }, (_, i): V3 => { const a = turn + (i * Math.PI * 2) / 5, q = r * (0.8 + 0.4 * Math.abs(Math.sin(seed * 3.3 + i * 2.1))); return [p[0] + Math.cos(a) * q, y + h * (0.45 + 0.12 * Math.sin(seed + i * 2)), p[1] + Math.sin(a) * q]; });
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % 5], n: V3 = [(a[0] + b[0]) / 2 - p[0], r * 0.5, (a[2] + b[2]) / 2 - p[1]];
      sky.face(t, [a, b, [p[0], y + h, p[1]]], [[0, 0], [0, 0], [0, 0]], { mat: MAT.tank, color: c, normal: n });
      sky.face(t, [a, b, [p[0], y + h * 0.1, p[1]]], [[0, 0], [0, 0], [0, 0]], { mat: MAT.tank, color: scaleC(c, 0.4), normal: [n[0], -r * 0.4, n[2]] });
    });
  };
  const len = ec[ec.length - 1];
  for (const [d, step] of [[BUND + 3.5, 7.5], [BUND + 10, 8.5], [BUND + 19, 11]] as const)
    for (let s = rnd() * step; s < len; s += step * (0.6 + rnd() * 0.8)) {
      const { p, dir } = at(east, ec, s), q = add(p, scale(perp(dir), LAND.east * (d + (rnd() - 0.5) * 3)));
      const k = 0.85 + rnd() * 0.75, y = d < BUND + 5 ? 3.1 : d < BUND + 12 ? 1.2 : 0;
      if (nearDeck(net, q, 4)) continue;
      if (own(q)) {
        world.prop(world.tileAt(q[0], q[1]), PROP.tree, q[0], y, q[1], rnd() * 6.28, k, k * (0.85 + rnd() * 0.35), k, CANOPY[Math.floor(rnd() * 4)]);
        stats.trees++;
      }
      lump(q, y, 9.2 * k, Math.floor(rnd() * 1000));
    }

  // --- Reeds at the water, kans grass on the sand ------------------------------------------------------------------
  const clump = (p: P, y: number, kans: boolean, k: number) => {
    if (!own(p) || !room(p)) return;
    const c = (kans ? KANS : REED)[Math.floor(rnd() * 3)];
    world.prop(world.tileAt(p[0], p[1]), kans ? PROP.kans : PROP.reed, p[0], y, p[1], rnd() * 6.28, k, k * (0.8 + rnd() * 0.5), k, c);
    stats.reeds++;
  };
  for (const [line, cum, side, seed] of [[west, wc, LAND.west, 0.4], [east, ec, LAND.east, 2.9]] as const) {
    for (let s = 0; s < cum[cum.length - 1]; s += 1.5) {
      const { p, dir } = at(line, cum, s), out = scale(perp(dir), side), thick = smooth(0.42, 0.75, drift(s, seed)), clear = side === LAND.west ? offGhat(s, 24) : 1;
      const view = side === LAND.west ? 0.15 + 0.85 * Math.min(1, open(p)) : 1;
      if (rnd() < thick * 0.8 * clear * view) {
        const q = add(p, scale(out, -1.6 + rnd() * 3.2));
        if (toRoad(q, 3) > 2) clump(q, -0.05, false, 0.8 + rnd() * 0.6);
      }
      if (rnd() < smooth(0.35, 0.8, drift(s * 1.3, seed + 4)) * 0.75 * clear * view) {
        const d = 5 + rnd() * (side === LAND.west ? 32 : 7), q = add(p, scale(out, d));
        if (toRoad(q, 5) > 3.5) clump(q, side === LAND.west ? heightAt(s, d, q) - 0.04 : 0.12, true, 0.8 + rnd() * 0.7);
      }
    }
  }
  function heightAt(s: number, d: number, p: P) {
    const j = Math.max(1, PROFILE.findIndex((q) => q[0] >= d)), a = PROFILE[j - 1][0], b = PROFILE[j][0], t = (d - a) / (b - a);
    return height(s, a, p) * (1 - t) + height(s, b, p) * t;
  }

  const beds: { c: P; R: number }[] = [], taken = (p: P, m: number) => beds.some((b) => dist(b.c, p) < b.R + m);
  // --- Vegetable patches, and groves by the Ring Road -----------------------------------------------------------------
  for (let s = 40; s < wc[wc.length - 1] - 30; s += 47) {
    for (const [d, chance] of [[84, 0.8], [126, 0.62], [170, 0.4]] as const) {
      const r = mulberry32(Math.round(s * 7 + d));
      const { p, dir } = at(west, wc, s), v = scale(perp(dir), LAND.west), c = add(p, scale(v, d)), w = 15 + r() * 5, h = 11 + r() * 5;
      const corner = (x: number, y: number): P => add(c, add(scale(dir, x), scale(v, y)));
      // (Nothing between the Ring Road and the water where the two are close.)
      if (r() > chance || !own(c) || !room(c) || open(c) < 0.5) continue;
      const pts: P[] = [corner(-w, -h), corner(w, -h), corner(w, h), corner(-w, h)];
      if ([...pts, c, corner(0, h), corner(0, -h), corner(w, 0), corner(-w, 0)].some((q) => toRoad(q, 9) < 5 || nearDeck(net, q, 6) || pointInPoly(q, water)) || built(c, 16)) continue;
      occ.markPoly(pts, 1);
      beds.push({ c, R: Math.hypot(w, h) });
      const t = world.tileAt(c[0], c[1]), soil = scaleC(EARTH, 0.62 + r() * 0.2);
      world.face(t, pts.map((q): V3 => [q[0], 0.026, q[1]]), pts.map((q) => [(q[0] + off[0]) / 4.5, (q[1] + off[1]) / 4.5]), { mat: MAT.earth, color: soil, normal: [0, 1, 0] });
      // Ridges with what grows on them: spinach, radish, gourds on low frames.
      const tall = r() < 0.3 ? 0.62 : 0.26, leaf = CROPS[Math.floor(r() * 4)];
      for (let y = -h + 1; y < h - 0.6; y += 1.9) {
        const e = r() * 0.6;
        for (const g of [-1, 1]) {
          const a = corner(-w + 0.6 + e, y + g * 0.42), b = corner(w - 0.6 - e, y + g * 0.42), m0 = corner(-w + 1 + e, y), m1 = corner(w - 1 - e, y);
          world.face(t, [[a[0], 0.03, a[1]], [b[0], 0.03, b[1]], [m1[0], tall, m1[1]], [m0[0], tall, m0[1]]], [[0, 0], [w / 3, 0], [w / 3, 0.3], [0, 0.3]], { mat: MAT.tank, colors: [scaleC(leaf, 0.45), scaleC(leaf, 0.4 + r() * 0.2), scaleC(leaf, 0.85 + r() * 0.5), scaleC(leaf, 0.85 + r() * 0.5)], normal: [v[0] * g, 0.7, v[1] * g] });
        }
        for (let x = -w + 1; x < w - 1; x += 3.4 + r() * 2.2) {
          const q = corner(x, y), k = 0.42 + r() * 0.3;
          world.prop(t, PROP.shrub, q[0], tall * 0.4, q[1], r() * 6.28, k, k * 0.8, k, LEAF[Math.floor(r() * 3)]);
        }
      }
      stats.patches++;
    }
  }
  // Raj Ghat, Shanti Van and Vijay Ghat are one long wood along the Ring Road.
  const park = ways.find((w) => w.id === 80429893);
  if (park) {
    const ring = park.nodes.map((n) => pos.get(n)!).filter(Boolean), r = mulberry32(80429893);
    for (let x = -7215; x < -6600; x += 17) for (let z = 4290; z < 5630; z += 17) {
      const p = L([x + r() * 13, z + r() * 13]), k = 0.9 + r() * 0.6, tone = CANOPY[Math.floor(r() * 4)], yaw = r() * 6.28;
      if (r() > 0.62 || !own(p) || !pointInPoly(p, ring) || built(p, 4) || toRoad(p, 5) < 3.5 || nearDeck(net, p, 3)) continue;
      world.prop(world.tileAt(p[0], p[1]), PROP.tree, p[0], 0.02, p[1], yaw, k, k, k, tone);
      trunk(world, p, 0.24 * k);
      stats.trees++;
    }
  }

  // The odd tree out in the fields, more of them towards the roads.
  for (const id of [80431092, 0]) {
    const w = ways.find((q) => (id ? q.id === id : q.tags.landuse === 'meadow'));
    const ring = w?.nodes.map((n) => pos.get(n)!).filter(Boolean) ?? [], r = mulberry32(id || 77);
    if (ring.length > 3) for (let x = -8060; x < -6500; x += 38) for (let z = 4600; z < 6900; z += 38) {
      const p = L([x + r() * 34, z + r() * 34]), k = 0.75 + r() * 0.7, tone = CANOPY[Math.floor(r() * 4)], yaw = r() * 6.28;
      if (r() > 0.3 || !own(p) || !pointInPoly(p, ring) || taken(p, 7) || built(p, 5) || toRoad(p, 6) < 4.5 || nearDeck(net, p, 4) || west.some((q) => dist(p, q) < 38)) continue;
      world.prop(world.tileAt(p[0], p[1]), PROP.tree, p[0], 0.01, p[1], yaw, k, k, k, tone);
      trunk(world, p, 0.24 * k);
      stats.trees++;
    }
  }

  for (const g of ghats) {
    const c = g.q(0, 8);
    if (own(c)) ghat(world, g, stats);
  }
  // The town across the river, over the trees: plain fronts and roofs.
  for (const { poly, height } of farTown(off, net)) {
    const c = centroid(poly);
    if (!own(c)) continue;
    const t = world.tileAt(c[0], c[1]), r = mulberry32(Math.round(c[0] * 3 + c[1])), color = WALL[Math.floor(r() * WALL.length)];
    world.wallRing(t, signedArea(poly) < 0 ? [...poly].reverse() : poly, 0, height, { mat: r() < 0.3 ? MAT.facadeB : MAT.facadeA, color, uScale: 1 / 14, v0: 0, vScale: 1 / 6.4 });
    world.flat(t, poly, height, { mat: MAT.roof, color: [0.8, 0.78, 0.74], uvScale: 1 / 6 });
  }
  for (const [a, b] of BOOMS) boom(world, L(a), L(b), own);
  loha(world, sky, { ways, pos, off, net, own, stats });
  barrage(sky, L, own);
  return stats;
}

const scaleC = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
function toSeg(p: P, a: P, b: P) {
  const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  return dist(p, add(a, scale(ab, t)));
}
/** Under or beside a raised road? */
function nearDeck(net: RoadNet, p: P, r: number) {
  let hit = false;
  carriagewaysNear(net, p, r, (_e, _g, y) => { if (y >= 2) hit = true; });
  return hit;
}
/** A tree's trunk, solid. */
function trunk(world: TileWorld, p: P, r: number) {
  const t = world.tileAt(p[0], p[1]), c: P[] = [[p[0] - r, p[1] - r], [p[0] + r, p[1] - r], [p[0] + r, p[1] + r], [p[0] - r, p[1] + r]];
  world.wallCollider(t, c, 0, 2.5, SURF.kerb);
}

/** Stone steps into the water with a terrace above them, a small temple, pavilions, boats and washing. */
function ghat(world: TileWorld, g: Ghat & { u: P; v: P; q: (x: number, y: number) => P }, stats: { boats: number }) {
  const H = g.len / 2, STEP = 0.17, RUN = 0.72, N = 7, top = STEP * N, front = N * RUN, back = front + 15, T = (x: number, y: number) => { const p = g.q(x, y); return world.tileAt(p[0], p[1]); };
  const V = (x: number, y: number, h: number): V3 => { const p = g.q(x, y); return [p[0], h, p[1]]; };
  const yaw = Math.atan2(g.v[0], g.v[1]), pale = PAVE, flat = (a: number, b: number, y0: number, y1: number, h: number, color: RGB, solid = true) =>
    world.face(T((a + b) / 2, y0), [V(a, y0, h), V(b, y0, h), V(b, y1, h), V(a, y1, h)], [[a / 3, y0 / 3], [b / 3, y0 / 3], [b / 3, y1 / 3], [a / 3, y1 / 3]], { mat: MAT.oldstone, color, normal: [0, 1, 0], ...(solid ? { collide: SURF.asphalt } : {}) });
  const riser = (a: number, b: number, y: number, h0: number, h1: number, s: number, color: RGB) =>
    world.face(T((a + b) / 2, y), [V(a, y, h0), V(b, y, h0), V(b, y, h1), V(a, y, h1)], [[a / 4, h0 / 4], [b / 4, h0 / 4], [b / 4, h1 / 4], [a / 4, h1 / 4]], { mat: MAT.oldstone, color, normal: [g.v[0] * s, 0, g.v[1] * s] });
  // In lengths of 16 m, so that each goes with its tile.
  for (let a = -H; a < H - 0.1; a += 16) {
    const b = Math.min(H, a + 16);
    for (let i = 0; i < N; i++) {
      // (Every third step in red stone; the wet ones dark.)
      const col = scaleC(i % 3 === 2 ? TRIM : pale, i < 2 ? 0.62 : 1);
      riser(a, b, i * RUN, i * STEP - (i ? 0 : 0.3), (i + 1) * STEP, -1, scaleC(TRIM, i < 2 ? 0.55 : 0.85));
      flat(a, b, i * RUN, (i + 1) * RUN, (i + 1) * STEP, col, false);
    }
    flat(a, b, front, back, top, pale);
    // Four steps down behind.
    for (let i = 0; i < 4; i++) {
      riser(a, b, back + i * 1.3, top - ((i + 1) * top) / 4, top - (i * top) / 4, 1, scaleC(TRIM, 0.85));
      if (i < 3) flat(a, b, back + i * 1.3, back + (i + 1) * 1.3, top - ((i + 1) * top) / 4, pale, false);
    }
    // Wheels take the steps as a slope.
    world.solid(T((a + b) / 2, 2), [V(a, -0.9, -0.08), V(b, -0.9, -0.08), V(b, front, top), V(a, front, top)], SURF.kerb);
    world.solid(T((a + b) / 2, back), [V(a, back, top), V(b, back, top), V(b, back + 5.6, -0.03), V(a, back + 5.6, -0.03)], SURF.kerb);
  }
  for (const s of [-1, 1]) {
    // Ends: a ramp each, wide enough for a bullock cart (or a car) from the ground beside it.
    const e = s * H, f = s * (H + 11), n: V3 = [g.u[0] * s, 1, g.u[1] * s];
    world.face(T(e, 10), [V(e, front, top), V(f, front, -0.02), V(f, back, -0.02), V(e, back, top)], [[0, 0], [3.7, 0], [3.7, 5], [0, 5]], { mat: MAT.oldstone, color: scaleC(pale, 0.86), normal: n, collide: SURF.asphalt });
    world.face(T(e, 10), [V(e, back, -0.02), V(e, back, top), V(f, back, -0.02)], [[0, 0], [0, 0.4], [3, 0]], { mat: MAT.oldstone, color: scaleC(TRIM, 0.8), normal: [g.v[0], 0, g.v[1]] });
    world.face(T(e, 10), [V(e, front, -0.02), V(e, front, top), V(f, front, -0.02)], [[0, 0], [0, 0.4], [3, 0]], { mat: MAT.oldstone, color: scaleC(TRIM, 0.8), normal: [-g.v[0], 0, -g.v[1]] });
    // The steps' own ends, and those behind.
    world.face(T(e, 2), [V(e, -0.6, -0.1), V(e, front, -0.1), V(e, front, top), V(e, 0, STEP)], [[0, 0], [1.3, 0], [1.3, 0.4], [0, 0.1]], { mat: MAT.oldstone, color: scaleC(TRIM, 0.75), normal: [g.u[0] * s, 0, g.u[1] * s], collide: SURF.kerb });
    world.face(T(e, back + 2), [V(e, back, -0.1), V(e, back + 5.3, -0.1), V(e, back + 4, top / 4), V(e, back, top)], [[0, 0], [1.3, 0], [1, 0.1], [0, 0.4]], { mat: MAT.oldstone, color: scaleC(TRIM, 0.75), normal: [g.u[0] * s, 0, g.u[1] * s] });
  }
  for (const x of [-H + 5, -H * 0.42, H * 0.42, H - 5]) {
    if (Math.abs(x - g.temple) < 9 || Math.abs(x) < 12) continue;
    const p = g.q(x, front + 2.6);
    kiosk(world, T(x, front), p, top, 1.5, { stone: TERRACE, height: 2.7, rot: yaw + Math.PI / 4 });
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) world.wallCollider(T(x, front), [[-0.2, -0.2], [0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]].map(([m, n]) => g.q(x + i * 1.35 + m, front + 2.6 + j * 1.35 + n)), top, top + 2.6, SURF.kerb);
  }
  temple(world, g.q(g.temple, back - 4.5), top, yaw, scale(g.v, -1));
  // Umbrellas over the priests' seats, a tea stall, lamps along the terrace.
  for (const [i, x] of [-H * 0.68, H * 0.2, H * 0.72].entries()) {
    if (Math.abs(x - g.temple) < 7 || Math.abs(x) < 8) continue;
    const p = g.q(x, front + 7.4), t = T(x, front);
    world.box(t, [p[0], top + 0.2, p[1]], [1.1, 0.2, 0.8], yaw, { mat: MAT.tank, color: [0.4, 0.27, 0.16], collide: SURF.kerb, noBottom: true });
    world.lathe(t, p[0], p[1], [[0.035, top], [0.035, top + 2.3]], 5, { mat: MAT.steel, color: [0.5, 0.4, 0.3] });
    world.lathe(t, p[0], p[1], [[1.75, top + 1.95], [0.95, top + 2.35], [0.02, top + 2.55]], 8, { mat: MAT.dome, color: [[0.95, 0.55, 0.16], [0.85, 0.2, 0.18], [0.95, 0.8, 0.3]][i] as RGB });
  }
  const stall = g.q(H * 0.55, back - 2);
  world.prop(T(H * 0.55, back), PROP.stall, stall[0], top, stall[1], Math.atan2(-g.v[0], -g.v[1]), 1, 1, 1);
  for (let x = -H + 8; x < H; x += 24) {
    // (Not in the middle, where a car starts.)
    if (Math.abs(x) < 9) continue;
    const p = g.q(x, back - 0.6);
    world.prop(T(x, back), PROP.streetlight, p[0], top, p[1], Math.atan2(-g.v[0], -g.v[1]), 0.62, 0.62, 0.62, [1, 0.82, 0.55]);
  }
  const r = mulberry32(Math.round(g.len * 97));
  // Boats drawn up in the shallows, some side by side.
  const PAINT: RGB[] = [0x2f6f94, 0x9c3a2e, 0x2f7350, 0x8a5a30, 0xc08a2a].map(hex);
  for (let x = -H + 3, i = 0; x < H + 20; x += 5 + r() * 13, i++) {
    if (Math.abs(x) < 9) continue;
    boat(world, g.q(x, -4.2 - r() * 2.4), Math.atan2(-g.v[0], -g.v[1]) + (r() - 0.5) * 0.9, 1 + r() * 0.35, PAINT[i % 5]);
    stats.boats++;
  }
  // Washing lines on the open ground behind.
  const CLOTH: RGB[] = [0xeeeae0, 0xe07a30, 0xc02a50, 0x3a6fc0, 0xf0c040, 0x4a9a68, 0xe6e8ee].map(hex);
  for (const [x0, y0] of [[-H + 2, back + 11], [-H + 5, back + 14], [H - 22, back + 11.5]]) {
    const t = T(x0 + 8, y0), n = 16, yard = (x: number, y: number, h: number) => V(x0 + x, y0 + y, h);
    for (const x of [0, 8, 16]) {
      const p = g.q(x0 + x, y0);
      world.lathe(t, p[0], p[1], [[0.05, 0], [0.04, 2.1]], 5, { mat: MAT.steel, color: [0.42, 0.3, 0.2] });
    }
    for (let i = 0; i < n; i++) {
      const sag = (k: number) => 2.05 - 0.22 * Math.sin(((k % 8) / 8) * Math.PI), a = i + 0.1, b = i + 0.55 + r() * 0.38, drop = 0.7 + r() * 0.75, w = (r() - 0.4) * 0.35, col = CLOTH[Math.floor(r() * 7)];
      world.face(t, [yard(i, 0.01, sag(i) - 0.012), yard(i + 1, 0.01, sag(i + 1) - 0.012), yard(i + 1, 0.01, sag(i + 1) + 0.012), yard(i, 0.01, sag(i) + 0.012)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.cable, normal: [g.v[0], 0, g.v[1]] });
      if (r() < 0.14) continue;
      for (const k of [1, -1]) world.face(t, [yard(a, w, sag(i) - drop), yard(b, w * 0.7, sag(i) - drop), yard(b, 0, sag(i + 0.5)), yard(a, 0, sag(i))], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: scaleC(col, k > 0 ? 1 : 0.8), normal: [g.v[0] * k, 0.1, g.v[1] * k] });
    }
  }
}

/** A small riverside shrine: a plinth, a square cell with a dark door, a curved tower, its finial and flag. */
function temple(world: TileWorld, c: P, y: number, yaw: number, face: P) {
  const t = world.tileAt(c[0], c[1]), sq = (r: number): P[] => [[-r, -r], [r, -r], [r, r], [-r, r]].map(([a, b]) => [c[0] + Math.cos(yaw) * a + Math.sin(yaw) * b, c[1] - Math.sin(yaw) * a + Math.cos(yaw) * b]);
  const white: RGB = [0.96, 0.93, 0.87], saffron: RGB = [0.97, 0.62, 0.28], red: RGB = [0.78, 0.26, 0.2];
  world.prism(t, sq(2.7), y, y + 0.45, { mat: MAT.oldstone, color: red, collide: SURF.kerb });
  world.prism(t, sq(2), y + 0.45, y + 3.3, { mat: MAT.oldstone, color: white, collide: SURF.kerb });
  world.prism(t, sq(2.25), y + 3.3, y + 3.55, { mat: MAT.oldstone, color: red });
  // The tower: courses drawing in, each with its shadow line.
  for (let i = 0, h = y + 3.55; i < 8; i++) {
    const r = 1.95 * Math.sqrt(1 - (i / 8.6) ** 1.7), d = 0.72 - i * 0.025;
    world.prism(t, sq(r), h, h + d - 0.1, { mat: MAT.oldstone, color: i % 2 ? white : saffron });
    world.prism(t, sq(r * 0.93), h + d - 0.1, h + d, { mat: MAT.oldstone, color: red, noTop: true });
    h += d;
    if (i === 7) {
      world.lathe(t, c[0], c[1], [[0.6, h], [0.85, h + 0.2], [0.5, h + 0.42], [0.14, h + 0.5], [0.3, h + 0.75], [0.05, h + 1.05], [0.01, h + 1.5]], 10, { mat: MAT.marble, color: [1, 0.7, 0.25] });
      flag(world, t, add(c, scale(face, -0.7)), h, 2.6, 1.5, perp(face));
    }
  }
  // Its door, towards the river, under a painted arch.
  const s = perp(face), at2 = (a: number, h: number, o: number): V3 => [c[0] + face[0] * o + s[0] * a, y + h, c[1] + face[1] * o + s[1] * a], n: V3 = [face[0], 0, face[1]];
  world.face(t, [at2(-0.95, 0.45, 2.02), at2(0.95, 0.45, 2.02), at2(0.95, 2.4, 2.02), at2(0, 2.95, 2.02), at2(-0.95, 2.4, 2.02)], [[0, 0], [0.5, 0], [0.5, 0.5], [0.25, 0.7], [0, 0.5]], { mat: MAT.oldstone, color: saffron, normal: n });
  world.face(t, [at2(-0.65, 0.45, 2.04), at2(0.65, 0.45, 2.04), at2(0.65, 2.1, 2.04), at2(0, 2.5, 2.04), at2(-0.65, 2.1, 2.04)], [[0, 0], [0.3, 0], [0.3, 0.5], [0.15, 0.6], [0, 0.5]], { mat: MAT.oldstone, color: [0.1, 0.06, 0.05], normal: n });
}

/** A flat-bottomed plank boat, `yaw` the way its bow points. */
function boat(world: TileWorld, c: P, yaw: number, k: number, paint: RGB) {
  const t = world.tileAt(c[0], c[1]), f: P = [Math.sin(yaw), Math.cos(yaw)], s = perp(f), wood = hex(0x6b4c32);
  const v = (a: number, b: number, h: number): V3 => [c[0] + (f[0] * a + s[0] * b) * k, h, c[1] + (f[1] * a + s[1] * b) * k];
  // Half breadths and gunwale heights from stern to bow.
  const R: [number, number, number][] = [[-2.7, 0.42, 0.62], [-1.6, 0.78, 0.46], [0, 0.88, 0.42], [1.6, 0.66, 0.52], [2.9, 0.06, 0.85]];
  for (let i = 1; i < R.length; i++)
    for (const g of [-1, 1]) {
      const [a0, b0, h0] = R[i - 1], [a1, b1, h1] = R[i], n: V3 = [s[0] * g, 0.2, s[1] * g];
      world.face(t, [v(a0, b0 * 0.75 * g, -0.1), v(a1, b1 * 0.75 * g, -0.1), v(a1, b1 * g, h1 * 0.7), v(a0, b0 * g, h0 * 0.7)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: wood, normal: n });
      world.face(t, [v(a0, b0 * g, h0 * 0.7), v(a1, b1 * g, h1 * 0.7), v(a1, b1 * g, h1), v(a0, b0 * g, h0)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: paint, normal: n });
      world.face(t, [v(a0, b0 * 0.9 * g, 0.16), v(a1, b1 * 0.9 * g, 0.16), v(a1, b1 * 0.96 * g, h1), v(a0, b0 * 0.96 * g, h0)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: scaleC(wood, 0.75), normal: [-n[0], 0.2, -n[2]] });
      world.face(t, [v(a0, 0, 0.16), v(a1, 0, 0.16), v(a1, b1 * 0.9 * g, 0.16), v(a0, b0 * 0.9 * g, 0.16)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: scaleC(wood, 0.6), normal: [0, 1, 0] });
    }
  world.face(t, [v(-2.7, -0.32, -0.1), v(-2.7, 0.32, -0.1), v(-2.7, 0.42, 0.62), v(-2.7, -0.42, 0.62)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: paint, normal: [-f[0], 0, -f[1]] });
  for (const a of [-1.5, 0.1, 1.5]) world.face(t, [v(a - 0.15, -0.8, 0.4), v(a + 0.15, -0.8, 0.4), v(a + 0.15, 0.8, 0.4), v(a - 0.15, 0.8, 0.4)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: scaleC(wood, 1.3), normal: [0, 1, 0] });
  world.wallCollider(t, [v(-2.7, -0.7, 0), v(-2.7, 0.7, 0), v(1.6, 0.7, 0), v(2.8, 0, 0), v(1.6, -0.7, 0)].map((p): P => [p[0], p[2]]), 0, 0.7, SURF.kerb);
}

/** A line of orange and white floats across the water, where the city ends. (Its collider is the game's: Boundary.ts.) */
function boom(world: TileWorld, a: P, b: P, own: (p: P) => boolean) {
  const n = Math.round(dist(a, b) / 2.6), d = sub(b, a), yaw = Math.atan2(d[0], d[1]);
  for (let i = 0; i < n; i++) {
    const p = add(a, scale(d, (i + 0.5) / n)), t = world.tileAt(p[0], p[1]);
    if (!own(p)) continue;
    const post = i % 12 === 6;
    world.box(t, [p[0], 0.16, p[1]], [0.34, 0.26, 1.15], yaw, { mat: MAT.tank, color: Math.floor(i / 2) % 2 ? hex(0xe8e4da) : hex(0xe8641c), noBottom: true });
    if (post) {
      world.lathe(t, p[0], p[1], [[0.62, 0], [0.66, 0.5], [0.16, 1.7], [0.14, 2.5]], 8, { mat: MAT.dome, color: [0.9, 0.16, 0.08] });
      world.lathe(t, p[0], p[1], [[0.24, 2.5], [0.24, 2.85], [0.02, 2.95]], 6, { mat: MAT.dome, color: [1, 0.86, 0.3] });
    }
  }
}

/** The old iron bridge: rust-brown trusses between the road below and the rails above, on masonry piers in the river. */
function loha(world: TileWorld, sky: TileWorld, { ways, pos, off, net, own, stats }: { ways: OsmWay[]; pos: Map<number, P>; off: P; net: RoadNet; own: (p: P) => boolean; stats: { piers: number } }) {
  const axis = lohaAxis(ways, pos);
  if (!axis) return;
  const x0 = LOHA_X[0] - off[0], x1 = LOHA_X[1] + 14 - off[0], pt = (x: number): P => [x, axis(x)];
  const line: P[] = [];
  for (let x = x0; x > x1; x -= 20) line.push(pt(x));
  const cum = cumulative(line), L = cum[cum.length - 1];
  // As wide as the two road decks under the tracks.
  let half = 6.6;
  for (const e of net.edges) if (LOHA_ROAD.includes(e.wayId)) e.pts.forEach((p, i) => { if (p[0] < x0 - 40 && p[0] > x1 && e.elev[i] > 6) half = Math.max(half, Math.abs(axis(p[0]) - p[1]) * 0.9 + e.spec.halfW + 0.9); });
  half = Math.min(half, 10.5);
  const low = 5.75, high = 12.1, rust = hex(0x7d4a34), dark = hex(0x5c3a2c);
  const q = (d: number, o: number): P => { const { p, dir } = at(line, cum, Math.min(L - 0.01, d)); return add(p, scale(perp(dir), o)); };
  /** A bar between two points, `w` wide each way. */
  const bar = (w: TileWorld, a: V3, b: V3, n: V3, r: number, color: RGB) => {
    const t = w.tileAt((a[0] + b[0]) / 2, (a[2] + b[2]) / 2), d = norm3([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), m = norm3([n[1] * d[2] - n[2] * d[1], n[2] * d[0] - n[0] * d[2], n[0] * d[1] - n[1] * d[0]]);
    const c = (p: V3, i: number, j: number): V3 => [p[0] + (n[0] * i + m[0] * j) * r, p[1] + (n[1] * i + m[1] * j) * r, p[2] + (n[2] * i + m[2] * j) * r];
    for (const [i0, j0, i1, j1, v] of [[1, -1, 1, 1, n], [-1, -1, -1, 1, scale3(n, -1)], [-1, 1, 1, 1, m], [-1, -1, 1, -1, scale3(m, -1)]] as const)
      w.face(t, [c(a, i0, j0), c(b, i0, j0), c(b, i1, j1), c(a, i1, j1)], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color, normal: v as V3 });
  };
  const panels = Math.round(L / 7.6), step = L / panels;
  for (const w of [world, sky]) {
    const far = w === sky;
    for (let i = 0; i < panels; i++) {
      const d0 = i * step, d1 = d0 + step, m = q(d0 + step / 2, 0);
      if (!own(m)) continue;
      for (const s of [-1, 1]) {
        const a = q(d0, half * s), b = q(d1, half * s), dir = norm(sub(b, a)), n: V3 = [-dir[1] * s, 0, dir[0] * s], up = (p: P, y: number): V3 => [p[0], y, p[1]];
        bar(w, up(a, low), up(b, low), n, 0.32, dark);
        bar(w, up(a, high), up(b, high), n, 0.3, dark);
        bar(w, i % 2 ? up(a, low) : up(a, high), i % 2 ? up(b, high) : up(b, low), n, 0.2, rust);
        if (!far) {
          bar(w, i % 2 ? up(a, high) : up(a, low), i % 2 ? up(b, low) : up(b, high), n, 0.13, rust);
          bar(w, up(a, low), up(a, high), n, 0.16, rust);
        }
      }
      // Beams across under the tracks.
      const a = q(d0, -half), b = q(d0, half), dir = norm(sub(b, a));
      if (!far) bar(w, [a[0], high - 0.35, a[1]], [b[0], high - 0.35, b[1]], [dir[1], 0, -dir[0]], 0.22, dark);
      else {
        // (The decks themselves, which are not on the skyline.)
        const e = q(d1, -half), f = q(d1, half), t = w.tileAt(m[0], m[1]);
        for (const [y, up] of [[6.8, 1], [5.7, -1], [12.6, 1], [11.5, -1]]) w.face(t, [[a[0], y, a[1]], [b[0], y, b[1]], [f[0], y, f[1]], [e[0], y, e[1]]], [[0, 0], [1, 0], [1, 1], [0, 1]], { mat: MAT.tank, color: hex(0x77706a), normal: [0, up, 0] });
      }
    }
    // Piers 61 m apart, sharp-ended against the current.
    for (let d = 10; d < L; d += 61) {
      const c = q(d, 0), { dir } = at(line, cum, d), s = perp(dir), t = w.tileAt(c[0], c[1]);
      if (!own(c)) continue;
      const ring = (h: number, e: number): P[] => [[-h, -e], [-h, e], [-h * 0.6, e * 1.9], [0, e * 2.6], [h * 0.6, e * 1.9], [h, e], [h, -e], [h * 0.6, -e * 1.9], [0, -e * 2.6], [-h * 0.6, -e * 1.9]].map(([a, b]) => add(c, add(scale(dir, a), scale(s, b * (half / 4.6)))));
      const masonry: RGB = [0.5, 0.42, 0.35];
      w.prism(t, ring(2.7, 3.1), -0.3, 1.1, { mat: MAT.oldstone, color: scaleC(masonry, 0.72), ...(far ? {} : { collide: SURF.kerb }) });
      w.prism(t, ring(2.1, 2.7), 1.1, 5.0, { mat: MAT.oldstone, color: masonry, noTop: true, ...(far ? {} : { collide: SURF.kerb }) });
      w.prism(t, ring(2.5, 2.95), 5.0, 5.45, { mat: MAT.oldstone, color: scaleC(masonry, 1.15) });
      if (!far) stats.piers++;
    }
  }
}
const scale3 = (a: readonly number[], k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const norm3 = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** The ITO barrage a kilometre further down, on the skyline: a row of gates under a road. */
function barrage(sky: TileWorld, L: (p: XZ) => P, own: (p: P) => boolean) {
  const home = L([-7950, 4260]);
  if (!own(home)) return;
  const t = sky.tileAt(home[0], home[1]), a = L([-7090, 3108]), b = L([-7500, 3108]), n = 24, d = sub(b, a), yaw = Math.atan2(d[0], d[1]), grey = hex(0x8f8b82);
  for (let i = 0; i <= n; i++) {
    const p = add(a, scale(d, i / n));
    sky.box(t, [p[0], 5, p[1]], [5, 5, 1.3], yaw, { mat: MAT.tank, color: grey });
    if (i < n) {
      const g = add(a, scale(d, (i + 0.5) / n));
      sky.box(t, [g[0], 3.2, g[1]], [0.4, 3.2, dist(a, b) / n / 2], yaw, { mat: MAT.tank, color: hex(0x56625f) });
    }
  }
  const m = scale(add(a, b), 0.5);
  sky.box(t, [m[0], 10.6, m[1]], [5.5, 0.6, dist(a, b) / 2 + 30], yaw, { mat: MAT.tank, color: grey });
}

/** Where a car starts at a ghat: on its terrace, facing the river. */
export function ghatSpot(i: number, off: P) {
  const g = GHATS[i], west = dense(YAMUNA.west, 16);
  let k = 0;
  west.forEach((p, j) => { if (dist(p, g.at) < dist(west[k], g.at)) k = j; });
  const cum = cumulative(west as P[]), a = at(west as P[], cum, cum[k] - g.len / 2).p, b = at(west as P[], cum, cum[k] + g.len / 2).p, v = scale(perp(norm(sub(b, a))), LAND.west), p = add(west[k], scale(v, 13));
  return { name: g.name, x: +(p[0] - off[0]).toFixed(2), y: 1.98, z: +(p[1] - off[1]).toFixed(2), yaw: +Math.atan2(-v[0], -v[1]).toFixed(4), look: [Math.round(p[0] - v[0] * 160 - off[0]), Math.round(p[1] - v[1] * 160 - off[1])] as P };
}

/** Plain houses across the river, past the embankment: seen over the trees, never reached. [outline, height] in the part's metres. */
export function farTown(off: P, net: RoadNet): { poly: P[]; height: number }[] {
  const out: { poly: P[]; height: number }[] = [], r = mulberry32(110031), line = dense(YAMUNA.east, 16), bund = beside(line, LAND.east);
  bund.forEach((p, i) => {
    if (p[1] < 3700 || p[1] > 7300 || p[0] > -6700 || i % 3) return;
    const b = beside(line, LAND.east * 100)[i], v = norm(sub(b, p)), u = perp(v);
    for (const d of [62, 95, 135, 190, 260, 350, 460]) {
      if (r() < 0.34) continue;
      const c = add(p, add(scale(v, d + r() * 22), scale(u, (r() - 0.5) * 34))), w = 6 + r() * 11, h = 6 + r() * 9;
      if (nearDeck(net, sub(c, off), 24)) continue;
      out.push({ poly: [[-w, -h], [w, -h], [w, h], [-w, h]].map(([a, e]) => [c[0] + u[0] * a + v[0] * e - off[0], c[1] + u[1] * a + v[1] * e - off[1]]), height: Math.round(8 + r() * 9 + (d > 180 && r() < 0.2 ? 14 : 0)) });
    }
  });
  return out;
}

/** The map's own bits: the sand along both banks as outlines for the map screens and the ground far off. */
export function sandAreas(off: P): P[][] {
  return ([['west', 26], ['east', BUND + 6]] as const).map(([k, d]) => {
    const l = YAMUNA[k].filter((p) => p[0] < -6340 && p[1] > 3000);
    return [...beside(l, -LAND[k] * 2), ...beside(l, LAND[k] * d).reverse()].map((p): P => [p[0] - off[0], p[1] - off[1]]);
  });
}
