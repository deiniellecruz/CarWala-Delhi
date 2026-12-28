/**
 * The circuit's ground as triangles: what is drawn (Circuit.ts) and what is driven on (colliders) come from the same
 * strips along the lap, so that they cannot drift apart. No three.js: scripts/circuit/check.ts drives on it too.
 *
 * Everything is a grid of rows across the lap (at some s) and columns (metres outside the white line). Strips next to
 * each other share their edge's points exactly, so there are no gaps for a wheel to fall through.
 */
import type { Track, TrackPoint } from './Track.ts';

export interface Mesh { pos: Float32Array; idx: Uint32Array; /** Extra numbers per vertex, by name. */ extra: Record<string, { size: number; data: Float32Array | Uint8Array }>; /** First index of every section along the lap, then the total. */ sections: Uint32Array }

/** Paint on the run-off, by what stands there in the real place. */
export const FAN = { none: 0, green: 1, teal: 2, orange: 3, white: 4 } as const;
/** s0, s1, side, kind, first and last metre from the white line. */
export const FANS: { a: number; b: number; side: 1 | -1; kind: number }[] = [
  { a: 238, b: 330, side: 1, kind: FAN.green }, { a: 585, b: 735, side: 1, kind: FAN.green }, { a: 1850, b: 1975, side: 1, kind: FAN.teal }, { a: 2470, b: 2640, side: -1, kind: FAN.white },
  { a: 3170, b: 3560, side: 1, kind: FAN.orange }, { a: 4175, b: 4400, side: 1, kind: FAN.teal }, { a: 4600, b: 4715, side: -1, kind: FAN.green },
];

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Where across the lap the rows stand: close together in bends and over crests. `fine` for the colliders. */
export function rowsOf(track: Track, fine: boolean): number[] {
  const rows: number[] = [], a = track.at(0), b = track.at(0), L = track.length, stops = [...track.pit.wall, track.pit.enter, track.pit.exit].map((v) => track.wrap(v)).sort((x, y) => x - y);
  for (let s = 0; s < L - 0.4;) {
    rows.push(s);
    track.at(s, a); track.at(s + 4, b);
    const kv = Math.abs(b.slope - a.slope) / 4, k = Math.max(Math.abs(a.k), Math.abs(b.k));
    let d = Math.min(fine ? 2 : 5, Math.sqrt(0.14 / Math.max(k, 1e-6)), Math.sqrt((fine ? 0.004 : 0.012) / Math.max(kv, 1e-6)), 0.12 / Math.max(1e-6, Math.abs(b.bank - a.bank)));
    d = Math.max(fine ? 1 : 1.4, d);
    const stop = stops.find((q) => q > s + 0.05 && q < s + d * 1.4);
    s = stop ?? (s + d > L - 0.7 ? L : s + d);
  }
  rows.push(L);
  return rows;
}

/** The speed of a quick race car along the lap: where it brakes, tyres leave their marks. */
export function wearAlong(track: Track, step = 4) {
  const n = Math.round(track.length / step), v = new Float32Array(n), q = { d: 0, v: 0 };
  for (let i = 0; i < n; i++) v[i] = Math.min(88, track.line(i * step, q).v * 1.55);
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < n; i++) { const p = v[(i + n - 1) % n]; v[i] = Math.min(v[i], Math.sqrt(p * p + 2 * step * Math.max(1.5, 11 - p * 0.105))); }
    for (let i = n - 1; i >= 0; i--) { const p = v[(i + 1) % n]; v[i] = Math.min(v[i], Math.sqrt(p * p + 2 * step * 24)); }
  }
  const brake = new Float32Array(n), side = new Float32Array(n), a = track.at(0);
  for (let i = 0; i < n; i++) {
    const p = v[(i + 1) % n];
    brake[i] = Math.min(1, Math.max(0, (v[i] * v[i] - p * p) / (2 * step) - 3) / 16);
    side[i] = Math.min(1, (v[i] * v[i] * Math.abs(track.at(i * step, a).k)) / 24);
  }
  const at = (t: Float32Array, s: number) => { const f = track.wrap(s) / step, i = Math.floor(f) % n, u = f - Math.floor(f); return t[i] + (t[(i + 1) % n] - t[i]) * u; };
  return { speed: (s: number) => at(v, s), brake: (s: number) => at(brake, s), side: (s: number) => at(side, s) };
}

export interface Shape {
  /** Track, run-off and pit lane. a: s, d, wl, wr (in the pit lane u, d there, its left and right width). b: racing line's d, asphalt out to, kerb width, how low the ground lies (water stays) 0..1. c: rubber, braking, fan / 8, 1 = pit lane. */
  paved: Mesh;
  /** Grass and gravel. a: metres outside the white line, gravel from, gravel to (0: none), s. */
  soft: Mesh;
  /** a: s, 0..1 across, width, kind. */
  kerbs: Mesh;
}

/** Collects rows of vertices and joins them up. */
class Net {
  pos: number[] = []; idx: number[] = []; cols: number[][] = []; starts: number[] = [];
  readonly sizes: number[];
  constructor(sizes: number[]) { this.sizes = sizes; this.cols = sizes.map(() => []); }
  get count() { return this.pos.length / 3; }
  put(x: number, y: number, z: number, ...extra: number[][]) {
    this.pos.push(x, y, z);
    for (let i = 0; i < extra.length; i++) for (let j = 0; j < this.sizes[i]; j++) this.cols[i].push(extra[i][j]);
    return this.pos.length / 3 - 1;
  }
  /** Two rows of the same number of points, each from left to right: faces up. */
  join(a: number[], b: number[]) {
    for (let i = 0; i + 1 < a.length; i++) {
      const p = a[i], q = a[i + 1], r = b[i], t = b[i + 1];
      this.tri(p, q, r); this.tri(q, t, r);
    }
  }
  tri(a: number, b: number, c: number) {
    const P = this.pos, ux = P[b * 3] - P[a * 3], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vz = P[c * 3 + 2] - P[a * 3 + 2];
    if (Math.abs(uz * vx - ux * vz) < 1e-4) return; // no area (columns that meet)
    this.idx.push(a, b, c);
  }
  mesh(names: string[], bytes: string[] = []): Mesh {
    const extra: Mesh['extra'] = {};
    names.forEach((n, i) => (extra[n] = { size: this.sizes[i], data: bytes.includes(n) ? Uint8Array.from(this.cols[i], (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)) : Float32Array.from(this.cols[i]) }));
    return { pos: Float32Array.from(this.pos), idx: Uint32Array.from(this.idx), extra, sections: Uint32Array.from([...this.starts, this.idx.length]) };
  }
}

export const SECTION = 110;
export const sectionsOf = (track: Track) => Math.round(track.length / SECTION);

/** Everything on the ground between the barriers and a little behind them. `sink`: how far the soft ground is tucked under the asphalt's edge. */
export function groundShape(track: Track, fine = false): Shape {
  const rows = rowsOf(track, fine), P = new Net([4, 4, 4]), S = new Net([4]), wear = wearAlong(track), parts = sectionsOf(track), L = track.length;
  const p = track.at(0), ahead = track.at(0), back = track.at(0), vl = track.verge(0, 1), vr = track.verge(0, -1), ln = { d: 0, v: 0 }, lane = { near: 0, far: 0, wall: 0 }, ap = { wall: 0, end: 0 }, pl = { u: 0, d: 0 };
  let was: { track: number[]; lane: number[] | null; soft: number[][] } | null = null, part = 0;
  P.starts.push(0); S.starts.push(0);
  const X = (q: TrackPoint, d: number) => q.x + q.dz * d, Z = (q: TrackPoint, d: number) => q.z - q.dx * d;
  const beside = rows.map((s) => track.laneAt(s) !== null);
  for (let n = 0; n < rows.length; n++) {
    const s = rows[n];
    while (part + 1 < parts && s > ((part + 1) * L) / parts && was) { part++; P.starts.push(P.idx.length); S.starts.push(S.idx.length); }
    track.at(s, p); track.verge(s, 1, vl); track.verge(s, -1, vr); track.line(s, ln);
    const q = { ...p }, here = track.laneAt(s, lane), tip = here && (!beside[n - 1] || !beside[n + 1]);
    if (tip) lane.near = lane.far; // the lane begins and ends in a point, at its far edge, where the asphalt narrows away from it
    // low ground: the bottom of a dip, and the low side of the road
    track.at(s + 25, ahead); track.at(s - 25, back);
    const dip = Math.min(1, Math.max(0, ahead.y + back.y - 2 * p.y) / 0.9) * smooth(1.4 - Math.abs(p.slope) * 60);
    const brk = wear.brake(s), rub = Math.min(1, 0.55 + 0.35 * wear.side(s) + 0.4 * brk);
    const point = (net: Net, d: number, drop: number, ...extra: number[][]) => { const x = X(q, d), z = Z(q, d); return net.put(x, track.heightAt(s, d, x, z) - drop, z, ...extra); };
    const fanOf = (side: 1 | -1) => FANS.find((f) => f.side === side && s >= f.a && s <= f.b)?.kind ?? 0;
    // asphalt: how far out on either side
    const out = (v: typeof vl, side: 1 | -1) => {
      let a = Math.max(v.asphalt, v.kerb > 0.05 ? v.kerb + 1.3 * Math.min(1, v.kerb) : 0, 0.3);
      if (side < 0) {
        if (here) a = tip ? lane.near : Math.min(a, lane.near);
        else for (const [e, w] of [[track.pit.enter, 1], [track.pit.exit, -1]] as const) { const t = track.delta(s, e) * w; if (t > 0 && t < 40) a = Math.max(a, track.laneAt(e + w * 4)!.far * smooth(1 - t / 40)); }
      }
      return Math.min(a, v.wall - 0.4);
    };
    const al = out(vl, 1), ar = out(vr, -1);
    const A = (d: number) => [s, d, q.wl, q.wr], low = (d: number) => Math.min(1, dip + (0.5 * Math.max(0, -d * Math.sign(q.bank))) / 8), B = (d: number) => [ln.d, d >= 0 ? al : ar, d >= 0 ? vl.kerb : vr.kerb, low(d)];
    const C = (d: number) => [rub, brk, (d > q.wl - 0.01 ? fanOf(1) : d < 0.01 - q.wr ? fanOf(-1) : 0) / 8, 0];
    // (The fan's number belongs to a side: the line's own vertices are doubled so that it does not bleed on to the track.)
    const track1: number[] = [];
    const side = (e: number, sd: 1 | -1) => { const d = sd * ((sd > 0 ? q.wl : q.wr) + e); return point(P, d, 0, A(d), B(d), [rub, brk, fanOf(sd) / 8, 0]); };
    const mid = (d: number) => point(P, d, 0, A(d), B(d), C(0));
    const mids = [0.18, 0.36, 0.58, 1], span = (a: number, t: number) => Math.min(a, 3) + Math.max(0, a - 3) * t;
    for (let i = 3; i >= 0; i--) track1.push(side(span(al, mids[i]), 1));
    track1.push(side(Math.min(al, 3), 1), side(0, 1), mid(q.wl), mid(0), mid(-q.wr), side(0, -1), side(Math.min(ar, 3), -1));
    for (let i = 0; i < 4; i++) track1.push(side(span(ar, mids[i]), -1));
    // pit lane
    let lane1: number[] | null = null;
    if (here) {
      lane1 = [0, 0.25, 0.5, 0.75, 1].map((t) => {
        const d = -q.wr - (lane.near + (lane.far - lane.near) * t), l = track.pit.locate(X(q, d), Z(q, d), pl) ?? { u: s > L / 2 ? 0 : track.pit.length, d: 4 - 8 * t };
        return point(P, d, 0, [l.u, t === 0 ? Math.max(l.d, 0) : l.d, track.pit.left, track.pit.width(l.u)], [0, 0, 0, 0.3], [0.35, 0, 0, 1]);
      });
    }
    // grass and gravel
    const soft1: number[][] = [];
    const strip = (sd: 1 | -1, from: number, v: typeof vl | null, wall: number, end: number) => {
      // from: where the asphalt ends; tucked under it by 40 cm
      const w = sd > 0 ? q.wl : q.wr, g0 = v && v.gravel > 0 ? Math.max(from, v.asphalt) : 0, g1 = v ? v.gravel : 0, W = Math.max(wall, from + 0.2), row: number[] = [];
      const put = (e: number, drop: number) => row.push(point(S, sd * (w + e), drop, [e, g0, g1, s]));
      put(Math.max(0, from - 0.4), from > 0.45 ? 0.05 : 0.02); put(from, 0);
      // (Columns on the gravel's edges: the colliders are cut there.)
      const gr = g1 > g0 + 1 && g1 < W;
      if (gr) for (const e of [(g0 + g1) / 2, g1, g1 + (W - g1) * 0.35, g1 + (W - g1) * 0.7, W]) put(e, 0);
      else for (const t of [0.12, 0.33, 0.55, 0.78, 1]) put(from + (W - from) * t, 0);
      if (end > W + 0.6) { put(W + (end - W) * 0.4, 0); put(W + (end - W) * 0.8, 0); put(end, 0.5); } else { put(W, 0); put(W, 0); put(W, 0); }
      if (sd < 0) return row;
      return row.reverse();
    };
    track.apron(s, 1, ap);
    soft1.push(strip(1, al, vl, ap.wall - q.wl, ap.end - q.wl));
    track.apron(s, -1, ap);
    if (here) { soft1.push(strip(-1, ar, vr, lane.near, 0)); soft1.push(strip(-1, lane.far, null, ap.wall - q.wr, ap.end - q.wr)); }
    else soft1.push(strip(-1, ar, vr, ap.wall - q.wr, ap.end - q.wr));
    if (was) {
      P.join(was.track, track1);
      if (was.lane && lane1) P.join(was.lane, lane1);
      if (was.soft.length === soft1.length) was.soft.forEach((r, i) => S.join(r, soft1[i]));
      // where the lane begins or ends the verge splits in two (its near part has no width there)
      else { const one = was.soft.length < soft1.length; S.join(was.soft[0], soft1[0]); S.join(one ? was.soft[1] : was.soft[2], one ? soft1[2] : soft1[1]); }
    }
    was = { track: track1, lane: lane1, soft: soft1 };
  }
  return { paved: P.mesh(['a', 'b', 'c'], ['c']), soft: S.mesh(['a']), kerbs: kerbShape(track, fine) };
}

/**
 * Kerbs: a low ramp up from the white line to 3.5 cm with ridges across, a drop behind; at the slow corners' insides a
 * raised strip after it. The colliders have the ridges, the picture draws them.
 */
export function kerbShape(track: Track, fine: boolean): Mesh {
  const K = new Net([4]), p = track.at(0);
  const runs = [...track.kerbs].sort((a, b) => a.a - b.a);
  for (const k of runs) {
    K.starts.push(K.idx.length);
    let was: number[] | null = null;
    const n = Math.max(2, Math.ceil((k.b - k.a) / (fine ? 0.45 : 1.2)));
    for (let i = 0; i <= n; i++) {
      const s = k.a + ((k.b - k.a) * i) / n, w = k.w * Math.min(1, (s - k.a) / 5, (k.b - s) / 5), up = Math.min(1, (s - k.a) / 6, (k.b - s) / 6);
      track.at(s, p);
      const ridge = fine ? (i % 2 ? 0.012 : 0) : 0, edge = k.side > 0 ? p.wl : p.wr, row: number[] = [];
      const put = (e: number, h: number, v: number) => { const d = k.side * (edge + e), x = p.x + p.dz * d, z = p.z - p.dx * d; row.push(K.put(x, track.heightAt(s, d, x, z) + h * up, z, [s, v, w, k.kind])); };
      put(-0.02, -0.004, 0); put(w * 0.3, 0.018 + ridge * 0.6, 0.3); put(w * 0.75, 0.034 + ridge, 0.75); put(w, 0.032 + ridge, 1);
      if (k.kind) { put(w + 0.08, 0.075, 1.2); put(w + 0.3, 0.085, 1.5); put(w + 0.5, 0.04, 1.8); }
      put(w + (k.kind ? 0.6 : 0.12), -0.01, k.kind ? 2 : 1.1);
      if (k.side > 0) row.reverse();
      if (was) K.join(was, row);
      was = row;
    }
  }
  return K.mesh(['a']);
}

/** A line of barrier: points on its face towards the road, m of height, and which way is the road (+1: the road is to the right of the way it runs). */
export interface WallRun { side: 1 | -1; /** s of each point (ahead of the line past it). */ s: number[]; x: number[]; y: number[]; z: number[]; /** Unit vector away from the road. */ nx: number[]; nz: number[]; kind: 'track' | 'pitwall' | 'pitside' }

/** The barriers' lines: left all the way round, right in one piece from the pit wall's end to its beginning, the pit wall, and the lane's far side. */
export function wallRuns(track: Track): WallRun[] {
  const rows = rowsOf(track, false), L = track.length, [w0, w1] = track.pit.wall, h = track.step, p = track.at(0), lane = { near: 0, far: 0, wall: 0 };
  const run = (side: 1 | -1, list: number[], kind: WallRun['kind'], at: (s: number) => number): WallRun => {
    const r: WallRun = { side, s: [], x: [], y: [], z: [], nx: [], nz: [], kind };
    for (const s of list) {
      const w = at(s);
      track.at(s, p);
      const d = side * w, x = p.x + p.dz * d, z = p.z - p.dx * d;
      r.s.push(s); r.x.push(x); r.z.push(z); r.y.push(track.heightAt(track.wrap(s), d, x, z)); r.nx.push(p.dz * side); r.nz.push(-p.dx * side);
    }
    return r;
  };
  const between = (a: number, b: number) => [a, ...rows.flatMap((s) => [s, s + L]).filter((s) => s > a + 0.5 && s < b - 0.5).sort((x, y) => x - y).filter((s, i, l) => !i || s - l[i - 1] > 0.3), b];
  return [
    run(1, rows, 'track', (s) => track.wall(s, 1)),
    run(-1, between(w1 + h, w0 - h), 'track', (s) => track.wall(s, -1)),
    run(-1, between(w0, w1 + L), 'pitwall', (s) => track.wall(s, -1)),
    run(-1, between(w0 - h, w1 + L + h), 'pitside', (s) => { track.at(s, p); const l = track.laneAt(s, lane); return l ? l.wall + p.wr : track.wall(s, -1); }),
  ];
}

/** A run as a closed solid `thick` m deep, from 0.6 m under the ground to `high` over it. */
export function wallSolid(r: WallRun, thick: number, high: number): { pos: Float32Array; idx: Uint32Array } {
  const n = r.x.length, pos: number[] = [], idx: number[] = [], loop = r.side > 0 && r.kind === 'track', m = loop ? n - 1 : n;
  for (let i = 0; i < m; i++) for (const [o, y] of [[0, -0.6], [0, high], [thick, high], [thick, -0.6]]) pos.push(r.x[i] + r.nx[i] * o, r.y[i] + y, r.z[i] + r.nz[i] * o);
  const face = (a: number, b: number, c: number, d: number) => (r.side > 0 ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d));
  for (let i = 0; i < (loop ? m : m - 1); i++) { const a = i * 4, b = ((i + 1) % m) * 4; for (let q = 0; q < 4; q++) face(a + q, a + ((q + 1) % 4), b + ((q + 1) % 4), b + q); }
  if (!loop) { const e = (m - 1) * 4; face(0, 3, 2, 1); face(e, e + 1, e + 2, e + 3); }
  return { pos: Float32Array.from(pos), idx: Uint32Array.from(idx) };
}

export interface Solid { pos: Float32Array; idx: Uint32Array; ground: 'asphalt' | 'grass' | 'gravel' | 'kerb' | 'wall' | 'tyres' }

/** What the cars drive on and into. */
export function solids(track: Track): Solid[] {
  const g = groundShape(track, true), out: Solid[] = [{ pos: g.paved.pos, idx: g.paved.idx, ground: 'asphalt' }, { pos: g.kerbs.pos, idx: g.kerbs.idx, ground: 'kerb' }];
  const a = g.soft.extra.a.data, I = g.soft.idx, grass: number[] = [], gravel: number[] = [];
  for (let i = 0; i < I.length; i += 3) {
    let e = 0, g1 = 0;
    for (let q = 0; q < 3; q++) { e += a[I[i + q] * 4]; g1 += a[I[i + q] * 4 + 2]; }
    (g1 > 6 && e < g1 ? gravel : grass).push(I[i], I[i + 1], I[i + 2]);
  }
  for (const [list, ground] of [[grass, 'grass'], [gravel, 'gravel']] as const) {
    // only the points it uses
    const at = new Map<number, number>(), pos: number[] = [], idx = new Uint32Array(list.length);
    list.forEach((v, i) => { let n = at.get(v); if (n === undefined) { at.set(v, (n = pos.length / 3)); pos.push(g.soft.pos[v * 3], g.soft.pos[v * 3 + 1], g.soft.pos[v * 3 + 2]); } idx[i] = n; });
    out.push({ pos: Float32Array.from(pos), idx, ground });
  }
  for (const r of wallRuns(track)) out.push({ ...wallSolid(r, 0.5, 4.5), ground: 'wall' });
  return out;
}

/** What a stretch of barrier is made of (attribute a.z of the barrier mesh). */
export const WALL = { concrete: 0, rail: 1, tyres: 2, picture: 3, steel: 4, pit: 5, boards: 6 } as const;
/** Stretches of rail with advertising in front of them: from, to, side. */
const BOARDS: [number, number, 1 | -1][] = [[262, 330, -1], [690, 760, -1], [860, 1010, 1], [1120, 1260, 1], [1400, 1520, 1], [1600, 1730, -1], [2080, 2200, 1], [2260, 2360, -1], [3010, 3100, 1], [3640, 3730, -1], [4060, 4130, 1], [4450, 4540, 1]];
/** Braking distances before these corners, from the point where one turns in. */
const BRAKING: [number, number[]][] = [[1, [200, 150, 100, 50]], [3, [100, 50]], [4, [300, 200, 100, 50]], [5, [100, 50]], [8, [100, 50]], [10, [100, 50]], [13, [100, 50]], [15, [100, 50]], [16, [200, 100, 50]]];
/** Pictures of the sign sheet, in its order: corners 1 to 16, then distances. */
export const SIGN_DISTANCES = [300, 200, 150, 100, 50] as const;

/** Barriers and everything that stands on or beside them. Barrier: a = metres along, metres up, WALL kind, a random number. Fence: a = metres along, metres up. */
export function barrierShape(track: Track): { barrier: Mesh; fence: Mesh } {
  const B = new Net([3, 4]), F = new Net([3, 2]), L = track.length, parts = sectionsOf(track), v = track.verge(0, 1), box0 = track.pit.box(0).u - 13, box9 = track.pit.box(track.pit.boxes - 1).u + 13;
  const buckets: { b: number[]; f: number[] }[] = Array.from({ length: parts }, () => ({ b: [], f: [] }));
  let part = 0;
  // (Faces are sorted into sections at the end: the barriers' lines run round one after another.)
  const quad = (N: Net, into: number[], p: number[][], n: number[], a: number[][]) => { const o = p.map((q, i) => N.put(q[0], q[1], q[2], n, a[i])); into.push(o[0], o[1], o[2], o[0], o[2], o[3]); };
  const styleAt = (r: WallRun, s: number, x: number, z: number): number => {
    if (r.kind === 'pitwall') return WALL.pit;
    if (r.kind === 'pitside') { const l = track.pit.locate(x + r.nx[0] * -4, z + r.nz[0] * -4); return l && l.u > box0 && l.u < box9 ? -1 : WALL.concrete; }
    if (r.side > 0 && (s > 4860 || s < 190)) return WALL.concrete;
    if (BOARDS.some(([a, b, sd]) => sd === r.side && s >= a && s <= b)) return WALL.boards;
    track.verge(s, r.side, v);
    return v.asphalt > 8 || v.gravel > 0 ? WALL.tyres : r.side < 0 && track.laneAt(s) ? WALL.concrete : WALL.rail;
  };
  for (const r of wallRuns(track)) {
    let u = 0, post = 0;
    for (let i = 0; i + 1 < r.x.length; i++) {
      const s = track.wrap((r.s[i] + r.s[i + 1]) / 2), len = Math.hypot(r.x[i + 1] - r.x[i], r.z[i + 1] - r.z[i]), kind = styleAt(r, s, (r.x[i] + r.x[i + 1]) / 2, (r.z[i] + r.z[i + 1]) / 2);
      part = Math.min(parts - 1, Math.floor((s / L) * parts));
      const q = buckets[part], u1 = u + len, rnd = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      if (kind >= 0) {
        const high = kind === WALL.rail ? 0.98 : kind === WALL.tyres ? 1.15 : kind === WALL.pit ? 1.1 : kind === WALL.boards ? 1.05 : 1.05, deep = kind === WALL.rail ? 0.12 : kind === WALL.tyres ? 1.1 : kind === WALL.boards ? 0.18 : 0.42;
        const at = (j: number, o: number, y: number) => [r.x[j] + r.nx[j] * o, r.y[j] + y, r.z[j] + r.nz[j] * o], low = kind === WALL.rail ? 0.18 : -0.35, way = r.side; // (so that writing on the right reads from left to right too)
        const N = [-r.nx[i], 0, -r.nz[i]], A = (w: number, y: number) => [w * way, y, kind, rnd];
        // seen from the road its right end comes first on the left side of the track
        const f = (p: number[][], n: number[], a: number[][]) => (r.side > 0 ? quad(B, q.b, p, n, a) : quad(B, q.b, [p[1], p[0], p[3], p[2]], n, [a[1], a[0], a[3], a[2]]));
        f([at(i, 0, low), at(i + 1, 0, low), at(i + 1, 0, high), at(i, 0, high)], N, [A(u, low), A(u1, low), A(u1, high), A(u, high)]);
        const T = kind === WALL.pit || kind === WALL.boards || kind === WALL.rail ? (kind === WALL.pit ? WALL.concrete : WALL.steel) : kind, C = (w: number, y: number) => [w, y, T, rnd];
        f([at(i, 0, high), at(i + 1, 0, high), at(i + 1, deep, high), at(i, deep, high)], [0, 1, 0], [C(u, high), C(u1, high), C(u1, high + deep), C(u, high + deep)]);
        f([at(i + 1, deep, low), at(i, deep, low), at(i, deep, high), at(i + 1, deep, high)], [r.nx[i], 0, r.nz[i]], [C(u1, low), C(u, low), C(u, high), C(u1, high)]);
        const fenced = kind === WALL.tyres || (kind === WALL.concrete && r.kind === 'track'), o = deep + 0.12;
        if (fenced) {
          const h = [0, 3.1, 3.9], back = [o, o, o - 0.55];
          for (let k = 0; k < 2; k++) quad(F, q.f, [at(i, back[k], h[k]), at(i + 1, back[k], h[k]), at(i + 1, back[k + 1], h[k + 1]), at(i, back[k + 1], h[k + 1])], N, [[u, h[k]], [u1, h[k]], [u1, h[k + 1]], [u, h[k + 1]]]);
        }
        // short posts every 4 m behind the rails (the fence's own tall ones are in its picture: nothing flickers far off)
        if (kind === WALL.rail || kind === WALL.boards) for (; post < u1; post += 4) {
          if (post < u) continue;
          const t = (post - u) / len, x = r.x[i] + (r.x[i + 1] - r.x[i]) * t, y = r.y[i] + (r.y[i + 1] - r.y[i]) * t, z = r.z[i] + (r.z[i + 1] - r.z[i]) * t, nx = r.nx[i], nz = r.nz[i], tx = -nz, tz = nx, w = 0.045;
          const bar = (o0: number, y0: number, o1: number, y1: number) => {
            // two crossed blades are enough for something 9 cm wide
            const P = (o: number, yy: number, a: number, b: number) => [x + nx * (o + b) + tx * a, y + yy, z + nz * (o + b) + tz * a], S4 = (yy: number) => [post, yy, WALL.steel, 0.5];
            quad(B, q.b, [P(o0, y0, -w, 0), P(o0, y0, w, 0), P(o1, y1, w, 0), P(o1, y1, -w, 0)], N, [S4(y0), S4(y0), S4(y1), S4(y1)]);
            quad(B, q.b, [P(o0, y0, 0, -w), P(o0, y0, 0, w), P(o1, y1, 0, w), P(o1, y1, 0, -w)], [tx, 0, tz], [S4(y0), S4(y0), S4(y1), S4(y1)]);
          };
          bar(deep + 0.06, -0.3, deep + 0.06, kind === WALL.rail ? 0.92 : 0.8);
        }
      }
      while (post < u1) post += 4;
      u = u1;
    }
  }
  // boards at the side of the road: the corners' numbers, braking distances
  const p = track.at(0);
  const sign = (s: number, side: 1 | -1, tile: number, size: number) => {
    s = track.wrap(s); track.at(s, p);
    const out = Math.min(3.4, track.wall(s, side) - (side > 0 ? p.wl : p.wr) - 0.8), d = side * ((side > 0 ? p.wl : p.wr) + out), x = p.x + p.dz * d, z = p.z - p.dx * d, y = track.heightAt(s, d, x, z), rx = -p.dz, rz = p.dx, w = size / 2;
    const col = tile % 8, row = Math.floor(tile / 8), u0 = (col + 0.02) / 8, v0 = 1 - (1664 + row * 128 + 126) / 2048, dv = 124 / 2048, bu = (5 + 0.02) / 8, bv = 1 - (1664 + 2 * 128 + 126) / 2048, b = buckets[Math.min(parts - 1, Math.floor((s / L) * parts))].b, up = 0.45;
    // its face looks back down the road, bare boards on battens the other way (tile 21)
    const P = (a: number, h: number, f = 0) => [x + rx * a + p.dx * f, y + h, z + rz * a + p.dz * f], N = [-p.dx, 0, -p.dz], S = [0, 0, WALL.steel, 0.5];
    quad(B, b, [P(-w, up), P(w, up), P(w, up + size), P(-w, up + size)], N, [[u0, v0, WALL.picture, 0], [u0 + 0.96 / 8, v0, WALL.picture, 0], [u0 + 0.96 / 8, v0 + dv, WALL.picture, 0], [u0, v0 + dv, WALL.picture, 0]]);
    quad(B, b, [P(w, up, 0.03), P(-w, up, 0.03), P(-w, up + size, 0.03), P(w, up + size, 0.03)], [p.dx, 0, p.dz], [[bu, bv, WALL.picture, 0], [bu + 0.96 / 8, bv, WALL.picture, 0], [bu + 0.96 / 8, bv + dv, WALL.picture, 0], [bu, bv + dv, WALL.picture, 0]]);
    for (const a of [-w * 0.7, w * 0.7]) quad(B, b, [P(a - 0.03, -0.1, 0.02), P(a + 0.03, -0.1, 0.02), P(a + 0.03, up, 0.02), P(a - 0.03, up, 0.02)], N, [S, S, S, S]);
  };
  for (const c of track.corners) { const away = -c.dir as 1 | -1; if (c.n !== 11) sign(c.s - 22, away, c.n - 1, 0.95); }
  for (const [n, list] of BRAKING) { const c = track.corners[n - 1], turnIn = c.s - 32; for (const m of list) sign(turnIn - m, -c.dir as 1 | -1, 16 + SIGN_DISTANCES.indexOf(m as 300), 1.15); }
  for (const b of buckets) { B.starts.push(B.idx.length); F.starts.push(F.idx.length); for (const i of b.b) B.idx.push(i); for (const i of b.f) F.idx.push(i); }
  return { barrier: B.mesh(['normal', 'a']), fence: F.mesh(['normal', 'a']) };
}

/** The open land out to the horizon as a coarse sheet, lower than the ground drawn along the lap wherever that lies over it. In blocks of cells, for leaving out what is not in sight. */
export function landShape(track: Track): Mesh & { blocks: { x: number; z: number; r: number }[] } {
  const CELL = 14, { x0, z0, x1, z1 } = track.bounds(230), lines = (a: number, b: number) => { const n = Math.round((b - a) / CELL), l = Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n); return [a - 2300, a - 900, a - 380, a - 170, a - 70, a - 25, ...l, b + 25, b + 70, b + 170, b + 380, b + 900, b + 2300]; };
  const xs = lines(x0, x1), zs = lines(z0, z1), N = new Net([4]), q = { s: 0, d: 0, on: 'grass' as const }, ap = { wall: 0, end: 0 }, blocks: { x: number; z: number; r: number }[] = [];
  for (const z of zs) for (const x of xs) {
    track.locate(x, z, undefined, q);
    const p = track.at(q.s), d = Math.abs(q.d);
    track.apron(q.s, q.d >= 0 ? 1 : -1, ap);
    const past = d - ap.end, y = track.heightAt(q.s, q.d, x, z);
    N.put(x, past > 0 ? y : y - 0.3 * (1 - smooth((past + 3) / 3)) - 0.9 * Math.min(1, -past / CELL), z, [d - (q.d >= 0 ? p.wl : p.wr) + 40, 0, 0, q.s]);
  }
  const W = xs.length, H = zs.length, B = 16;
  for (let j = 0; j + 1 < H; j += B) for (let i = 0; i + 1 < W; i += B) {
    N.starts.push(N.idx.length);
    const j1 = Math.min(H - 1, j + B), i1 = Math.min(W - 1, i + B);
    for (let b = j; b < j1; b++) for (let a = i; a < i1; a++) { const v = b * W + a; N.idx.push(v, v + W, v + 1, v + 1, v + W, v + W + 1); }
    blocks.push({ x: (xs[i] + xs[i1]) / 2, z: (zs[j] + zs[j1]) / 2, r: Math.hypot(xs[i1] - xs[i], zs[j1] - zs[j]) / 2 + 15 });
  }
  return { ...N.mesh(['a']), blocks };
}

/** Adds smooth normals (the average of the faces round each point, by their size). */
export function withNormals<M extends Mesh>(m: M): M {
  const P = m.pos, I = m.idx, N = new Float32Array(P.length);
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const v of [a, b, c]) { N[v] += x; N[v + 1] += y; N[v + 2] += z; }
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]); if (l) { N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; } else N[i + 1] = 1; }
  m.extra.normal = { size: 3, data: N };
  return m;
}
