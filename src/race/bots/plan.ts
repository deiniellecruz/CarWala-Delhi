import type { Track } from '../../circuit/Track';
import { at, STEP, type Ability } from './perf';

/** Metres between two values of a plan. */
const CELL = 4;
const G = 9.81;

/** What the plans of all bots need of the track: how the racing line bends, and how the road climbs. */
interface Road {
  n: number;
  cell: number;
  k: Float32Array;
  slope: Float32Array;
}
let road: { track: Track; road: Road } | null = null;
function roadOf(track: Track): Road {
  if (road?.track === track) return road.road;
  const n = Math.round(track.length / CELL), cell = track.length / n, k = new Float32Array(n), slope = new Float32Array(n), l = { d: 0, v: 0 }, p = track.at(0);
  for (let i = 0; i < n; i++) {
    track.line(i * cell, l);
    k[i] = l.v > 98 ? 0 : G / (l.v * l.v);
    slope[i] = track.at(i * cell, p).slope;
  }
  road = { track, road: { n, cell, k, slope } };
  return road.road;
}

/** How fast to be where on the lap, for one car on its tyres of the moment. */
export class Plan {
  readonly v: Float32Array;
  private r: Road;
  /** Lap time it adds up to, s. */
  time = 0;

  constructor(track: Track, private car: Ability) {
    this.r = roadOf(track);
    this.v = new Float32Array(this.r.n).fill(20);
  }

  /** `grip`: of the tyres now (1: warm mediums in the dry). `push`: how much of the cornering grip the driver uses, `brake`: of the brakes. */
  update(grip: number, push: number, brake: number) {
    const { n, cell, k, slope } = this.r, v = this.v, c = this.car, top = c.top * 1.04;
    const used = grip * push * push;
    for (let i = 0; i < n; i++) {
      if (k[i] < 1e-5) {
        v[i] = top;
        continue;
      }
      // (Wings press harder the faster it goes: three rounds find where it settles.)
      let q = Math.min(top, v[i]);
      for (let j = 0; j < 3; j++) q = Math.min(top, Math.sqrt((at(c.lat, q) * used) / k[i]));
      v[i] = q;
    }
    // Backwards twice round: early enough on the brakes. Part of the grip is cornering already.
    for (let j = 2 * n - 1; j >= 0; j--) {
      const i = j % n, b = (i + 1) % n, w = v[b];
      if (v[i] <= w) continue;
      const side = Math.min(1, (w * w * k[i]) / (at(c.lat, w) * grip)), a = at(c.brk, w) * grip * brake * Math.sqrt(1 - 0.94 * side * side) + G * slope[i];
      v[i] = Math.min(v[i], Math.sqrt(w * w + 2 * cell * Math.max(0.5, a)));
    }
    // Forwards: no faster than the engine and the driven wheels get it going again.
    for (let j = 1; j < 2 * n; j++) {
      const i = j % n, b = (i + n - 1) % n, w = v[b];
      if (v[i] <= w) continue;
      const side = Math.min(1, (w * w * k[i]) / (at(c.lat, w) * grip)), a = Math.min(at(c.acc, w), at(c.brk, w) * grip * 0.8) * Math.sqrt(1 - 0.9 * side * side) - G * slope[i];
      v[i] = Math.min(v[i], Math.sqrt(Math.max(16, w * w + 2 * cell * a)));
    }
    let t = 0;
    for (let i = 0; i < n; i++) t += cell / v[i];
    this.time = t;
  }

  at(s: number) {
    const x = s / this.r.cell, n = this.r.n, f = Math.floor(x), i = ((f % n) + n) % n, t = x - f;
    return this.v[i] + (this.v[(i + 1) % n] - this.v[i]) * t;
  }
}
export { STEP };
