import type { RoadGraph } from '../world/delhi/RoadGraph';

/** What a body of water is: it sets its depth, colour and banks. */
export const Kind = { Lake: 0, /** Rivers, drains and canals. */ River: 1, /** Dug and edged with stone (Kartavya Path, a temple tank). */ Tank: 2, Pool: 3 } as const;
/**
 * How deep the water LOOKS (m, far from the bank) and the distance over which the bed falls away, by kind.
 * How deep a car SITS in it is another matter: it floats long before that (see src/game/wade.ts).
 */
const DEEP = [3.6, 5, 1.15, 1.35], FALL = [20, 28, 0.8, 0.7];

/** Distances to the bank are exact this far (m), then come from a coarse grid up to FAR; beyond that is simply far. */
export const REACH = 12, FAR = 44;
/** The bank the player sees lies a little inside the outline (whole metres in the map's file): wet mud, or a stone rim. */
export const RIM = 0.45;
/** A road, bridge or track lower than this is at grade, and dry. */
const GRADE = 1.2;
const CELL = 16, WIDE = 64, BIG = 256, FLOW = 32;
/** How fast the middle of a river and of a narrow canal runs (m/s): far below what any vehicle makes in deep water. */
const RUN = 1.3, TRICKLE = 0.7;
/** The middle of a cell, off the whole metres of the map so that no corner lies in line with it. */
const MID = 0.5 * CELL + 0.137;

/** Swimming pools with a curved edge, which would pass for ponds (x, z). */
const CURVED_POOLS = [[1726, -635], [-815, -4494], [-3767, 2314]];

export interface Body {
  kind: number;
  area: number;
  /** The outline: x, z pairs, the first one not repeated. */
  pts: Float32Array;
  x: number;
  z: number;
  box: [number, number, number, number];
  /** It has a current. */
  runs: boolean;
  /** Sides that are no bank: another body of water goes on behind them. */
  open: Uint8Array;
}

interface Cell {
  /** For each body that reaches into the cell: its number, where its sides start and end in `sides`, and whether the middle is in it. */
  bodies: number[];
  sides: number[];
  /** x0, z0, x1, z1, half-width of roads and tracks across it. */
  roads: number[];
}

/** Water at a point (see WaterMap.at). */
export interface Wet {
  /** Metres from the bank: > 0 in the water, from −REACH to FAR. */
  sd: number;
  kind: number;
}

/** A river's centre line in world.json (optional there): name, typical width, x, z pairs the way the water runs. */
export interface RiverLine {
  n: string;
  w: number;
  pts: number[];
}

type City = Pick<RoadGraph, 'areas' | 'edges' | 'rails'> & { rivers?: RiverLine[] };

/**
 * Where the water is: every lake, river, tank and pool of the map, from the outlines in world.json, with the
 * distance to the bank and the current. Roads and tracks that cross at grade are dry land; bridges are left out
 * (the height of whoever asks tells them from the water below).
 */
export class WaterMap {
  readonly bodies: Body[] = [];
  private cells = new Map<number, Cell>();
  private near = new Set<number>();
  /** Sides of large bodies by 64 m square (body, side), and the distances worked out from them so far. */
  private wideSides = new Map<number, number[]>();
  private farAt = new Map<number, number>();
  /** Pieces of the lines the water runs along: x0, z0, x1, z1, width. */
  private runs: number[] = [];
  private flowAt = new Map<number, Float32Array>();

  constructor(graph: City) {
    for (const a of graph.areas) if (a.k === 'water') this.add(a.pts);
    this.bodies.forEach((b, i) => this.sort(b, i));
    this.join();
    this.currents(graph.rivers ?? []);
    const line = (xs: ArrayLike<number>, zs: ArrayLike<number>, ys: ArrayLike<number>, n: number, hw: number) => {
      for (let i = 1; i < n; i++) {
        if (Math.min(ys[i - 1], ys[i]) > GRADE || !this.wide(xs[i - 1], zs[i - 1]) || Math.max(ys[i - 1], ys[i]) < -2) continue;
        this.along(xs[i - 1], zs[i - 1], xs[i], zs[i], hw + REACH, (c) => c.roads.push(xs[i - 1], zs[i - 1], xs[i], zs[i], hw), false);
      }
    };
    for (const e of graph.edges) line(e.xs, e.zs, e.ys, e.xs.length, e.halfW + 0.5);
    for (const r of graph.rails) {
      const n = r.pts.length / 2, xs = new Float32Array(n).map((_, i) => r.pts[i * 2]), zs = new Float32Array(n).map((_, i) => r.pts[i * 2 + 1]);
      line(xs, zs, Float32Array.from({ length: n }, (_, i) => r.y[Math.min(i, r.y.length - 1)] ?? 0), n, 2.4);
    }
  }

  /** Puts a body's sides into the cells they pass, and marks the cells whose middle it covers. */
  private sort(b: Body, i: number) {
    const p = b.pts, n = p.length / 2, large = Math.min(b.box[2] - b.box[0], b.box[3] - b.box[1]) > REACH * 2;
    // Where each row of middles crosses the outline.
    const z0 = Math.floor(b.box[1] / CELL), rows: number[][] = Array.from({ length: Math.floor(b.box[3] / CELL) - z0 + 1 }, () => []);
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n, ax = p[k * 2], az = p[k * 2 + 1], bx = p[j * 2], bz = p[j * 2 + 1];
      this.along(ax, az, bx, bz, REACH, (c) => {
        const l = c.bodies.length;
        if (c.bodies[l - 4] !== i) c.bodies.push(i, c.sides.length, 0, 0);
        c.sides.push(k);
        c.bodies[c.bodies.length - 2] = c.sides.length;
      });
      if (large)
        for (let x = Math.floor((Math.min(ax, bx) - FAR) / WIDE); x <= (Math.max(ax, bx) + FAR) / WIDE; x++)
          for (let z = Math.floor((Math.min(az, bz) - FAR) / WIDE); z <= (Math.max(az, bz) + FAR) / WIDE; z++) {
            const r = FAR + WIDE * 0.71, q = key(x, z);
            if (away((x + 0.5) * WIDE, (z + 0.5) * WIDE, ax, az, bx, bz) > r * r) continue;
            const l = this.wideSides.get(q);
            if (l) l.push(i, k);
            else this.wideSides.set(q, [i, k]);
          }
      for (let r = Math.max(z0, Math.floor((Math.min(az, bz) - MID) / CELL)); r <= (Math.max(az, bz) - MID) / CELL; r++) {
        const z = r * CELL + MID;
        if (az > z !== bz > z && rows[r - z0]) rows[r - z0].push(((bx - ax) * (z - az)) / (bz - az) + ax);
      }
    }
    rows.forEach((xs, r) => {
      xs.sort((u, v) => u - v);
      for (let m = 0; m + 1 < xs.length; m += 2)
        for (let x = Math.ceil((xs[m] - MID) / CELL); x * CELL + MID < xs[m + 1]; x++) {
          const c = this.cell(x, r + z0);
          let e = 0;
          while (e < c.bodies.length && c.bodies[e] !== i) e += 4;
          // (The open middle has no sides near it.)
          if (e < c.bodies.length) c.bodies[e + 3] = 1;
          else c.bodies.push(i, c.sides.length, c.sides.length, 1);
        }
    });
    for (let x = Math.floor(b.box[0] / BIG) - 1; x <= b.box[2] / BIG + 1; x++)
      for (let z = Math.floor(b.box[1] / BIG) - 1; z <= b.box[3] / BIG + 1; z++) this.near.add(key(x, z));
  }

  /** A river in several pieces: the lines where they meet are no banks. */
  private join() {
    this.bodies.forEach((b, i) => {
      const p = b.pts, n = p.length / 2;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n, ax = p[k * 2], az = p[k * 2 + 1], dx = p[j * 2] - ax, dz = p[j * 2 + 1] - az, l = Math.hypot(dx, dz) || 1;
        let open = l > 1;
        for (const t of [0.1, 0.5, 0.9]) {
          if (!open) break;
          const x = ax + dx * t, z = az + dz * t, nx = (-dz / l) * 0.6, nz = (dx / l) * 0.6, s = this.within(x + nx, z + nz, i) ? -1 : 1;
          open = this.within(x + nx * s, z + nz * s, -1);
        }
        if (open) b.open[k] = 1;
      }
    });
  }

  /** Which waters run, and along what: the map's river lines, and straight canals along their own banks. */
  private currents(rivers: RiverLine[]) {
    for (const r of rivers) {
      for (let i = 2; i + 1 < r.pts.length; i += 2) {
        const [x0, z0, x1, z1] = [r.pts[i - 2], r.pts[i - 1], r.pts[i], r.pts[i + 1]], l = Math.hypot(x1 - x0, z1 - z0);
        if (l < 0.5) continue;
        this.runs.push(x0, z0, x1, z1, r.w);
        for (let t = 0; t <= 1; t += Math.min(0.5, 12 / l)) {
          const c = this.cells.get(key(Math.floor((x0 + (x1 - x0) * t) / CELL), Math.floor((z0 + (z1 - z0) * t) / CELL)));
          for (let e = 0; c && e < c.bodies.length; e += 4) {
            const b = this.bodies[c.bodies[e]];
            if (b.runs || !this.within(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, c.bodies[e])) continue;
            b.runs = true;
            b.kind = Kind.River;
          }
        }
      }
    }
    for (const b of this.bodies) {
      if (b.runs || b.area < 1000) continue;
      const n = b.pts.length / 2, p = b.pts;
      let per = 0;
      for (let k = 0, j = n - 1; k < n; j = k++) per += Math.hypot(p[k * 2] - p[j * 2], p[k * 2 + 1] - p[j * 2 + 1]);
      // Long, narrow and straight. (A pond with a ragged shore has as long a bank, but doesn't get anywhere.)
      const dx = b.box[2] - b.box[0], dz = b.box[3] - b.box[1];
      if ((per * per) / 16 / b.area < 10 || Math.hypot(dx, dz) < per * 0.42) continue;
      b.runs = true;
      b.kind = Kind.River;
      // Delhi's drains run to the Yamuna, in the east (−x). Along the diagonal that the outline lies on.
      let skew = 0;
      for (let k = 0; k < n; k++) skew += (p[k * 2] - b.x) * (p[k * 2 + 1] - b.z);
      const ex = dx > dz * 0.3 ? -dx : 0, ez = dx > dz * 0.3 ? (skew > 0 ? -dz : dz) : -dz, w = (2 * b.area) / per;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n, ax = p[k * 2], az = p[k * 2 + 1], bx = p[j * 2], bz = p[j * 2 + 1];
        if (Math.hypot(bx - ax, bz - az) < w * 1.5) continue;
        if ((bx - ax) * ex + (bz - az) * ez > 0) this.runs.push(ax, az, bx, bz, w);
        else this.runs.push(bx, bz, ax, az, w);
      }
    }
  }

  private add(p: number[]) {
    let n = p.length / 2;
    if (n > 1 && p[0] === p[n * 2 - 2] && p[1] === p[n * 2 - 1]) n--;
    if (n < 3) return;
    const pts = Float32Array.from(p.slice(0, n * 2)), box: Body['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    let area = 0, x = 0, z = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, c = p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
      area += c / 2;
      x += p[i * 2] / n;
      z += p[i * 2 + 1] / n;
      box[0] = Math.min(box[0], p[i * 2]);
      box[1] = Math.min(box[1], p[i * 2 + 1]);
      box[2] = Math.max(box[2], p[i * 2]);
      box[3] = Math.max(box[3], p[i * 2 + 1]);
    }
    area = Math.abs(area);
    // (Fountain basins a metre or two across stand above the ground.)
    if (area < 5) return;
    // The same lake from two parts of the city, a metre apart.
    if (this.bodies.some((b) => Math.hypot(b.x - x, b.z - z) < 4 && Math.abs(b.area / area - 1) < 0.1)) return;
    const pool = area < 1350 && (n < 7 || area < 260 || CURVED_POOLS.some(([a, b]) => Math.hypot(a - x, b - z) < 25));
    const kind = area > 40000 ? Kind.River : pool ? Kind.Pool : n < 5 ? Kind.Tank : Kind.Lake;
    this.bodies.push({ kind, area, pts, x, z, box, runs: false, open: new Uint8Array(n) });
  }

  private cell(x: number, z: number) {
    const k = key(x, z);
    let c = this.cells.get(k);
    if (!c) this.cells.set(k, (c = { bodies: [], sides: [], roads: [] }));
    return c;
  }

  /** Every cell within `r` of a line (those that have water already, unless `make`). */
  private along(x0: number, z0: number, x1: number, z1: number, r: number, put: (c: Cell) => void, make = true) {
    const reach = r + CELL * 0.71;
    for (let x = Math.floor((Math.min(x0, x1) - r) / CELL); x <= (Math.max(x0, x1) + r) / CELL; x++)
      for (let z = Math.floor((Math.min(z0, z1) - r) / CELL); z <= (Math.max(z0, z1) + r) / CELL; z++) {
        if (away((x + 0.5) * CELL, (z + 0.5) * CELL, x0, z0, x1, z1) > reach * reach) continue;
        const c = make ? this.cell(x, z) : this.cells.get(key(x, z));
        if (c) put(c);
      }
  }

  /** Any water within some 256 m? */
  wide(x: number, z: number) {
    return this.near.has(key(Math.floor(x / BIG), Math.floor(z / BIG)));
  }

  /** Is the point in body `only` (or in any, for −1)? */
  private within(x: number, z: number, only: number) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), c = this.cells.get(key(cx, cz));
    if (!c) return false;
    for (let i = 0; i < c.bodies.length; i += 4) {
      if (only >= 0 && c.bodies[i] !== only) continue;
      if (this.odd(c, i, x, z, cx, cz)) return true;
    }
    return false;
  }

  /** Counts the banks between the middle of the cell and the point. */
  private odd(c: Cell, i: number, x: number, z: number, cx: number, cz: number) {
    const p = this.bodies[c.bodies[i]].pts, n = p.length / 2, mx = cx * CELL + MID, mz = cz * CELL + MID, dx = x - mx, dz = z - mz;
    let inside = c.bodies[i + 3] === 1;
    for (let s = c.bodies[i + 1]; s < c.bodies[i + 2]; s++) {
      const k = c.sides[s], j = (k + 1) % n, ax = p[k * 2] - mx, az = p[k * 2 + 1] - mz, bx = p[j * 2] - mx, bz = p[j * 2 + 1] - mz;
      const u = ax * dz - az * dx, v = bx * dz - bz * dx;
      if (u >= 0 === v >= 0) continue;
      // Where the side crosses the line from the middle through the point: 0 at the middle, 1 at the point.
      const w = ax * (bz - az) - az * (bx - ax), q = dx * (bz - az) - dz * (bx - ax);
      if (q !== 0 && w / q > 0 && w / q <= 1) inside = !inside;
    }
    return inside;
  }

  /** How far into the water a point is, and what water (or the nearest). No garbage: pass `out` in. */
  at(x: number, z: number, out: Wet): Wet {
    out.sd = -REACH;
    out.kind = 0;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), c = this.cells.get(key(cx, cz));
    if (!c) return out;
    let d = REACH * REACH, near = REACH * REACH, wet = false;
    for (let i = 0; i < c.bodies.length; i += 4) {
      const b = this.bodies[c.bodies[i]], p = b.pts, n = p.length / 2;
      let e = REACH * REACH;
      for (let s = c.bodies[i + 1]; s < c.bodies[i + 2]; s++) {
        const k = c.sides[s], j = (k + 1) % n;
        if (!b.open[k]) e = Math.min(e, away(x, z, p[k * 2], p[k * 2 + 1], p[j * 2], p[j * 2 + 1]));
      }
      d = Math.min(d, e);
      if (this.odd(c, i, x, z, cx, cz)) {
        out.kind = wet ? Math.min(out.kind, b.kind) : b.kind;
        wet = true;
      } else if (!wet && e < near) {
        near = e;
        out.kind = b.kind;
      }
    }
    out.sd = Math.sqrt(d) * (wet ? 1 : -1);
    if (!wet) return out;
    if (out.sd >= REACH) out.sd = this.out(x, z);
    for (let i = 0; i < c.roads.length && out.sd > 0; i += 5) {
      const r = Math.sqrt(away(x, z, c.roads[i], c.roads[i + 1], c.roads[i + 2], c.roads[i + 3])) - c.roads[i + 4];
      out.sd = Math.min(out.sd, r + Math.max(0, Math.min(1, (r - 4) / 8)) * Math.max(0, out.sd - REACH));
    }
    return out;
  }

  /** Out in the open: between four corners of the coarse grid, from REACH on. */
  private out(x: number, z: number) {
    const gx = x / CELL, gz = z / CELL, ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz;
    const d = (this.corner(ix, iz) * (1 - fx) + this.corner(ix + 1, iz) * fx) * (1 - fz) + (this.corner(ix, iz + 1) * (1 - fx) + this.corner(ix + 1, iz + 1) * fx) * fz - REACH;
    return d <= 0 ? REACH : REACH + d * Math.min(1, d / 8);
  }

  private corner(ix: number, iz: number) {
    const k = key(ix, iz), have = this.farAt.get(k);
    if (have !== undefined) return have;
    const x = ix * CELL, z = iz * CELL, l = this.wideSides.get(key(Math.floor(x / WIDE), Math.floor(z / WIDE)));
    let d = FAR * FAR;
    for (let i = 0; l && i < l.length; i += 2) {
      const b = this.bodies[l[i]], p = b.pts, s = l[i + 1], j = (s + 1) % (p.length / 2);
      if (!b.open[s]) d = Math.min(d, away(x, z, p[s * 2], p[s * 2 + 1], p[j * 2], p[j * 2 + 1]));
    }
    const v = Math.sqrt(d) * (this.within(x, z, -1) ? 1 : -1);
    this.farAt.set(k, v);
    return v;
  }

  private tmp: Wet = { sd: 0, kind: 0 };
  /** How deep the water looks (m) at a point; 0 on land and on roads through it. */
  depth(x: number, z: number) {
    const w = this.at(x, z, this.tmp);
    return bed(w.sd, w.kind);
  }

  /** The current (m/s, world x and z) at a point `sd` metres from the bank of water of a kind: fastest in the middle, none in lakes. */
  flow(x: number, z: number, sd: number, kind: number, out: { x: number; z: number }) {
    out.x = out.z = 0;
    if (kind !== Kind.River || sd <= 0 || !this.runs.length) return out;
    const gx = x / FLOW, gz = z / FLOW, ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz;
    let w = 0;
    for (let i = 0; i < 4; i++) {
      const n = this.stream(ix + (i & 1), iz + (i >> 1)), k = (i & 1 ? fx : 1 - fx) * (i > 1 ? fz : 1 - fz);
      out.x += n[0] * k;
      out.z += n[1] * k;
      w += n[2] * k;
    }
    if (w <= 0) return out;
    const l = Math.hypot(out.x, out.z), t = Math.min(1, sd / Math.max(1, Math.min(w * 0.5, 30)));
    // (Where the line bends hard the pieces pull different ways: still its share, not a standstill.)
    const v = l > 1e-3 ? ((TRICKLE + (RUN - TRICKLE) * Math.min(1, w / 80)) * (0.15 + 0.85 * t * (2 - t)) * Math.min(1, l * 3)) / l : 0;
    out.x *= v;
    out.z *= v;
    return out;
  }

  /** The way the water runs at a corner of a 32 m grid, and how wide it is there: every piece of line near by has its say. */
  private stream(ix: number, iz: number) {
    const k = key(ix, iz), have = this.flowAt.get(k);
    if (have) return have;
    const x = ix * FLOW, z = iz * FLOW, r = this.runs, n = new Float32Array(3);
    let sum = 0;
    for (let i = 0; i < r.length; i += 5) {
      const d = away(x, z, r[i], r[i + 1], r[i + 2], r[i + 3]), w = r[i + 4], most = Math.max(90, w * 1.1);
      if (d > most * most) continue;
      const dx = r[i + 2] - r[i], dz = r[i + 3] - r[i + 1], l = Math.hypot(dx, dz), s = 1 / (d + w * w * 0.04 + 25) ** 2;
      n[0] += (dx / l) * s;
      n[1] += (dz / l) * s;
      n[2] += w * s;
      sum += s;
    }
    if (sum) for (let i = 0; i < 3; i++) n[i] /= sum;
    this.flowAt.set(k, n);
    return n;
  }
}

/** Depth at a distance from the outline. (Water.ts draws the same bed.) */
export function bed(sd: number, kind: number) {
  const d = sd - RIM;
  return d <= 0 ? 0 : DEEP[kind] * (1 - Math.exp(-d / FALL[kind]));
}
export const BED = { DEEP, FALL };

const key = (x: number, z: number) => (x + 4096) * 8192 + z + 4096;

/** Square of the distance from (x, z) to a line from a to b. */
function away(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  const ex = x - ax - dx * t, ez = z - az - dz * t;
  return ex * ex + ez * ez;
}
