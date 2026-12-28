import { getFile } from '../util/files.ts';
/**
 * The circuit as numbers: centre line, widths, heights, racing line, grid, pit lane and what lies beside the road.
 * No three.js: the headless checks, the bots and the referee use it too. Built by scripts/circuit/build.ts.
 *
 * `s` metres along the lap from the start/finish line in race direction, `d` metres from the centre line, + left.
 * World axes as in the city: +x west, +z north, y up; yaw 0 looks along +z and grows to the left (sin yaw = dx).
 * Nothing here allocates when an `out` is passed.
 */
export interface TrackPoint { x: number; y: number; z: number; /** Unit heading. */ dx: number; dz: number; /** Cross fall, rad: + lifts the left edge. */ bank: number; /** dy/ds. */ slope: number; /** White line to the left / right of the centre line, m. */ wl: number; wr: number; /** Curvature 1/m, + left. */ k: number }
export type Ground = 'track' | 'kerb' | 'runoff' | 'grass' | 'gravel' | 'pit';
export interface Located { s: number; d: number; on: Ground }
export interface Corner { n: number; name: string; s: number; dir: 1 | -1; v: number }
export interface KerbRun { side: 1 | -1; a: number; b: number; w: number; /** 0 flat red and white; 1 with a raised strip behind. */ kind: 0 | 1 }
export interface PitPoint { x: number; y: number; z: number; dx: number; dz: number }
export interface PitBox { x: number; y: number; z: number; yaw: number; u: number }
export interface GridSlot { x: number; y: number; z: number; yaw: number }

interface Json {
  length: number; origin: [number, number];
  x: number[]; z: number[]; y: number[]; bank: number[]; wl: number[]; wr: number[]; k: number[];
  al: number[]; ar: number[]; gl: number[]; gr: number[]; bl: number[]; br: number[]; ml: number[]; mr: number[];
  line: { d: number[]; v: number[] }; corners: Corner[]; sectors: [number, number]; kerbs: KerbRun[];
  pit: { length: number; x: number[]; z: number[]; y: number[]; enter: number; exit: number; limitFrom: number; limitTo: number; box0: number; boxGap: number; left: number; right: number; r: number[]; o: number[]; from: number; el: number[]; er: number[]; eo: number[]; wall: [number, number] };
  land: { x0: number; z0: number; cell: number; w: number; h: number; y: number[] };
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** Cars stand this far apart along the grid, and this far to the side of the middle. */
const GRID_GAP = 8, GRID_FIRST = 9, GRID_SIDE = 3.4;
/** Middle of a pit box from the middle of the lane, m (to the right, in front of the garages). */
const BOX_D = -5.2;

export class Track {
  private static loaded = new Map<string, Promise<Track>>();
  /** Loaded once and kept. */
  static load(url = '/circuits/buddh.json'): Promise<Track> {
    let t = Track.loaded.get(url);
    if (!t) {
      t = getFile(url).then(async (r) => {
        if (!r.ok) throw new Error(`${url}: ${r.status}`);
        return Track.parse(await r.json());
      });
      t.catch(() => Track.loaded.delete(url));
      Track.loaded.set(url, t);
    }
    return t;
  }
  static parse(json: unknown): Track { return new Track(json as Json); }

  readonly length: number;
  readonly corners: Corner[];
  /** s where sectors 2 and 3 begin. */
  readonly sectors: [number, number];
  readonly kerbs: KerbRun[];
  /** Samples along the lap and the metres between them. */
  readonly n: number;
  readonly step: number;
  readonly pit: PitLane;
  /** World position of the file's 0, 0. */
  readonly origin: [number, number];
  private readonly x: Float64Array; private readonly y: Float64Array; private readonly z: Float64Array;
  private readonly hx: Float64Array; private readonly hz: Float64Array; private readonly sl: Float64Array;
  private readonly bank: Float32Array; private readonly wl: Float32Array; private readonly wr: Float32Array; private readonly kk: Float32Array;
  private readonly side: { asphalt: Float32Array; gravel: Float32Array; wall: Float32Array; room: Float32Array }[];
  /** The pit lane's near and far edge, m from the right white line, by sample (0: no lane there). */
  private readonly laneNear: Float32Array; private readonly laneFar: Float32Array; private readonly laneOut: Float32Array;
  private readonly ld: Float32Array; private readonly lv: Float32Array;
  /** Kerb width per sample: [left, right]. */
  private readonly kerbW: [Float32Array, Float32Array];
  private readonly land: Json['land'];
  private readonly lx0: number; private readonly lz0: number;

  private constructor(j: Json) {
    const n = (this.n = j.x.length), [ox, oz] = (this.origin = j.origin);
    this.length = j.length;
    this.step = j.length / n;
    this.x = Float64Array.from(j.x, (v) => v + ox);
    this.z = Float64Array.from(j.z, (v) => v + oz);
    this.y = Float64Array.from(j.y);
    this.hx = new Float64Array(n); this.hz = new Float64Array(n); this.sl = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n, ex = this.x[b] - this.x[a], ez = this.z[b] - this.z[a], l = Math.hypot(ex, ez);
      this.hx[i] = ex / l; this.hz[i] = ez / l; this.sl[i] = (this.y[b] - this.y[a]) / (2 * this.step);
    }
    this.bank = Float32Array.from(j.bank); this.wl = Float32Array.from(j.wl); this.wr = Float32Array.from(j.wr); this.kk = Float32Array.from(j.k);
    this.side = [{ asphalt: Float32Array.from(j.al), gravel: Float32Array.from(j.gl), wall: Float32Array.from(j.bl), room: Float32Array.from(j.ml) }, { asphalt: Float32Array.from(j.ar), gravel: Float32Array.from(j.gr), wall: Float32Array.from(j.br), room: Float32Array.from(j.mr) }];
    this.ld = Float32Array.from(j.line.d); this.lv = Float32Array.from(j.line.v);
    this.corners = j.corners; this.sectors = j.sectors; this.kerbs = j.kerbs;
    this.kerbW = [new Float32Array(n), new Float32Array(n)];
    for (const k of j.kerbs) for (let s = k.a; s <= k.b; s += this.step) {
      const w = k.w * Math.min(1, (s - k.a) / 5, (k.b - s) / 5), i = Math.round(s / this.step) % n, t = this.kerbW[k.side > 0 ? 0 : 1];
      t[i] = Math.max(t[i], w);
    }
    this.land = j.land; this.lx0 = j.land.x0 + ox; this.lz0 = j.land.z0 + oz;
    this.pit = new PitLane(j.pit, ox, oz);
    this.laneNear = new Float32Array(n); this.laneFar = new Float32Array(n); this.laneOut = new Float32Array(n);
    j.pit.el.forEach((v, q) => { const i = (Math.round(j.pit.from / this.step) + q) % n; this.laneNear[i] = v; this.laneFar[i] = j.pit.er[q]; this.laneOut[i] = j.pit.eo[q]; });
  }

  /** The point on the centre line at s (wraps). */
  at(s: number, out: TrackPoint = { x: 0, y: 0, z: 0, dx: 0, dz: 0, bank: 0, slope: 0, wl: 0, wr: 0, k: 0 }): TrackPoint {
    const f = this.wrap(s) / this.step, i = Math.floor(f) % this.n, b = (i + 1) % this.n, t = f - Math.floor(f), h = this.step;
    const t2 = t * t, t3 = t2 * t, h01 = 3 * t2 - 2 * t3, h00 = 1 - h01, h10 = (t3 - 2 * t2 + t) * h, h11 = (t3 - t2) * h;
    out.x = h00 * this.x[i] + h01 * this.x[b] + h10 * this.hx[i] + h11 * this.hx[b];
    out.z = h00 * this.z[i] + h01 * this.z[b] + h10 * this.hz[i] + h11 * this.hz[b];
    out.y = h00 * this.y[i] + h01 * this.y[b] + h10 * this.sl[i] + h11 * this.sl[b];
    const dx = this.hx[i] + (this.hx[b] - this.hx[i]) * t, dz = this.hz[i] + (this.hz[b] - this.hz[i]) * t, l = Math.hypot(dx, dz);
    out.dx = dx / l; out.dz = dz / l;
    out.slope = this.sl[i] + (this.sl[b] - this.sl[i]) * t;
    out.bank = this.bank[i] + (this.bank[b] - this.bank[i]) * t;
    out.wl = this.wl[i] + (this.wl[b] - this.wl[i]) * t;
    out.wr = this.wr[i] + (this.wr[b] - this.wr[i]) * t;
    out.k = this.kk[i] + (this.kk[b] - this.kk[i]) * t;
    return out;
  }

  /** The box round the lap, `pad` m wider. */
  bounds(pad = 0) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < this.n; i++) { x0 = Math.min(x0, this.x[i]); x1 = Math.max(x1, this.x[i]); z0 = Math.min(z0, this.z[i]); z1 = Math.max(z1, this.z[i]); }
    return { x0: x0 - pad, x1: x1 + pad, z0: z0 - pad, z1: z1 + pad };
  }

  wrap(s: number) { s %= this.length; return s < 0 ? s + this.length : s; }
  /** Metres from a to b the short way round, + forwards. */
  delta(a: number, b: number) { const d = this.wrap(b - a); return d > this.length / 2 ? d - this.length : d; }

  private readonly tmp: TrackPoint = { x: 0, y: 0, z: 0, dx: 0, dz: 0, bank: 0, slope: 0, wl: 0, wr: 0, k: 0 };
  private readonly loc: Located = { s: 0, d: 0, on: 'grass' };
  private readonly pitLoc = { u: 0, d: 0 };

  /**
   * Where on the circuit a point is. `hint` (the last s) makes it cheap and keeps to that part of the lap; without it,
   * or when the hint turns out to be far off, the whole lap is searched (about 3 µs).
   */
  locate(x: number, z: number, hint?: number, out: Located = { s: 0, d: 0, on: 'grass' }): Located {
    const n = this.n;
    let b = -1, m = Infinity;
    const D = (i: number) => (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
    if (hint !== undefined && Number.isFinite(hint)) {
      b = Math.round(this.wrap(hint) / this.step) % n; m = D(b);
      for (let dir = 1; dir >= -1; dir -= 2) for (let q = dir * 4, last = m, i = b; Math.abs(q) < 160; q += dir * 4) {
        i = (((b + q) % n) + n) % n;
        const e = D(i);
        if (e > last + 400) break;
        if (e < m) { m = e; b = i; q = 0; last = e; }
      }
      if (m > 85 * 85) b = -1;
    }
    if (b < 0) { m = Infinity; for (let i = 0; i < n; i += 4) { const e = D(i); if (e < m) { m = e; b = i; } } }
    for (let c = b, q = -4; q <= 4; q++) { const i = (c + q + n) % n, e = D(i); if (e < m) { m = e; b = i; } }
    // onto the curve itself
    const p = this.tmp;
    let s = b * this.step;
    for (let it = 0; it < 3; it++) {
      this.at(s, p);
      const ex = x - p.x, ez = z - p.z, along = ex * p.dx + ez * p.dz, d = ex * p.dz - ez * p.dx;
      s += along / Math.max(0.2, 1 - p.k * d);
    }
    this.at(s, p);
    out.s = this.wrap(s);
    out.d = (x - p.x) * p.dz - (z - p.z) * p.dx;
    out.on = this.ground(out.s, out.d);
    return out;
  }

  /** What lies at (s, d). */
  ground(s: number, d: number): Ground {
    const i = Math.round(this.wrap(s) / this.step) % this.n, l = d >= 0 ? 0 : 1, e = Math.abs(d) - this.lerp(l ? this.wr : this.wl, s);
    if (e <= 0) return 'track';
    if (l && this.laneNear[i] && e >= this.laneNear[i] && e <= this.laneFar[i]) return 'pit';
    const g = this.side[l];
    if (e <= this.kerbW[l][i]) return 'kerb';
    if (e <= g.asphalt[i]) return 'runoff';
    if (e <= g.gravel[i]) return 'gravel';
    return 'grass';
  }

  /** Metres from the centre line to the barrier on that side (+1 left). Where the pit lane leaves and joins it is the far side of the lane. */
  wall(s: number, side: 1 | -1): number {
    const l = side > 0 ? 0 : 1;
    return this.lerp(this.side[l].wall, s) + this.lerp(l ? this.wr : this.wl, s);
  }
  /** What is beside the road: metres from the white line out to the end of the asphalt run-off and of the gravel (0: none), and to the barrier. */
  verge(s: number, side: 1 | -1, out = { kerb: 0, asphalt: 0, gravel: 0, wall: 0 }) {
    const l = side > 0 ? 0 : 1, g = this.side[l];
    out.kerb = this.lerp(this.kerbW[l], s); out.asphalt = this.lerp(g.asphalt, s); out.gravel = this.lerp(g.gravel, s); out.wall = this.lerp(g.wall, s);
    return out;
  }
  /** The pit lane's near and far edge and the barrier behind it there, m from the right white line; null where there is none beside the track. */
  laneAt(s: number, out = { near: 0, far: 0, wall: 0 }) {
    const i = Math.floor(this.wrap(s) / this.step) % this.n;
    if (!this.laneNear[i] || !this.laneNear[(i + 1) % this.n]) return null;
    out.near = this.lerp(this.laneNear, s); out.far = this.lerp(this.laneFar, s); out.wall = this.lerp(this.laneOut, s);
    return out;
  }
  /** How far from the centre line the land on that side still belongs to this part of the lap (half way to the next, or the middle of the bend), up to 90 m. */
  reach(s: number, side: 1 | -1) { return this.lerp(this.side[side > 0 ? 0 : 1].room, s); }
  private readonly laneTmp = { near: 0, far: 0, wall: 0 };
  /** The farthest barrier on that side (behind the pit lane too) and how far the ground drawn with the road goes past it, m from the centre line. */
  apron(s: number, side: 1 | -1, out = { wall: 0, end: 0 }) {
    const l = side < 0 ? this.laneAt(s, this.laneTmp) : null, w = this.lerp(side > 0 ? this.wl : this.wr, s);
    out.wall = l ? l.wall + w : this.wall(s, side);
    out.end = Math.max(out.wall + 1.5, Math.min(out.wall + 22, this.reach(s, side)));
    return out;
  }
  private readonly apronTmp = { wall: 0, end: 0 };
  private lerp(a: Float32Array, s: number) { const f = this.wrap(s) / this.step, i = Math.floor(f) % this.n, t = f - Math.floor(f); return a[i] + (a[(i + 1) % this.n] - a[i]) * t; }

  /** Racing line: metres from the centre line, and the speed 1 g of cornering allows there (m/s). */
  line(s: number, out = { d: 0, v: 0 }) { out.d = this.lerp(this.ld, s); out.v = this.lerp(this.lv, s); return out; }

  /** Starting place 0..9: pole on the left (the clean side before turn 1), 8 m from one to the next. `z` etc. are the middle of the car, on the road. */
  grid(place: number, out: GridSlot = { x: 0, y: 0, z: 0, yaw: 0 }): GridSlot {
    const p = this.at(-GRID_FIRST - GRID_GAP * place), d = place % 2 ? -GRID_SIDE : GRID_SIDE;
    out.x = p.x + p.dz * d; out.z = p.z - p.dx * d; out.y = p.y + d * Math.tan(p.bank); out.yaw = Math.atan2(p.dx, p.dz);
    return out;
  }

  /** Height of the lie of the land away from the road (smooth: cubic B-spline over a 20 m grid). */
  private hill(x: number, z: number): number {
    const g = this.land, fx = Math.min(g.w - 3.001, Math.max(1, (x - this.lx0) / g.cell)), fz = Math.min(g.h - 3.001, Math.max(1, (z - this.lz0) / g.cell)), i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    let y = 0;
    for (let b = -1; b < 3; b++) {
      const wv = bs(b, v), row = (j + b) * g.w;
      y += wv * (bs(-1, u) * g.y[row + i - 1] + bs(0, u) * g.y[row + i] + bs(1, u) * g.y[row + i + 1] + bs(2, u) * g.y[row + i + 2]);
    }
    return y / 100;
  }

  /** Height of the ground at a point: the road with its cross fall, the pit lane, run-off, and the land out to the horizon. Kerbs add up to 5 cm (see kerbHeight). */
  height(x: number, z: number, hint?: number): number {
    const q = this.locate(x, z, hint, this.loc);
    return this.heightAt(q.s, q.d, x, z);
  }
  heightAt(s: number, d: number, x: number, z: number): number {
    const p = this.at(s, this.tmp), edge = d >= 0 ? p.wl : p.wr, e = Math.abs(d) - edge, ap = this.apron(s, d >= 0 ? 1 : -1, this.apronTmp), wall = ap.wall - edge;
    let y = p.y + Math.tan(p.bank) * Math.max(-edge - 6, Math.min(edge + 6, d));
    // the road's plane goes on for 3 m, then it runs out into the land by the barrier
    if (e > 3) y += (this.hill(x, z) - y) * smooth((e - 3) / Math.max(10, wall));
    if (d < 0 && e > 0 && e < 60 && (s > this.pit.enter - 5 || s < this.pit.exit + 5)) {
      const l = this.pit.locate(x, z, this.pitLoc);
      if (l) {
        const o = Math.max(l.d - this.pit.left, -this.pit.width(l.u) - l.d, 0), w = 1 - smooth(o / 4);
        if (w > 0) y += (this.pit.heightAt(l.u) - y) * w * smooth(e / 2);
      }
    }
    // (Behind the barriers the open land is drawn as a coarse sheet, a hand lower than the strip along the road, so that it never shows through.)
    const past = Math.abs(d) - ap.end;
    if (past > -3) y -= 0.3 * smooth((past + 3) / 3) * (1 - smooth((past - 12) / 30));
    return y;
  }
}

const bs = (k: number, t: number) => (k === -1 ? ((1 - t) ** 3) / 6 : k === 0 ? (3 * t * t * t - 6 * t * t + 4) / 6 : k === 1 ? (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6 : (t * t * t) / 6);

/** The pit lane: `u` metres from where it leaves the track to where it is back. `d` from the middle of the driving lane, + left (the pit wall; the garages are to the right). */
export class PitLane {
  readonly length: number;
  /** s where the lane leaves the track and where it joins again. */
  readonly enter: number; readonly exit: number;
  /** Speed limit, m/s, between the two lines at limitFrom and limitTo (u). */
  readonly limit = 80 / 3.6;
  readonly limitFrom: number; readonly limitTo: number;
  readonly boxes = 10;
  /** u of the first box, and from one to the next. */
  readonly box0: number; readonly boxGap: number;
  /** Paved from the middle of the lane to the left (pit wall) and to the right (the garages' doors), m. */
  readonly left: number; readonly right: number;
  /** s between which the pit wall stands between the lane and the straight. */
  readonly wall: [number, number];
  private readonly x: Float64Array; private readonly y: Float64Array; private readonly z: Float64Array;
  private readonly step: number;
  private readonly j: Json['pit'];

  constructor(j: Json['pit'], ox: number, oz: number) {
    this.j = j;
    this.length = j.length; this.enter = j.enter; this.exit = j.exit; this.limitFrom = j.limitFrom; this.limitTo = j.limitTo; this.left = j.left; this.right = j.right; this.wall = j.wall; this.box0 = j.box0; this.boxGap = j.boxGap;
    this.x = Float64Array.from(j.x, (v) => v + ox); this.z = Float64Array.from(j.z, (v) => v + oz); this.y = Float64Array.from(j.y);
    this.step = j.length / (j.x.length - 1);
  }
  at(u: number, out: PitPoint = { x: 0, y: 0, z: 0, dx: 0, dz: 0 }): PitPoint {
    const n = this.x.length, f = Math.min(n - 1.0001, Math.max(0, u / this.step)), i = Math.floor(f), t = f - i, a = Math.max(0, i - 1), b = Math.min(n - 1, i + 2);
    out.x = this.x[i] + (this.x[i + 1] - this.x[i]) * t; out.z = this.z[i] + (this.z[i + 1] - this.z[i]) * t; out.y = this.y[i] + (this.y[i + 1] - this.y[i]) * t;
    const dx = (this.x[i + 1] - this.x[a]) * (1 - t) + (this.x[b] - this.x[i]) * t, dz = (this.z[i + 1] - this.z[a]) * (1 - t) + (this.z[b] - this.z[i]) * t, l = Math.hypot(dx, dz) || 1;
    out.dx = dx / l; out.dz = dz / l;
    return out;
  }
  /** Paved to the right of the lane's middle, m: 9 in front of the garages, 4 elsewhere. */
  width(u: number) { return this.mix(this.j.r, u); }
  /** Barrier on the right (the garages' fronts, a wall elsewhere), m from the middle of the lane. */
  outer(u: number) { return this.mix(this.j.o, u); }
  private mix(a: number[], u: number) { const f = Math.min(a.length - 1.0001, Math.max(0, u / this.step)), i = Math.floor(f); return a[i] + (a[i + 1] - a[i]) * (f - i); }
  heightAt(u: number) { const f = Math.min(this.x.length - 1.0001, Math.max(0, u / this.step)), i = Math.floor(f); return this.y[i] + (this.y[i + 1] - this.y[i]) * (f - i); }
  private readonly tmp: PitPoint = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  /** Where a car stands for its stop: box 0 is the first one reached. */
  box(i: number, out: PitBox = { x: 0, y: 0, z: 0, yaw: 0, u: 0 }): PitBox {
    const u = this.j.box0 + i * this.j.boxGap, p = this.at(u, this.tmp);
    out.x = p.x + p.dz * BOX_D; out.z = p.z - p.dx * BOX_D; out.y = p.y; out.yaw = Math.atan2(p.dx, p.dz); out.u = u;
    return out;
  }
  /** Null more than 14 m from the lane, and before its start or past its end. */
  locate(x: number, z: number, out = { u: 0, d: 0 }): { u: number; d: number } | null {
    let b = 0, m = Infinity;
    for (let i = 0; i < this.x.length; i += 6) { const e = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (e < m) { m = e; b = i; } }
    if (m > 500) return null;
    for (let i = Math.max(0, b - 5), c = Math.min(this.x.length - 1, b + 5); i <= c; i++) { const e = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (e < m) { m = e; b = i; } }
    let u = b * this.step;
    for (let it = 0; it < 2; it++) { const p = this.at(u, this.tmp); u += (x - p.x) * p.dx + (z - p.z) * p.dz; }
    if (u < -1 || u > this.length + 1) return null;
    const p = this.at(u, this.tmp);
    out.u = Math.min(this.length, Math.max(0, u)); out.d = (x - p.x) * p.dz - (z - p.z) * p.dx;
    return Math.abs(out.d) > 14 ? null : out;
  }
}
