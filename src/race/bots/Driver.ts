import { carById } from '../../cars/catalog';
import type { Track, TrackPoint } from '../../circuit/Track';
import { RACE, RIDE, S } from '../../sim/SimBridge';
import type { RaceCar } from '../rivals/RaceCar';
import type { Lane } from './lane';
import type { Manner } from './people';
import { ability, at, type Ability } from './perf';
import { Plan } from './plan';

/** What a driver sees of the race. */
export interface Scene {
  readonly cars: readonly RaceCar[];
  /** Contact is off: the others are air. */
  readonly ghosts: boolean;
  readonly time: number;
  yellowAt(s: number, but: number): boolean;
  /** A car a lap up is right behind this one. */
  blue(car: RaceCar): boolean;
}

/** Metres of road a driver keeps between the wheels and its edge. */
const EDGE = 0.35;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/**
 * Drives one car through the same pedals and wheel as a player: it knows how fast the car can go where (Plan),
 * aims at a point ahead on the racing line or beside it, and works out from the cars around it where it may be and
 * how fast. Slides, spins and long braking distances are the physics', not made up. Also takes the player's car
 * through the pit box, and home after the finish.
 */
export class Driver {
  readonly plan: Plan;
  private can: Ability;
  private leans: boolean;
  /** Off the racing line, m (+ left), as driven; eases to where it should be. */
  private dev = 0;
  private planAge = 99;
  private planGrip = 0;
  private corner = -1;
  /** A mistake under way: seconds left, and how much too fast. */
  private slipT = 0;
  private slipBy = 0;
  /** Today's form, wandering about 1. */
  form = 1;
  /** Passing: whom, on which side (+1 left), and for how much longer it sticks to that. */
  private passing = 0;
  private side: 1 | -1 = 1;
  private sideT = 0;
  /** Covering the inside: which corner it has moved for. */
  private covered = -1;
  private cover = 0;
  private launch: number;
  private backing = 0;
  private lost = 0;
  /** After the flag, or bringing it round: a share of racing speed. */
  ease = 1;
  private p: TrackPoint;
  private l = { d: 0, v: 0 };
  private thr = 0;

  /** `skill` 0..2, `dice` seeded. */
  constructor(private track: Track, private lane: Lane, id: string, readonly manner: Manner, private skill: number, private dice: () => number) {
    this.can = ability(id);
    this.leans = carById(id).style === 'bike';
    this.plan = new Plan(track, this.can);
    this.p = track.at(0);
    this.launch = 0.16 + dice() * [0.42, 0.26, 0.14][skill];
    this.form = 1 + (dice() - 0.5) * 0.008;
  }

  /** Room to the white line: more once the stewards have had a word. */
  private edge(car: RaceCar) {
    return EDGE + (this.leans ? 0.5 : 0) + Math.min(3, car.entry.limits) * 0.22;
  }

  /** How much of the grip it uses in corners. */
  private push(car: RaceCar) {
    const wet = clamp(car.water / 0.4, 0, 1);
    return [0.77, 0.925, 0.975][this.skill] * this.manner.pace * this.form * (1 + (this.manner.wet - 1) * wet) * (1 - 0.03 * wet) * (1 - this.saving) * this.trust * (this.leans ? 0.88 : 1);
  }

  /**
   * What the car really does counts for more than what it should: off the road or sideways means it holds less than
   * thought (damage, cold tyres, a wet patch), and the driver comes down until it stays on; then feels his way back up.
   */
  private feel(car: RaceCar, slide: number, dt: number) {
    const off = car.on === 'grass' || car.on === 'gravel' || car.sight.off;
    this.wild = car.hitAgo > 2.5 && car.speed > 9 && (off || Math.abs(slide) > 0.22) ? this.wild + dt : 0;
    if (this.wild > 0.12 && this.wild - dt <= 0.12) {
      this.trust = Math.max(0.72, this.trust - (off ? 0.035 : 0.02));
      this.planAge = 99;
    }
  }
  private wild = 0;
  private trust = 1;

  /**
   * Looks after the tyres: at this rate, how worn will the worst of them be when it next stops or gets home?
   * Past four fifths it goes easier on them, down to 9% less speed in the corners' grip.
   */
  private nurse(car: RaceCar, left: number) {
    const w = Driver.wear(car), run = car.entry.tyreAge * this.track.length + (car.entry.gone > 0 ? car.s : 0);
    if (run < 700) {
      this.saving *= 0.9;
      return;
    }
    const end = w + (w / run) * Math.max(0, left), goal = clamp((end - 0.76) * 0.3 * this.manner.care, 0, 0.11);
    this.saving += (goal - this.saving) * 0.35;
  }
  private saving = 0;
  /** Metres it still has to go on these tyres (the race's, or up to its stop). */
  stint = 5000;

  /** Starts from where the car is now (the grid, a reset, taken over). */
  begin(car: RaceCar) {
    this.dev = car.d - this.track.line(car.s, this.l).d;
    this.backing = this.lost = this.slipT = this.sideT = 0;
    this.passing = 0;
    this.thr = 0;
    this.planAge = 99;
  }

  drive(car: RaceCar, scene: Scene, dt: number) {
    const sim = car.sim, st = sim.curr;
    if (st[RIDE.down] > 0 && car.cls === 'bike') return sim.setInput(0, 0, 0, false);
    if (scene.time < this.launch) return sim.setInput(clamp(0.35 + scene.time * 0.1 + 0.25 * Math.sin(scene.time * 7 + car.index), 0.06, 1), 1, 0, true);
    if (car.stop.stage === 'box') return sim.setInput(0, 1, 0, true);

    // The plan follows the tyres: worked out again when they have changed, at most every second and a half.
    this.planAge += dt;
    const grip = car.grip * (1 - 0.22 * Math.max(car.damage.front, car.damage.rear * 0.8));
    if (this.planAge > 6 || (this.planAge > 1.5 && Math.abs(grip - this.planGrip) > 0.012)) {
      this.nurse(car, this.stint);
      this.plan.update(grip, this.push(car), [0.55, 0.8, 0.86][this.skill] * this.manner.brake * (this.leans ? 0.28 : 1));
      this.planAge = car.index * 0.05;
      this.planGrip = grip;
    }

    const inLane = !Number.isNaN(car.stop.u) && (car.stop.stage !== 'none' || car.on === 'pit' || car.stop.call);
    const v = Math.max(0, car.speed);
    let want: number, look = this.leans ? clamp(5 + v * 0.8, 7, 46) : clamp(4 + v * (car.cls === 'bike' ? 0.42 : 0.3), 6, 34), tx: number, tz: number;
    if (inLane) {
      const u = car.stop.u, box = car.stop.served ? NaN : car.stop.boxU, mine = car.stop.served ? car.stop.boxU : box;
      look = Math.min(look, 3 + v * 0.35);
      const a = this.lane.aim(u + look, mine);
      tx = a.x;
      tz = a.z;
      want = this.lane.speed(u + v * 0.12);
      if (box > u - 3) want = Math.min(want, Math.sqrt(2 * 5.5 * Math.max(0, box - u - 0.15)));
      want = this.queue(car, scene, want);
      if (u > this.track.pit.length - 60) this.dev = car.d - this.track.line(car.s, this.l).d;
    } else {
      want = this.plan.at(car.s + v * 0.07);
      want = this.traffic(car, scene, want, dt);
      const s = car.s + look, line = this.track.line(s, this.l).d, p = this.track.at(s, this.p), half = car.def.width / 2 + this.edge(car);
      let d = clamp(line + this.dev, -p.wr + half, p.wl - half);
      // On the way into the pits: over to where the lane begins.
      if (car.stop.call) {
        const to = this.track.delta(car.s, this.track.pit.enter);
        if (to > -30 && to < 260) {
          d += (this.lane.inD - d) * clamp(1 - (to - look - 10) / 170, 0, 1);
          want = Math.min(want, Math.sqrt(this.lane.speed(0) ** 2 + 2 * 6 * Math.max(0, to)));
        }
      }
      tx = p.x + p.dz * d;
      tz = p.z - p.dx * d;
      if (scene.yellowAt(car.s, car.id)) want *= 0.82;
    }
    want *= this.ease;
    want = this.cornerNews(car, want, dt);

    // Steering: the bend that leads through the point ahead, corrected by how the car really turns.
    const ex = tx - car.x, ez = tz - car.z, ahead = ex * car.fx + ez * car.fz, left = ex * car.fz - ez * car.fx, dist2 = Math.max(4, ex * ex + ez * ez);
    if (this.recover(car, ahead, left, want, dt)) return;
    const bend = (2 * left) / dist2, turns = st[S.yawRate] / Math.max(4, v), gain = at(this.can.steer, v), slide = st[S.bodySlip];
    this.feel(car, slide, dt);
    // (Pulling harder than the tyres can hold only scrubs them.)
    const most = (at(this.can.lat, v) * car.grip * 1.1) / Math.max(16, v * v), k = clamp(bend, -most, most);
    let steer = (k + (k - turns) * 0.4) / gain;
    if (this.leans) {
      // A bike turns by its lean, which is a share of the most it leans; at a crawl by the bar.
      const c = k, a = Math.abs(c), l = Math.atan((v * v * a) / 9.81) / Math.atan((at(this.can.lat, v) * car.grip) / 9.81);
      steer = Math.sign(c) * Math.max(l, Math.atan(a * car.def.wheelbase) / 0.59);
    }

    // Pedals.
    const over = v - want, sliding = Math.abs(slide) > 0.12 && v > 8 ? clamp((Math.abs(slide) - 0.12) * 4, 0, 1) : 0;
    let th = 0, br = 0;
    if (over > 0.6) br = clamp((over - 0.3) * (v > 40 ? 0.45 : 0.3), 0, 1);
    else th = clamp(0.35 - over * 0.45, 0, 1);
    // Out of a corner the foot comes down as the wheel comes straight.
    const use = Math.min(1, (this.leans ? Math.tan(Math.abs(st[RIDE.lean])) * 9.81 : Math.abs(turns) * v * v) / (at(this.can.lat, v) * Math.max(0.3, car.grip)));
    if (use > 0.75 && over > -6) th = Math.min(th, 1 - (use - 0.75) * 1.6);
    th *= 1 - sliding;
    br *= 1 - sliding * 0.7;
    // (Leaning and braking want the same grip, and a bike has none to spare: it would swap ends.)
    if (this.leans) br = Math.min(br, 0.8) * clamp(1.1 - use * 1.6, 0, 1);
    this.thr += clamp(th - this.thr, -dt * 9, dt * 5);
    // (The foot brake at a standstill is reverse: hold it with the handbrake.)
    if (want < 0.4 && v < 1.2) return sim.setInput(0, 0, 0, true);
    sim.setInput(br > 0 ? 0 : this.thr, br, clamp(-steer, -1, 1), false);
  }

  /** A new corner coming up: now and then somebody gets it wrong. Form wanders. */
  private cornerNews(car: RaceCar, want: number, dt: number) {
    const cs = this.track.corners;
    let next = 0, best = Infinity;
    for (let i = 0; i < cs.length; i++) {
      const d = this.track.wrap(cs[i].s - car.s);
      if (d < best) {
        best = d;
        next = i;
      }
    }
    if (next !== this.corner) {
      this.corner = next;
      this.trust = Math.min(1, this.trust + 0.0025);
      this.form = clamp(this.form + (this.dice() - 0.5) * 0.004 + (1 - this.form) * 0.08, 0.99, 1.01);
      const p = 0.011 * [2, 1.1, 0.5][this.skill] * this.manner.slips * (car.water > 0.1 ? 1.5 : 1) * (car.hitAgo < 4 ? 2 : 1);
      if (this.dice() < p && !car.stop.call && this.ease === 1) {
        this.slipT = 3.5;
        this.slipBy = 1.05 + this.dice() * 0.1;
      }
    }
    if (this.slipT > 0) {
      this.slipT -= dt;
      return want * this.slipBy;
    }
    return want;
  }

  /** Behind another car in the pit lane. */
  private queue(car: RaceCar, scene: Scene, want: number) {
    if (scene.ghosts) return want;
    for (const o of scene.cars) {
      if (o === car || o.gone || Number.isNaN(o.stop.u) || o.stop.stage === 'box' || o.seeThrough) continue;
      const gap = o.stop.u - car.stop.u;
      if (gap <= 0 || gap > 40 || Math.abs(o.stop.d - car.stop.d) > 2.4) continue;
      want = Math.min(want, Math.sqrt(Math.max(0, o.speed * Math.abs(o.speed) + 2 * 5 * (gap - (o.def.length + car.def.length) / 2 - 1.5))));
    }
    return want;
  }

  /** Where the others leave room, and how fast that lets it go. */
  private traffic(car: RaceCar, scene: Scene, want: number, dt: number) {
    const t = this.track, m = this.manner, v = car.speed, line = t.line(car.s + v * 0.25, this.l).d, half = car.def.width / 2 + this.edge(car);
    const here = t.at(car.s + v * 0.25, this.p);
    let lo = -here.wr + half, hi = here.wl - half, target = line, fast = want;
    this.sideT -= dt;
    const corner = t.corners[Math.max(0, this.corner)], toCorner = t.wrap(corner.s - car.s), yellow = scene.yellowAt(car.s, car.id);

    if (!scene.ghosts && !car.seeThrough) {
      let first: RaceCar | null = null, firstGap = Infinity, chaser: RaceCar | null = null, near = false;
      for (const o of scene.cars) {
        if (o === car || o.gone || o.seeThrough || (o.on === 'pit' && !Number.isNaN(o.stop.u))) continue;
        const gap = t.delta(car.s, o.s), hl = (car.def.length + o.def.length) / 2, hw = (car.def.width + o.def.width) / 2;
        if (gap > 60 + v * 2 || gap < -40) continue;
        if (Math.abs(gap) < hl + 1) {
          // Side by side: each keeps to its half.
          near = true;
          if (o.d > car.d) hi = Math.min(hi, o.d - hw - m.room);
          else lo = Math.max(lo, o.d + hw + m.room);
        } else if (gap > 0) {
          const free = gap - hl, closing = v - o.along, inWay = Math.abs(o.d - car.d) < hw + 0.15 || Math.abs(o.d - (line + this.dev)) < hw + 0.15;
          // Until it is clear of a tail it stays behind it, of the one in front of that one as well. Later brakers leave less.
          if (closing > 0 && Math.abs(o.d - car.d) < hw + 0.12) {
            const spare = Math.max(0, free - 0.7 - 0.02 * v), b = at(this.can.brk, v) * car.grip * 0.62;
            fast = Math.min(fast, Math.sqrt(Math.max(0, o.along) ** 2 + 2 * b * spare));
          }
          if (inWay && gap < firstGap && (free < 5 + v * 0.35 || (closing > 0.5 && free / closing < 3.2))) {
            first = o;
            firstGap = gap;
          }
        } else if (o.along > v - 2 && (!chaser || gap > t.delta(car.s, chaser.s))) chaser = o;
      }
      if (first) {
        const o = first, hw = (car.def.width + o.def.width) / 2, room = m.room + 0.1;
        const there = t.at(o.s, this.p), l = there.wl - half - (o.d + hw + room), r = o.d - hw - room - (-there.wr + half);
        const quicker = this.plan.at(o.s) > o.along + 0.8 || car.tow > 0.25 || o.along < 12;
        if (this.passing !== o.id || this.sideT <= 0) {
          // The inside of the next corner is worth most; a gap that is there more than one that isn't.
          const inside = toCorner < 350 ? corner.dir : 0;
          const score = (space: number, side: number) => (space < 0 ? -9 + space : Math.min(2, space) + (inside === side ? 0.9 : 0) - Math.abs(o.d + side * (hw + room) - car.d) * 0.22);
          const a = score(l, 1), b = score(r, -1);
          this.side = a >= b ? 1 : -1;
          this.passing = Math.max(a, b) > -8 ? o.id : 0;
          this.sideT = 1.6;
        }
        const go = this.passing === o.id && (quicker || toCorner < 200) && (!yellow || o.along < 32);
        if (go) {
          if (this.side > 0) lo = Math.max(lo, o.d + hw + room);
          else hi = Math.min(hi, o.d - hw - room);
        }
      } else if (this.sideT <= 0) this.passing = 0;
      // Someone's coming: cover the inside, once a corner, never when he is already there.
      if (chaser && !near && !first && this.ease === 1) {
        const back = -t.delta(car.s, chaser.s);
        if (this.covered !== this.corner && back < 22 && toCorner < 320 && toCorner > 90) {
          this.covered = this.corner;
          this.cover = this.dice() < m.defend ? corner.dir * (1.4 + 1.6 * m.defend) : 0;
        }
      }
      if (this.covered !== this.corner || toCorner < 60) this.cover = 0;
      target += this.cover;
      // A lap down: out of the way of those who race.
      if (scene.blue(car)) {
        target = line > 0 ? line - 3.6 : line + 3.6;
        fast *= 0.93;
      }
    }
    if (lo > hi) {
      target = (lo + hi) / 2;
      fast -= 1.5;
    } else target = clamp(target, lo, hi);
    // Over there no faster than a car can change lanes without unsettling it.
    const rate = (0.8 + 0.045 * v) * dt, aim = target - line;
    this.dev += clamp(aim - this.dev, -rate, rate);
    // Off the line a corner is tighter and the road dirtier.
    return Math.min(fast, want * (1 - 0.011 * Math.min(5, Math.abs(this.dev))));
  }

  /** Spun round, or nose against something: back out of it. True while it is at it. */
  private recover(car: RaceCar, ahead: number, left: number, want: number, dt: number) {
    const v = car.speed, sim = car.sim;
    if (this.backing > 0) {
      this.backing -= dt;
      if (ahead > 0 && Math.abs(left) < ahead * 0.5) this.backing = 0;
      sim.setInput(0, 1, clamp(left > 0 ? 1 : -1, -1, 1), false);
      return true;
    }
    this.lost = Math.abs(v) < 1.6 && want > 4 ? this.lost + dt : 0;
    if (this.lost > 1.6) {
      this.lost = 0;
      this.backing = 2.2;
      return true;
    }
    // Facing the wrong way: full lock and a little throttle turns it round.
    if (ahead < 0 && Math.abs(v) < 14) {
      sim.setInput(v < 5 ? 0.45 : 0.1, 0, left > 0 ? -1 : 1, false);
      return true;
    }
    return false;
  }

  /** What its tyres are worth now against new ones, for the strategy. */
  static wear(car: RaceCar) {
    const r = car.sim.race;
    return Math.max(r[RACE.wear], r[RACE.wear + 6], r[RACE.wear + 12], r[RACE.wear + 18]);
  }
}
