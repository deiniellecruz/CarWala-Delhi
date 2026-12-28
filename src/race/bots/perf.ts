import { RACE, S, type SimBridge } from '../../sim/SimBridge';
import { ABILITIES } from './abilities';

/**
 * What a race car can do, measured in the physics itself on a flat, dry road: a bot plans its lap with this, so it
 * asks of every vehicle what that vehicle can give. Baked for the whole catalogue into abilities.ts by
 * `node --import ./scripts/traffic-sim-hooks.mjs scripts/race-session-check.ts --perf` (again after a change to the cars).
 */
export interface Ability {
  /** From standing still up, a value every STEP m/s: full throttle, full brakes (both m/s² as gained and lost), and the hardest cornering (m/s²). At a grip of 1. */
  acc: number[];
  brk: number[];
  lat: number[];
  /** Curvature (1/m) a full pull on the steering asks for at that speed. */
  steer: number[];
  /** Fastest it goes, m/s. */
  top: number;
}
export const STEP = 5;
const N = 24;

/** For a vehicle that isn't in the table yet: an ordinary fast road car. */
const PLAIN: Ability = {
  acc: Array.from({ length: N }, (_, i) => Math.max(0, 7 - i * 0.6)), brk: new Array<number>(N).fill(9), lat: new Array<number>(N).fill(10),
  steer: Array.from({ length: N }, (_, i) => Math.min(0.12, 14 / Math.max(5, i * STEP) ** 2)), top: 58,
};
export const ability = (id: string): Ability => ABILITIES[id] ?? PLAIN;

/** The value of one of its rows at `v` m/s. */
export function at(row: number[], v: number) {
  const x = Math.max(0, v) / STEP, i = Math.min(row.length - 2, Math.floor(x)), t = Math.min(1, x - i);
  return row[i] + (row[i + 1] - row[i]) * t;
}

/** Puts the car (already fitted) through it. About 60 s of driving, on the bare ground at (x, z). */
export function measure(sim: SimBridge, step: () => void, x = 0, z = 0): Ability {
  const dt = sim.dt, s = () => sim.curr, v = () => s()[S.speed];
  const grip = () => (sim.race[RACE.grip] + sim.race[RACE.grip + 6] + sim.race[RACE.grip + 12] + sim.race[RACE.grip + 18]) / 4 || 1;
  const go = (n: number, th: number, br: number, st: number) => {
    for (let i = 0; i < n; i++) {
      sim.setInput(th, br, st, false);
      step();
    }
  };
  const at0 = (speed = 0) => {
    sim.place(x, 0.8, z, 0, speed);
    go(speed ? 60 : 150, 0, 0, 0);
  };
  sim.setTrack(0, 35, 28);
  const acc = new Array<number>(N).fill(0), brk = new Array<number>(N).fill(0), lat = new Array<number>(N).fill(0), steer = new Array<number>(N).fill(0);

  // Flat out until it gains no more.
  at0();
  const reach: number[] = [0];
  let top = 0, t = 0, topT = 0;
  for (; t < 70 && t - topT < 4; t += dt) {
    go(1, 1, 0, 0);
    while (reach.length < N && v() >= reach.length * STEP) reach.push(t);
    if (v() > top + 0.05) {
      top = v();
      topT = t;
    }
  }
  for (let i = 0; i < N; i++) {
    const a = reach[Math.max(0, i - 1)], b = reach[Math.min(reach.length - 1, i + 1)], steps = Math.min(reach.length - 1, i + 1) - Math.max(0, i - 1);
    acc[i] = i < reach.length && b > a ? (steps * STEP) / (b - a) : 0;
  }
  // And hard on the brakes from there.
  const marks: [number, number][] = [];
  const g = grip();
  let from = v();
  for (let q = 0; from > 1 && q < 40; q++) {
    const n = Math.round(0.1 / dt), before = v();
    go(n, 0, 1, 0);
    const now = Math.max(0, v());
    if (now < 0.8) break;
    marks.push([(before + now) / 2, (before - now) / (n * dt)]);
    from = now;
  }
  marks.sort((a, b) => a[0] - b[0]);
  const med = (vv: number) => {
    const near = marks.filter((m) => Math.abs(m[0] - vv) < 6).map((m) => m[1]).sort((a, b) => a - b);
    return near.length ? near[near.length >> 1] : 0;
  };
  for (let i = 0; i < N; i++) brk[i] = med(Math.max(4, i * STEP)) / g;
  for (let i = 1; i < N; i++) if (!brk[i]) brk[i] = brk[i - 1];
  for (let i = N - 2; i >= 0; i--) if (!brk[i]) brk[i] = brk[i + 1];

  // Round a bend at a steady speed, tighter and tighter.
  for (let i = 1; i < N; i++) {
    const want = i * STEP;
    if (want > top * 0.97) break;
    at0(want);
    // (By how fast the way it travels turns, over a third of a second: the nose alone would count a slide as a corner.)
    const q = Math.round(0.33 / dt), vel = { x: 0, y: 0, z: 0 }, way = () => (sim.carVelocity(vel), Math.atan2(vel.x, vel.z));
    let most = 0, last = way(), gain = 0, gains = 0;
    for (let k = 0; k < 15; k++) {
      const st = Math.min(1, 0.06 + k * 0.075);
      for (let n = 0; n < q; n++) {
        const e = want - v();
        sim.setInput(Math.max(0, Math.min(1, 0.25 + e * 0.6)), e < -2 ? 0.2 : 0, st, false);
        step();
      }
      const now = way(), turn = Math.abs(Math.atan2(Math.sin(now - last), Math.cos(now - last))) / (q * dt), speed = Math.hypot(vel.x, vel.z);
      last = now;
      if (speed < want * 0.8 || Math.abs(s()[S.bodySlip]) > 0.4 || s()[S.contacts] < 2) break;
      if (k > 0 && k < 4) {
        gain += turn / speed / st;
        gains++;
      }
      most = Math.max(most, (turn * speed) / grip());
    }
    if (gains) steer[i] = gain / gains;
    lat[i] = most;
  }
  lat[0] = lat[1];
  steer[0] = steer[1];
  for (let i = 2; i < N; i++) {
    if (!lat[i]) lat[i] = lat[i - 1];
    if (!steer[i]) steer[i] = steer[i - 1] * (((i - 1) / i) ** 2);
  }
  const r = (a: number[], d: number) => a.map((q) => +q.toFixed(d));
  return { acc: r(acc, 2), brk: r(brk, 2), lat: r(lat, 2), steer: r(steer, 5), top: +top.toFixed(1) };
}
