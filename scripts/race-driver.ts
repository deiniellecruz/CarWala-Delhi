/**
 * A driver for the headless checks of circuit racing: takes real cars of the real physics round the real circuit's
 * colliders, looking ahead along `Track.line` for how fast each bend goes on the grip there is right now.
 * Used by scripts/race-physics-check.ts. Needs `--import ./scripts/traffic-sim-hooks.mjs` (extensionless imports).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Track } from '../src/circuit/Track.ts';
import { solids } from '../src/circuit/surfaceMesh.ts';
import { carById, type CarDef } from '../src/cars/catalog.ts';
import { applyCar, noUpgrades, type OwnedCar } from '../src/cars/upgrades.ts';
import { fitRaceCar } from '../src/race/setup.ts';
import type { TyreKind } from '../src/race/types.ts';
import { RACE, RIDE, S, SimBridge, Surface } from '../src/sim/SimBridge.ts';

export const DT = 1 / 120;
const file = (p: string) => readFileSync(fileURLToPath(new URL('../' + p, import.meta.url)));
export const wasm = () => (process.env.SIM_WASM ? readFileSync(process.env.SIM_WASM) : file('src/sim/generated/carwala_sim.wasm'));

let loaded: Track | null = null;
export const theTrack = () => (loaded ??= Track.parse(JSON.parse(file('public/circuits/buddh.json').toString())));

/** The physics with the circuit in it, as Circuit.ts builds it. */
export async function circuitSim(): Promise<SimBridge> {
  const sim = await SimBridge.open(wasm(), DT);
  const kind = { asphalt: Surface.Asphalt, grass: Surface.Grass, gravel: Surface.Gravel, kerb: Surface.Kerb, wall: Surface.Asphalt, tyres: Surface.Tyres } as const;
  for (const m of solids(theTrack())) if (!sim.addTrimesh(m.pos, m.idx, kind[m.ground], true)) throw new Error(`${m.ground} refused`);
  return sim;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Metres between the points of a driver's plan. */
const STEP = 5;
/** What a car does on the skid pad at 10, 20, 30… m/s: cornering and braking, m/s², on tyres of `grip`. */
export interface Can { corner: number[]; brake: number[]; grip: number; top: number; to100: number; to200: number }
const at = (t: number[], v: number) => {
  const f = clamp(v / 10 - 1, 0, t.length - 1), i = Math.min(t.length - 2, Math.floor(f));
  return t[i] + (t[i + 1] - t[i]) * (f - i);
};

/** Tries a car out on a flat plane (about a tenth of a second of work). */
export async function skidPad(def: CarDef, tyre: TyreKind = 'medium', full = false): Promise<Can> {
  const sim = await SimBridge.open(wasm(), DT), v = { x: 0, y: 0, z: 0 };
  fitRaceCar(sim, def, 0, tyre, 0);
  const speed = () => (sim.carVelocity(v), Math.hypot(v.x, v.z));
  const start = (s: number) => {
    fitRaceCar(sim, def, 0, tyre, 0);
    sim.place(0, 0.75 + def.wheelRadius * 0.4, 0, 0, s);
    sim.setInput(0, 0, 0, false);
    for (let i = 0; i < 12; i++) sim.step();
  };
  const can: Can = { corner: [], brake: [], grip: 1, top: 0, to100: 0, to200: 0 };
  start(0);
  sim.setInput(1, 0, 0, false);
  for (let i = 0, last = 0; i < 90 / DT; i++) {
    sim.step();
    const s = speed();
    if (!can.to100 && s > 100 / 3.6) can.to100 = i * DT;
    if (!can.to200 && s > 200 / 3.6) can.to200 = i * DT;
    if (i % 240 === 239) {
      if (s - last < 0.12) break;
      last = s;
    }
    can.top = Math.max(can.top, s);
  }
  for (let s = 10; s <= 100; s += 10) {
    if (s > can.top + 10) {
      can.corner.push(can.corner.at(-1)!);
      can.brake.push(can.brake.at(-1)!);
      continue;
    }
    let best = 0;
    for (const lock of full ? [0.2, 0.35, 0.5, 0.7, 1] : [0.35, 0.65, 1]) {
      start(s);
      let sum = 0, n = 0;
      for (let i = 0; i < 260; i++) {
        sim.setInput(speed() < s ? 0.7 : 0, 0, Math.min(1, i / 40) * lock, false);
        const x = v.x, z = v.z, was = Math.hypot(x, z);
        sim.step();
        const now = speed();
        if (i < 140) continue;
        // Across the way it goes, for the speed it kept.
        sum += Math.abs(x * v.z - z * v.x) / (was * now + 1e-6) / DT * now * (now / s);
        n++;
      }
      best = Math.max(best, sum / n);
    }
    can.corner.push(best);
    start(s);
    const from = speed();
    sim.setInput(0, 1, 0, false);
    let i = 0;
    for (; i < 60 && speed() > 2; i++) sim.step();
    can.brake.push((from - speed()) / (i * DT));
  }
  const r = sim.race;
  start(20);
  can.grip = (r[RACE.grip] + r[6 + RACE.grip] + r[12 + RACE.grip] + r[18 + RACE.grip]) / 4 || 1;
  return can;
}

export interface LapLog { time: number; wear: number; core: number; surface: number; vmax: number }

export class Driver {
  s = 0;
  d = 0;
  laps: LapLog[] = [];
  /** Seconds since it was put on the track. */
  t = 0;
  vmax = 0;
  /** Worst body slip, most metres off the line, seconds with all wheels up, seconds off the road, falls. */
  slip = 0;
  off = 0;
  air = 0;
  grass = 0;
  falls = 0;
  private lapFrom = 0;
  private falling = false;
  private stuck = 0;
  resets = 0;
  readonly track = theTrack();
  private readonly loc = { s: 0, d: 0, on: 'track' as const };
  private readonly q = { d: 0, v: 0 };
  private readonly p = this.track.at(0);
  private readonly k: { wb: number; lock: number; hs: number; lean: number };
  private readonly can: Can;
  /** Speed for every 5 m of the lap on the grip of the moment. */
  private readonly plan = new Float32Array(Math.ceil(this.track.length / STEP));
  private planned = 0;
  /** Seconds between what it decides and what the car does about it: it looks that much further ahead (as people do). */
  lag = 0;
  /** Sideways push the bend ahead needs, m/s², + = right. */
  push = 0;
  /** Speed it is after, m/s. */
  want = 0;
  private heat = [0, 0, 0];
  private heatN = 0;
  readonly control = { throttle: 0, brake: 0, steer: 0 };

  constructor(readonly sim: SimBridge, readonly def: CarDef, public tyre: TyreKind, public wearScale: number, can: Can, /** Share of the grip it dares to use. */ public nerve = 0.92) {
    fitRaceCar(sim, def, 0xffffff, tyre, wearScale);
    const t = sim.tuned, v = (k: string) => t?.params?.[k] ?? sim.getParam(sim.paramIndex(k));
    this.can = can;
    this.k = { wb: def.wheelbase, lock: (v('max_steer') * Math.PI) / 180, hs: v('hs_steer'), lean: def.style === 'bike' ? t?.leanMax ?? 0.7 : 0 };
  }

  /** On the racing line at `s`, rolling at `v`. */
  place(s: number, v: number) {
    const { track, p } = this;
    track.at(s, p);
    track.line(s, this.q);
    const a = track.at(s + 2), b = track.line(s + 2), x = p.x + p.dz * this.q.d, z = p.z - p.dx * this.q.d;
    this.sim.place(x, p.y + 0.72 + this.def.wheelRadius * 0.4, z, Math.atan2(a.x + a.dz * b.d - x, a.z - a.dx * b.d - z), v);
    this.s = track.wrap(s);
    this.lapFrom = NaN;
  }

  /** How fast every part of the lap goes on `grip` times what the car did on the skid pad, braking in time for it. */
  private think(grip: number) {
    const { plan, can, track } = this, n = plan.length;
    this.planned = grip;
    for (let i = 0; i < n; i++) {
      const v1 = track.line(i * STEP, this.q).v, r = (v1 * v1) / 9.81;
      let v = v1;
      // (Wings: the faster it goes the more it holds, so work up to it.)
      for (let k = 0; k < 12 && v1 < 99; k++) v = Math.min(130, Math.sqrt(r * grip * at(can.corner, v)));
      plan[i] = v1 < 99 ? v : 130;
    }
    for (let i = 2 * n; i-- > 0; ) {
      const b = plan[(i + 1) % n], v = plan[i % n];
      if (v > b) plan[i % n] = Math.min(v, Math.sqrt(b * b + 2 * (this.k.lean ? 0.55 : 0.8) * grip * at(can.brake, b) * STEP));
    }
  }

  /** Pedals and wheel for the next step. `water`: on the line, mm. */
  drive(others = 1) {
    const { sim, track, loc, k } = this, c = sim.curr, r = sim.race;
    this.t += DT;
    const x = c[S.pos], z = c[S.pos + 2], v = Math.hypot(sim.carVelocity(VEL).x, VEL.z), was = this.s;
    track.locate(x, z, this.s, loc);
    this.s = loc.s;
    this.d = loc.d;
    this.vmax = Math.max(this.vmax, v);
    for (let i = 0; i < 4; i++) {
      this.heat[0] += r[i * 6 + RACE.core] / 4;
      this.heat[1] += r[i * 6 + RACE.surface] / 4;
    }
    this.heatN++;
    if (was > track.length * 0.9 && this.s < track.length * 0.1) {
      if (!Number.isNaN(this.lapFrom)) this.laps.push({ time: this.t - this.lapFrom, wear: this.wear(), core: this.heat[0] / this.heatN, surface: this.heat[1] / this.heatN, vmax: this.vmax * 3.6 });
      this.lapFrom = this.t;
      this.heat = [0, 0, 0];
      this.heatN = 0;
      this.vmax = 0;
    }
    const down = this.def.style === 'bike' || this.def.style === 'auto' ? c[24 + 12 + 11] > 0 : false;
    if (down && !this.falling) this.falls++;
    this.falling = down;
    if (c[S.contacts] === 0 && !down) this.air += DT;
    const w = loc.d > 0 ? track.at(this.s, this.p).wl : track.at(this.s, this.p).wr;
    if (Math.abs(loc.d) > w + 1) this.grass += DT;
    if (v > 8) this.slip = Math.max(this.slip, Math.abs(c[S.bodySlip]));

    // Back on the road if it can't get there itself.
    const [qx, qy, qz, qw] = [c[3], c[4], c[5], c[6]], up = 1 - 2 * (qx * qx + qz * qz);
    void qy; void qw;
    this.stuck = this.t > 6 && (v < 2.5 || up < 0.3) && !down ? this.stuck + DT : 0;
    if (this.stuck > 4) {
      this.stuck = 0;
      this.resets++;
      const from = this.lapFrom;
      this.place(this.s, 8);
      this.lapFrom = from;
    }

    // Grip now (front and rear), then how fast each bend ahead goes and how soon to brake for it.
    const grip = Math.min(r[RACE.grip] + r[6 + RACE.grip], r[12 + RACE.grip] + r[18 + RACE.grip]) / 2;
    const mu = (r[RACE.weight] > 0 && Number.isFinite(grip) ? grip / this.can.grip : 1) * this.nerve * others;
    if (Math.abs(mu - this.planned) > 0.015) this.think(clamp(mu, 0.1, 1.4));
    const want = this.want = this.plan[Math.floor(track.wrap(this.s + v * (0.1 + this.lag)) / STEP) % this.plan.length];
    const e = want - v, u = this.control;
    u.throttle = clamp(e * 0.5 + 0.25, 0, 1);
    u.brake = clamp(-e * 0.45 - 0.05, 0, 1);
    // Washing out to the edge with the wheel hard over: lift, as anybody would.
    const wide = clamp((Math.abs(u.steer) - 0.75) * 4, 0, 1) * clamp((Math.abs(loc.d) - w + 3) / 2, 0, 1);
    if (loc.d * u.steer > 0) u.throttle *= 1 - 0.85 * wide;

    // Steers for a point ahead on the line.
    const L = k.lean ? 5 + v * 0.65 : 4.5 + v * 0.3;
    let h = Math.atan2(2 * (qx * qz + qw * qy), 1 - 2 * (qx * qx + qy * qy)), ax = x, az = z, ahead = this.s;
    const late = (k.lean ? 0.28 : 0) + this.lag;
    if (late > 0 && v > 6) {
      // A bike answers a quarter of a second late: steer from where the lean it has now will have taken it by then.
      const turn = k.lean ? (-9.81 * Math.tan(clamp(c[RIDE.lean], -1.1, 1.1))) / v : c[S.yawRate];
      h = Math.atan2(VEL.x, VEL.z) + turn * late * 0.5;
      ax += Math.sin(h) * v * late;
      az += Math.cos(h) * v * late;
      h += turn * late * 0.5;
      ahead += v * late;
    }
    const p = track.at(ahead + L, this.p), o = track.line(ahead + L, this.q).d * (k.lean ? 0.8 : 1);
    const tx = p.x + p.dz * o - ax, tz = p.z - p.dx * o - az;
    const lat = tx * Math.cos(h) - tz * Math.sin(h), dist = tx * tx + tz * tz, curve = (2 * lat) / dist;
    this.push = -v * v * curve;
    this.off = Math.max(this.off, Math.abs(loc.d - track.line(this.s, this.q).d));
    let steer: number;
    if (k.lean && v > 6) {
      steer = -Math.atan((v * v * curve) / 9.81) / k.lean;
      steer = u.steer + clamp(steer - u.steer, -DT * 4, DT * 4);
    }
    else steer = (-Math.atan(k.wb * curve) * 1.25) / (k.lock * (1 + (k.hs - 1) * clamp(v / 38, 0, 1)));
    u.steer = clamp(steer, -1, 1);
    sim.setInput(u.throttle, u.brake, u.steer, false);
  }

  wear() {
    const r = this.sim.race;
    return Math.max(r[0], r[6], r[12], r[18]);
  }
}
const VEL = { x: 0, y: 0, z: 0 };

export const byId = (id: string): CarDef => {
  const d = carById(id);
  if (d.id !== id) throw new Error(`no vehicle ${id}`);
  return d;
};

/**
 * A rough drive about town in five vehicles, over kerbs and bumps, into walls and traffic, in the wet, and a number that
 * stands for every bit of where it all ended up: any change to how the city drives changes it. (WebAssembly's floating
 * point is the same on every machine.)
 */
export async function cityDrive(bytes: BufferSource): Promise<string> {
  let h = 0x811c9dc5;
  for (const id of ['chhotu', 'kitsune', 'f1', 'bullet', 'tuktuk']) {
    const sim = await SimBridge.open(bytes, DT), def = byId(id);
    applyCar(sim, def, { upgrades: { ...noUpgrades(), engine: 2, tires: 1, suspension: 1 }, look: { ride: 0 } as OwnedCar['look'], compound: -1, damage: 0 }, 0);
    sim.addBox([60, 0.09, 4], [0, 0.09, 90], undefined, Surface.Kerb);
    sim.addBox([200, 0.02, 60], [0, 0.02, 300], undefined, Surface.Dirt);
    sim.addBox([2, 2, 30], [14, 2, 180]);
    sim.addTrimesh(new Float32Array([-60, 0, 130, 60, 0, 130, -60, 0.6, 140, 60, 0.6, 140, -60, 0, 150, 60, 0, 150]), new Uint32Array([0, 2, 1, 1, 2, 3, 2, 4, 3, 3, 4, 5]), Surface.Asphalt, true);
    const npc = sim.addNpc(0.9, 0.7, 2.1), pose = new Float32Array(5);
    sim.resetCar();
    for (let t = 0; t < 2400; t++) {
      sim.setConditions(def.power ?? 1, t > 1400 ? 0.7 : 0);
      pose.set([npc, 3 + t * 0.01, 0.1, 110 + t * 0.05, t * 0.002]);
      sim.setNpcPoses(pose, 1);
      const k = t % 600;
      sim.setInput(k < 420 ? 1 : 0, k > 470 ? 0.9 : 0, k > 200 && k < 260 ? 1 : k > 300 && k < 380 ? -0.7 : 0, k > 420 && k < 470);
      sim.step();
      if (t % 60) continue;
      for (const b of new Uint32Array(sim.curr.buffer, sim.curr.byteOffset, sim.curr.length)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    }
  }
  return h.toString(16).padStart(8, '0');
}
