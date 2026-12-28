import { carById } from '../../cars/catalog';
import type { Track } from '../../circuit/Track';
import { RACE, S, W, type CarHit, type CarSim, type SimBridge } from '../../sim/SimBridge';
import { Driver, type Scene } from '../bots/Driver';
import { Lane } from '../bots/lane';
import { isBot, mannerOf, seeded } from '../bots/people';
import { shouldStop } from '../bots/strategy';
import { FX, type CarFrame, type Progress, type RaceLink } from '../link/types';
import { Referee } from '../rules';
import { classOf, fitRaceCar } from '../setup';
import { wearScale } from '../tyreModel';
import { TYRES, type Damage, type RaceNews, type RaceSettings, type TrackWeather } from '../types';
import { waterUnder, weatherAt, windDirection } from '../weather';
import { harm, mend, repairTime, shared } from './harm';
import { newRaceCar, type RaceCar } from './RaceCar';

/** What the field tells whoever draws it. */
export interface FieldEvents {
  news?(n: RaceNews): void;
  /** A blow of `dv` m/s to a car's body (car.blowAt, car.blowDir). */
  crash?(car: RaceCar, dv: number): void;
  part?(car: RaceCar, bit: number): void;
  fire?(car: RaceCar, on: boolean): void;
  /** Repaired, or put back: new tyres, whole again. */
  mended?(car: RaceCar): void;
  /** Put somewhere else at once. */
  placed?(car: RaceCar): void;
  crew?(box: number, act: 'none' | 'ready' | 'work' | 'go', seconds: number, car: RaceCar): void;
  /** Taken away (a wreck cleared, someone left). */
  cleared?(car: RaceCar): void;
}

const GHOST = 3, RESET = 3;
/** A fire goes out by itself after so many seconds. */
const FIRE = 9;
/** Session storage: one's own tyres and damage, for a page loaded again in mid-race. */
const KEPT = 'carwala.circuit.car';
/** After so many seconds of standing in the gravel one is told of the reset key. */
export const BOGGED = 3;
/** Over the white line by this much counts, m from the middle of the inner tyres (their width, and the benefit of the doubt). */
const LIMIT = 0.45;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/**
 * All the cars of one race: the player's, the bots', and those driven elsewhere, each a real one in the physics.
 * Moves the race along by the rules, without drawing anything: the checks run whole races through it, the game
 * (RaceSession) puts pictures and sound to it.
 */
export class Field implements Scene {
  readonly cars: RaceCar[] = [];
  readonly ref: Referee;
  readonly lane: Lane;
  readonly weather: TrackWeather = { rain: 0, water: 0, line: 0, airTemp: 30, trackTemp: 35, cloud: 0, wind: 0 };
  readonly ghosts: boolean;
  readonly set: RaceSettings;
  /** The player's own car (null when only watching). */
  readonly mine: RaceCar | null;
  time = -99;
  /** The player's hands: read every frame by whoever has them. */
  readonly hands = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** The player jumped the lights: the car is let go early. */
  private early = false;
  private pressed = true;
  private soon: TrackWeather = { rain: 0, water: 0, line: 0, airTemp: 30, trackTemp: 35, cloud: 0, wind: 0 };
  private byIndex: (RaceCar | null)[] = [];
  private wear: number;
  private wind: { x: number; z: number };
  private dice: () => number;
  private stops: (() => void)[] = [];
  private tick = 0;
  private shown = new Map<number, string>();
  private prog: Progress = { lap: 0, s: 0, tyre: 'soft', pit: false, penalty: 0, state: 'racing', stops: 0 };
  private lapsTold = new Map<number, number>();
  private vel = { x: 0, y: 0, z: 0 };
  private asked = new Map<number, number>();
  private loc = { s: 0, d: 0, on: 'track' as const };
  private pl = { u: 0, d: 0 };
  private lapTime = 100;

  constructor(readonly link: RaceLink, readonly track: Track, private sim: SimBridge, private ev: FieldEvents) {
    this.set = link.settings;
    this.ghosts = this.set.contact === 'ghost';
    this.wear = wearScale(this.set);
    this.wind = windDirection(link.seed);
    this.dice = seeded(link.seed ^ 0x3c6e);
    this.lane = new Lane(track);
    this.ref = new Referee(track, this.set, (n) => {
      // (Who has finished, and as what, is the room's to say: see `follow`.)
      if (n.t !== 'finish' && n.t !== 'out') this.ev.news?.(n);
    });
    weatherAt(link.seed, this.set.weather, this.set.hour, -11, this.weather);
    link.grid.forEach((id, place) => this.enter(id, place));
    this.mine = this.cars.find((c) => c.id === link.me) ?? null;
    this.stops.push(sim.onCarHit((h) => this.hit(h)));
    link.onHit((from, j, p, to) => {
      const c = this.cars.find((x) => x.id === to);
      if (!c?.local || c.seeThrough) return;
      c.sim.applyCarImpulse(j[0], j[1], j[2], p[0], p[1], p[2]);
      this.blow(c, j, p, this.cars.find((x) => x.id === from)?.index ?? -1);
    });
    this.stops.push(link.on((what) => what === 'racers' && this.sync()));
  }

  dispose() {
    for (const f of this.stops) f();
    for (const c of this.cars) if (c.index) (c.sim as CarSim).remove();
    this.cars.length = 0;
    this.sim.setGhost(false);
    this.sim.setPitLimiter(false);
  }

  private enter(id: number, place: number) {
    const link = this.link, racer = link.racers.find((r) => r.id === id);
    if (!racer) return;
    const me = id === link.me, bot = isBot(id), def = carById(racer.car), sim = me ? this.sim : this.sim.addCar();
    const local = me || (bot && link.runsBots);
    fitRaceCar(sim, def, racer.paint, racer.tyre, this.wear);
    // (Assists as in the game's Arcade handling, whatever the player has set for the city.)
    const g = this.track.grid(place), at = this.track.locate(g.x, g.z), mass = sim.getParam(sim.paramIndex('mass')) || 1200;
    const driver = new Driver(this.track, this.lane, def.id, mannerOf(id), bot ? this.set.botSkill : 1, seeded(link.seed ^ (id * 7919)));
    const box = this.track.pit.box(place);
    const c = newRaceCar({ id, racer, def, cls: classOf(def), mass, sim, index: me ? 0 : (sim as CarSim).id, local, driver, auto: bot, entry: this.ref.add(id, at.s, racer.tyre) }, place, box.u);
    this.cars.push(c);
    this.byIndex[c.index] = c;
    this.put(c, g.x, g.y, g.z, g.yaw, 0);
    sim.setGhost(this.ghosts);
    sim.setPitLimiter(false);
    if (this.set.damage !== 'off') sim.setDamageForces(c.damage);
    // (The page was loaded again in the middle of the race: one's own car, and the bots too if nobody else drove them.)
    const was = local ? link.last(id) : null;
    if (was) this.adopt(c, was);
    c.driver.begin(c);
  }

  /** Someone left, or the bots are ours to drive now. */
  private sync() {
    for (const c of this.cars) {
      const there = !this.link.left.has(c.id) && this.link.racers.some((r) => r.id === c.id);
      if (!there && !c.gone && !c.local) this.clear(c);
      if (there && !c.local && isBot(c.id) && this.link.runsBots) {
        (c.sim as CarSim).unfollow();
        c.local = true;
        this.adopt(c, this.link.last(c.id));
        c.driver.begin(c);
      }
    }
  }

  /** A car in the middle of its race goes on from where it was last seen, with the laps the room has for it. */
  private adopt(c: RaceCar, f: CarFrame | null) {
    const st = this.link.standings.find((s) => s.id === c.id), e = c.entry, L = this.track.length;
    if (f) this.put(c, f.x, f.y, f.z, Math.atan2(2 * (f.qw * f.qy + f.qx * f.qz), 1 - 2 * (f.qy * f.qy + f.qx * f.qx)), Math.hypot(f.vx, f.vz));
    // (Fresh tyres put the wheels right, so before the damage.)
    if (st) c.sim.setRaceTyres(st.tyre, this.wear);
    const own = c.id === this.link.me && st ? this.recall(st.stops) : null;
    if (own) for (let i = 0; i < 4; i++) c.sim.setTyre(i, own.wear[i], own.heat[i], own.core[i]);
    if (f) {
      // (Seen from outside only; what the engine had taken, only one's own page still knows. With damage off it only shows.)
      if (own) Object.assign(c.damage, own.damage);
      c.damage.lost = f.lost;
      if (this.set.damage !== 'off') c.sim.setDamageForces(c.damage);
    }
    if (!st) return;
    this.time = this.link.now();
    e.lap = st.lap;
    e.s = c.s;
    // (On the grid still, or a little short of the line: the lap in hand is less than none.)
    e.gone = e.far = st.lap * L + (st.lap === 0 && c.s > L * 0.9 && this.time < 20 ? c.s - L : c.s);
    e.sector = c.s >= this.track.sectors[1] ? 2 : c.s >= this.track.sectors[0] ? 1 : 0;
    e.lapStart = e.sectorAt = this.time;
    e.invalid = true;
    e.last = st.last;
    e.best = st.best;
    e.stops = st.stops;
    e.used |= 1 << TYRES.indexOf(st.tyre);
    e.tyre = st.tyre;
    e.tyreAge = st.tyreAge;
    e.penalty = st.penalty;
    e.state = st.state;
    this.lapsTold.set(c.id, st.lap);
  }

  private kept = 0;
  /** Once a second: what only this page knows of one's own car, so that loading it again is no free pit stop. */
  private keep(c: RaceCar, race: Float32Array) {
    if (this.time < 0 || (this.time - this.kept < 1 && this.time >= this.kept)) return;
    this.kept = this.time;
    const four = (k: number) => [0, 1, 2, 3].map((i) => +race[i * RACE.stride + k].toFixed(4));
    try {
      sessionStorage.setItem(KEPT, JSON.stringify({ seed: this.link.seed, id: c.id, stops: c.entry.stops, wear: four(RACE.wear), heat: four(RACE.surface), core: four(RACE.core), damage: c.damage }));
    } catch {
      /* no storage: then not */
    }
  }
  private recall(stops: number): { wear: number[]; heat: number[]; core: number[]; damage: Damage } | null {
    try {
      const k = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null');
      return k && k.seed === this.link.seed && k.id === this.link.me && k.stops === stops ? k : null;
    } catch {
      return null;
    }
  }

  /** Puts a car somewhere at once. */
  private put(c: RaceCar, x: number, y: number, z: number, yaw: number, speed: number) {
    c.sim.place(x, y + 0.05, z, yaw, speed);
    this.read(c);
    this.locate(c);
  }

  yellowAt(s: number, but: number) {
    return this.ref.yellowAt(s, but);
  }
  blue(c: RaceCar) {
    return this.ref.blue(c.entry);
  }

  /** Before every physics step. Drivers steer 60 times a second. */
  step(dt: number) {
    const odd = this.tick++ & 1;
    for (const c of this.cars) {
      if (!c.local || c.gone || (c.index & 1) !== odd) continue;
      this.read(c);
      if (c.auto || c.stop.stage === 'box' || this.guided(c)) {
        this.locate(c);
        c.driver.drive(c, this, dt * 2);
      } else this.steer(c);
    }
  }

  /** The player's car finds its own box, and its way out of it. */
  private guided(c: RaceCar) {
    const p = c.stop;
    return (p.stage === 'lane' && p.u > p.boxU - 60 && !p.served) || (p.stage === 'out' && p.u < p.boxU + 18);
  }

  /** The player's hands on the car. On the grid it is held until the lights go out, or the throttle goes down afresh once all five are on. */
  private steer(c: RaceCar) {
    const h = this.hands;
    if (this.time < 0 && !this.early) {
      const down = h.throttle > 0.5;
      if (down && !this.pressed && this.link.lights() === 5) this.early = true;
      this.pressed = down;
      c.sim.setInput(Math.max(h.throttle, 0.06), 1, 0, true);
      return;
    }
    if (c.entry.state === 'out') return c.sim.setInput(0, 0.4, h.steer * 0.3, false);
    c.sim.setInput(h.throttle, h.brake, h.steer, h.handbrake);
  }

  private read(c: RaceCar) {
    const s = c.sim.curr, qx = s[S.quat], qy = s[S.quat + 1], qz = s[S.quat + 2], qw = s[S.quat + 3];
    c.x = s[S.pos];
    c.y = s[S.pos + 1];
    c.z = s[S.pos + 2];
    const fx = 2 * (qx * qz + qw * qy), fz = 1 - 2 * (qx * qx + qy * qy), l = Math.hypot(fx, fz) || 1;
    c.fx = fx / l;
    c.fz = fz / l;
    c.up = 1 - 2 * (qx * qx + qz * qz);
    // (The physics only keeps the speed of cars it drives itself.)
    c.speed = c.local ? s[S.speed] : c.vx * c.fx + c.vz * c.fz;
    c.sim.carVelocity(this.vel);
    c.vx = this.vel.x;
    c.vz = this.vel.z;
  }

  private locate(c: RaceCar) {
    const q = this.track.locate(c.x, c.z, c.s || undefined, this.loc), p = this.track.at(q.s, this.tq);
    c.s = q.s;
    c.d = q.d;
    c.on = q.on;
    c.along = c.vx * p.dx + c.vz * p.dz;
    const l = q.on === 'pit' || c.stop.stage !== 'none' || c.stop.call ? this.track.pit.locate(c.x, c.z, this.pl) : null;
    // (The lane runs beside the track for a while at both ends: in it only between its middle and its edges.)
    c.stop.u = l && (q.on === 'pit' || c.stop.stage !== 'none' || Math.abs(l.d) < 2.5) ? l.u : NaN;
    c.stop.d = l ? l.d : 0;
  }

  /** Once a frame, after the physics. */
  frame(dt: number) {
    const t = (this.time = this.link.now()), L = this.link, w = weatherAt(L.seed, this.set.weather, this.set.hour, t, this.weather);
    weatherAt(L.seed, this.set.weather, this.set.hour, t + 100, this.soon);
    for (const seen of L.frames()) this.lead(seen.id, seen.frame, seen.drawnAt < t - 1);
    for (const c of this.cars) {
      if (c.gone) continue;
      this.read(c);
      this.locate(c);
      c.hitAgo += dt;
      if (c.blowT > 0 && (c.blowT -= dt) <= 0) this.settle(c);
      if (c.local) this.own(c, t, dt, w);
      this.fade(c, dt);
    }
    this.air();
    if (t > 0) this.ref.clock(t);
    this.follow();
    for (const c of this.cars) if (c.local) this.report(c);
  }

  /** A car driven on another computer goes where that one says. */
  private lead(id: number, q: CarFrame, stale: boolean) {
    const c = this.cars.find((x) => x.id === id);
    if (!c || c.local || c.gone) return;
    (c.sim as CarSim).follow(q.x, q.y, q.z, q.qx, q.qy, q.qz, q.qw, q.vx, q.vy, q.vz);
    Object.assign(c.frame, q);
    if (stale) c.ghost = Math.max(c.ghost, 0.5);
    const fresh = c.frame.lost & ~c.damage.lost;
    for (let b = 1; b <= fresh; b <<= 1) if (fresh & b) this.ev.part?.(c, b);
    if (c.damage.lost && !c.frame.lost) this.ev.mended?.(c);
    c.damage.lost = c.frame.lost;
    const fire = (c.frame.fx & FX.fire) !== 0;
    if (fire !== c.damage.fire) this.ev.fire?.(c, (c.damage.fire = fire));
  }

  /** A car this game drives: the rules, its stop, its damage. */
  private own(c: RaceCar, t: number, dt: number, w: TrackWeather) {
    const e = c.entry, track = this.track, race = c.sim.race;
    if (e.state === 'out') return this.wreck(c, dt);

    // Under the tyres.
    c.water = c.on === 'track' || c.on === 'kerb' ? waterUnder(w, c.d - track.line(c.s, this.ld).d) : w.water;
    c.sim.setTrack(c.water, w.trackTemp, w.airTemp);
    const g = (race[RACE.grip] + race[RACE.grip + 6] + race[RACE.grip + 12] + race[RACE.grip + 18]) / 4;
    if (g > 0.05 && c.on !== 'grass' && c.on !== 'gravel') c.grip += (g - c.grip) * Math.min(1, dt * 1.2);

    // The referee.
    const q = c.sight, half = c.def.track / 2 + LIMIT, edge = track.at(c.s, this.tp), p = c.stop, inLane = !Number.isNaN(p.u) && p.stage !== 'none';
    q.s = c.s;
    q.v = c.along;
    q.speed = Math.hypot(c.vx, c.vz);
    q.pit = inLane;
    q.off = !inLane && (c.d > 0 ? c.d - half > edge.wl : -c.d - half > edge.wr) && c.on !== 'pit';
    q.inTheWay = c.d < edge.wl + 3 && c.d > -edge.wr - 3 && !inLane;
    if (t < 0) this.ref.waiting(e, this.track.delta(track.wrap(e.grid), c.s));
    else this.ref.see(e, q, t, dt);

    // A fire costs power, not the race: the engine gets weaker while it burns, and then it goes out by itself.
    if (c.damage.fire) {
      c.burn += dt;
      c.damage.engine = Math.min(1, c.damage.engine + dt * 0.1);
      if (this.set.damage !== 'off') c.sim.setDamageForces(c.damage);
      if (c.burn > FIRE) {
        c.burn = 0;
        this.ev.fire?.(c, (c.damage.fire = false));
      }
    }
    if (e.state !== 'racing') {
      // Past the flag: the car brings itself round, whoever drove it.
      c.auto = true;
      c.driver.ease = 0.62;
      p.call = false;
    }
    if (t > 0) this.pit(c, dt);
    this.trouble(c, dt);
    // How far these tyres must last: home, or about to the stop everyone has to make.
    if (c.auto) {
      const home = this.set.laps * track.length - Math.max(0, e.gone), due = this.set.mustStop && !e.stops ? Math.max(track.length * 0.5, home * 0.55) : home;
      c.driver.stint = Math.min(home, due);
    }
    // A bot thinks about a stop once a lap, before the last corner.
    if (c.auto && e.state === 'racing' && p.stage === 'none' && !p.call && track.delta(c.s, track.pit.enter) < 420 && track.delta(c.s, track.pit.enter) > 300 && this.asked.get(c.id) !== e.lap) {
      this.asked.set(c.id, e.lap);
      p.call = shouldStop(c, this.set, w, this.soon, e.best || c.driver.plan.time || this.lapTime, this.dice());
    }
  }
  private ld = { d: 0, v: 0 };
  private tq = { x: 0, y: 0, z: 0, dx: 0, dz: 0, bank: 0, slope: 0, wl: 0, wr: 0, k: 0 };
  private tp = { x: 0, y: 0, z: 0, dx: 0, dz: 0, bank: 0, slope: 0, wl: 0, wr: 0, k: 0 };

  // ---- The pits ----

  private pit(c: RaceCar, dt: number) {
    const p = c.stop, lane = this.track.pit, e = c.entry;
    const limited = !Number.isNaN(p.u) && p.u > lane.limitFrom && p.u < lane.limitTo && p.stage !== 'none';
    if (limited !== c.limiter) c.sim.setPitLimiter((c.limiter = limited), lane.limit);
    if (limited && p.stage !== 'box') this.ref.pitSpeed(e, Math.abs(c.speed), lane.limit, dt);
    switch (p.stage) {
      case 'none':
        if (!Number.isNaN(p.u) && c.on === 'pit' && p.u > 25 && p.u < p.boxU - 20 && c.along > 0) {
          p.stage = 'lane';
          p.served = false;
          this.ev.news?.({ t: 'pit', id: c.id, in: true });
          this.ev.crew?.(p.box, 'ready', 0, c);
          c.driver.begin(c);
        }
        break;
      case 'lane':
        if (Math.abs(p.u - p.boxU) < 1.1 && Math.abs(c.speed) < 0.6) {
          p.stage = 'box';
          const crew = c.cls === 'bike' ? 3 + this.dice() : 2.2 + this.dice() * 1;
          p.total = p.left = crew + (c.plan.repair ? repairTime(c.damage) : 0);
          p.hold = 0;
          this.ev.crew?.(p.box, 'work', p.total, c);
        } else if (p.u > p.boxU + 6 || Number.isNaN(p.u)) p.stage = Number.isNaN(p.u) ? 'none' : 'out';
        break;
      case 'box':
        if (p.left > 0) {
          p.left -= dt;
          if (p.left > 0) break;
          p.left = 0;
          c.sim.setRaceTyres(c.plan.tyre, this.wear);
          if (c.plan.repair) mend(c.damage);
          if (this.set.damage !== 'off') c.sim.setDamageForces(c.damage);
          if (c.damage.fire) this.ev.fire?.(c, (c.damage.fire = false));
          c.burn = 0;
          this.ref.stopped(e, c.plan.tyre);
          this.ev.mended?.(c);
          break;
        }
        p.hold += dt;
        // Out when nobody is about to come past.
        if (p.hold < 6 && !this.ghosts && this.cars.some((o) => o !== c && !o.gone && o.stop.stage !== 'box' && o.stop.u > p.boxU - 32 && o.stop.u < p.boxU + 4 && o.speed > 4)) break;
        p.stage = 'out';
        p.served = true;
        p.call = false;
        c.driver.begin(c);
        this.ev.crew?.(p.box, 'go', 0, c);
        this.ev.news?.({ t: 'pit', id: c.id, in: false, seconds: p.total + p.hold, tyre: c.plan.tyre });
        break;
      case 'out':
        if (Number.isNaN(p.u) || p.u > lane.length - 4) {
          p.stage = 'none';
          p.u = NaN;
          p.call = false;
          c.driver.begin(c);
        }
    }
  }

  // ---- Blows ----

  private hit(h: CarHit) {
    const c = this.byIndex[h.car];
    if (!c || c.gone) return;
    const by = h.by >= 0 ? this.byIndex[h.by] : null;
    if (c.local) this.blow(c, h.impulse, h.point, h.by);
    else if (by?.local) this.link.hit(c.id, h.impulse, h.point, by.id);
  }

  /** Adds up what a car takes over the few steps of one crash. */
  private blow(c: RaceCar, j: readonly [number, number, number], at: readonly [number, number, number], by: number) {
    const size = Math.hypot(j[0], j[1], j[2]), dv = size / c.mass;
    // (Wheels landing and kerbs are not crashes.)
    if (dv < 0.25 || (by < 0 && Math.abs(j[1]) > size * 0.85)) return;
    const rx = at[0] - c.x, rz = at[2] - c.z, k = dv / (c.blow + dv);
    if (c.blowT <= 0) c.blowT = 0.09;
    // (Pushes to and fro in one crash cancel out: what counts is how much the car's speed changed in all.)
    const w = c.blowJ;
    w[0] += j[0];
    w[1] += j[1];
    w[2] += j[2];
    c.blow = Math.hypot(w[0], w[1], w[2]) / c.mass;
    c.blowX += ((rx * c.fz - rz * c.fx) / (c.def.width / 2) - c.blowX) * k;
    c.blowZ += ((rx * c.fx + rz * c.fz) / (c.def.length / 2) - c.blowZ) * k;
    for (let i = 0; i < 3; i++) {
      c.blowAt[i] = at[i];
      c.blowDir[i] = j[i] / size;
    }
    c.blowBy = by;
  }

  private settle(c: RaceCar) {
    const dv = c.blow, x = clamp(c.blowX, -1, 1), z = clamp(c.blowZ, -1, 1), by = c.blowBy >= 0 ? this.byIndex[c.blowBy] : null;
    c.blow = c.blowX = c.blowZ = c.blowT = 0;
    c.blowJ.fill(0);
    if (dv < 0.5) return;
    if (dv > 1) c.hitAgo = 0;
    if (by) this.ref.bumped(c.id);
    // Into the back or side of someone, and faster than he was.
    if (by?.local && by.sight && dv > 9 && z < 0.4 && by.speed > c.speed + 5) this.ref.ramming(by.id, dv);
    this.ev.crash?.(c, dv);
    if (!c.local || c.entry.state === 'out') return;
    const got = harm(c.damage, c.cls, this.set.damage, by ? shared(dv, c.cls, c.mass, by) : dv, x, z, this.dice);
    if (this.set.damage !== 'off') {
      c.sim.setDamageForces(c.damage);
    }
    for (let b = 1; b <= got.lost; b <<= 1) if (got.lost & b) this.ev.part?.(c, b);
    if (got.fire) this.ev.fire?.(c, true);
  }

  /** Out of the race. */
  retire(c: RaceCar, why: string) {
    if (c.entry.state !== 'racing') return;
    this.ref.out(c.entry, why);
    c.outFor = 0;
    c.resetIn = 0;
    this.shown.set(c.id, 'out');
    this.ev.news?.({ t: 'out', id: c.id, why });
  }

  /** A car that is out rolls to a stop, stands there under yellow flags for a while and is then taken away. */
  private wreck(c: RaceCar, dt: number) {
    c.outFor += dt;
    if (c.auto) c.sim.setInput(0, Math.abs(c.speed) > 1 ? 0.5 : 0, c.driver ? clamp((c.d > 0 ? -1 : 1) * 0.12, -1, 1) : 0, Math.abs(c.speed) <= 1);
    const q = c.sight, e = this.track.at(c.s, this.tp);
    q.s = c.s;
    q.v = c.along;
    q.speed = Math.hypot(c.vx, c.vz);
    q.pit = false;
    q.inTheWay = c.d < e.wl + 3 && c.d > -e.wr - 3;
    this.ref.see(c.entry, q, this.time, dt);
    if (c.outFor > 16) this.clear(c);
  }

  private clear(c: RaceCar) {
    c.gone = true;
    c.seeThrough = true;
    c.sim.setGhost(true);
    c.sim.setInput(0, 0, 0, true);
    // (Off the premises, on the plain beyond.)
    c.sim.place(this.track.origin[0] + 3000 + c.index * 20, 1, this.track.origin[1] + 3000, 0, 0);
    this.ref.clearYellow(c.id);
    this.ev.cleared?.(c);
  }

  // ---- Stuck, upside down, astray ----

  /** The reset key. */
  askReset(c: RaceCar) {
    if (c.entry.state === 'out' || this.time < 0 || c.stop.stage === 'box') return;
    if (c.bogged > BOGGED) c.resetIn = 0.01;
    else c.resetIn ||= RESET;
  }

  private trouble(c: RaceCar, dt: number) {
    if (this.time < 3 || c.stop.stage === 'box') return;
    c.roof = c.up < 0.35 ? c.roof + dt : 0;
    c.stuck = Math.abs(c.speed) < 1.5 && c.auto ? c.stuck + dt : 0;
    c.bogged = !c.auto && Math.abs(c.speed) < 1.4 && (c.on === 'gravel' || c.on === 'grass') ? c.bogged + dt : 0;
    // Far from where its lap stands (over the barrier, across the infield).
    if ((c.roof > 2.5 || c.stuck > 7 || c.entry.stray > 4 || c.y < this.track.at(c.s, this.tp).y - 12) && !c.resetIn) c.resetIn = RESET;
    if (c.resetIn > 0) {
      c.resetIn -= dt;
      if (c.resetIn <= 0) this.reset(c);
    }
  }

  private reset(c: RaceCar) {
    const L = this.track, line = { d: 0, v: 0 }, p = L.at(0);
    c.resetIn = c.roof = c.stuck = c.bogged = 0;
    // On the line where it left the road, or the nearest place behind it that is free.
    for (let k = 0; k < 40; k++) {
      const s = L.wrap(c.entry.s - (k >> 1) * 6), side = k & 1 ? -1 : 1;
      L.at(s, p);
      const d = clamp(L.line(s, line).d * (k & 1 ? 0 : 1) + (k & 1 ? side * 2.5 : 0), -p.wr + 1.5, p.wl - 1.5), x = p.x + p.dz * d, z = p.z - p.dx * d;
      if (k < 39 && this.cars.some((o) => o !== c && !o.gone && (o.x - x) ** 2 + (o.z - z) ** 2 < 49)) continue;
      this.put(c, x, L.heightAt(s, d, x, z) + 0.25, z, Math.atan2(p.dx, p.dz), 8);
      break;
    }
    c.stop.stage = 'none';
    c.stop.call = false;
    c.stop.u = NaN;
    this.ref.moved(c.entry, c.s);
    c.ghost = GHOST;
    c.driver.begin(c);
    this.ev.placed?.(c);
  }

  /** See-through while it has just been put back, and until it is clear of everyone. */
  private fade(c: RaceCar, dt: number) {
    if (c.ghost > 0) {
      c.ghost -= dt;
      if (c.ghost <= 0 && this.cars.some((o) => o !== c && !o.gone && (o.x - c.x) ** 2 + (o.z - c.z) ** 2 < 36)) c.ghost = 0.2;
    }
    // (In the pit lane nobody is worth crashing into. Nor is a car whose driver has dropped out: the server says which.)
    const see = this.ghosts || c.ghost > 0 || this.link.ghosts.has(c.id) || c.stop.stage === 'box' || c.stop.stage === 'out';
    if (see !== c.seeThrough) c.sim.setGhost((c.seeThrough = see));
  }

  /** The hole in the air behind each car: less drag on the straights, less wing in the corners. */
  private air() {
    const wx = this.wind.x * this.weather.wind, wz = this.wind.z * this.weather.wind, on = this.set.slipstream && !this.ghosts;
    for (const c of this.cars) {
      if (c.gone || !c.local) continue;
      let tow = 0;
      if (on && c.speed > 22) {
        for (const o of this.cars) {
          if (o === c || o.gone || o.speed < 20 || c.seeThrough || o.seeThrough) continue;
          const dx = o.x - c.x, dz = o.z - c.z, ahead = dx * c.fx + dz * c.fz;
          if (ahead < 2 || ahead > 60) continue;
          const aside = Math.abs(dx * c.fz - dz * c.fx), wide = (o.def.width + c.def.width) * 0.45 + ahead * 0.02;
          if (aside > wide) continue;
          const free = Math.max(0, ahead - (o.def.length + c.def.length) / 2);
          tow = Math.max(tow, (1 - free / 55) * (1 - (aside / wide) ** 2) * clamp((c.speed - 20) / 25, 0, 1) * clamp((o.def.width * o.def.height) / 2.6, 0.35, 1.3));
        }
      }
      c.tow += (Math.min(1, tow) - c.tow) * 0.2;
      c.sim.setAir(1 - 0.38 * c.tow, 1 - 0.24 * c.tow, wx, wz);
    }
  }

  /** What the room says about each car: who has finished, and who is out. */
  private follow() {
    const list = this.link.standings;
    for (let i = 0; i < list.length; i++) {
      const s = list[i], had = this.shown.get(s.id) ?? 'racing';
      if (s.state === had || had === 'out') continue;
      this.shown.set(s.id, s.state);
      const c = this.cars.find((x) => x.id === s.id);
      if (s.state === 'finished') {
        if (this.ref.won === Infinity) this.ref.leaderHome(this.time);
        this.ev.news?.({ t: 'finish', id: s.id, place: i + 1 });
        if (c && c.entry.state === 'racing') c.entry.state = 'finished';
      } else if (s.state === 'out' && c) {
        if (c.entry.state === 'racing') this.ref.out(c.entry, 'Out');
        this.ev.news?.({ t: 'out', id: s.id, why: c.entry.why || 'Out' });
      }
    }
  }

  /** To the others, and to the room's list. */
  private report(c: RaceCar) {
    const f = c.frame, s = c.sim.curr, race = c.sim.race, e = c.entry;
    f.x = c.x;
    f.y = c.y;
    f.z = c.z;
    f.qx = s[S.quat];
    f.qy = s[S.quat + 1];
    f.qz = s[S.quat + 2];
    f.qw = s[S.quat + 3];
    c.sim.carVelocity(this.vel);
    f.vx = this.vel.x;
    f.vy = this.vel.y;
    f.vz = this.vel.z;
    // (The physics turns right with +, everyone else left.)
    f.steer = clamp(s[S.steer] / 0.6, -1, 1);
    f.throttle = s[S.throttle];
    f.brake = s[S.brake];
    f.rpm = s[S.rpm];
    f.lost = c.damage.lost;
    f.tyre = TYRES.indexOf(e.tyre);
    for (let i = 0; i < 4; i++) {
      c.wear[i] = race[i * RACE.stride + RACE.wear];
      c.omega[i] = s[S.wheels + i * S.wheelStride + W.omega];
      c.heat[i] = race[i * RACE.stride + RACE.surface];
    }
    if (c.id === this.link.me) this.keep(c, race);
    let locked = 0;
    if (f.brake > 0.3 && c.speed > 6) for (let i = 0; i < 4; i++) if (race[i * RACE.stride + RACE.slipHeat] > 0.5) locked = FX.locked;
    const smoke = c.damage.engine > 0.35 || c.damage.fire;
    f.fx = (c.damage.fire ? FX.fire : 0) | (smoke ? FX.smoke : 0) | locked | (race[RACE.scrape] > 4 ? FX.sparks : 0) | (c.limiter ? FX.limiter : 0) | (this.weather.rain > 0.08 || this.weather.water > 0.15 ? FX.rainLight : 0);
    this.link.send(f, c.id);

    if (this.time < 0) return;
    const p = this.prog, told = this.lapsTold.get(c.id) ?? 0;
    p.lap = e.lap;
    p.s = e.s;
    p.lapTime = e.lap > told && e.lastCounts ? e.last : undefined;
    this.lapsTold.set(c.id, e.lap);
    p.tyre = e.tyre;
    p.pit = c.stop.stage !== 'none';
    p.penalty = e.penalty - e.fined;
    p.state = e.state === 'out' ? 'out' : 'racing';
    p.stops = e.stops;
    this.link.progress(p, c.id);
  }
}
