/**
 * Driving help for people who race on arrow keys now and then. It knows how fast this car can take every bend (the plan the
 * bots drive by) and where the road goes. `full`: brakes in time for the bends, turns some way into them by itself and keeps
 * the car between the white lines; the keys move it about in there. `brakes`: only the brakes. The player can always brake
 * more, go slower, or pull the handbrake, which hands everything back to him.
 */
import type { Track } from '../circuit/Track';
import { carById } from '../cars/catalog';
import type { Lane } from './bots/lane';
import { ability } from './bots/perf';
import { Plan } from './bots/plan';

export type HelpLevel = 'full' | 'brakes' | 'off';

/** What it wants to know of the car. */
export interface Helped {
  x: number; z: number;
  /** Where its nose points, and how fast it goes that way. */
  fx: number; fz: number; speed: number;
  /** Velocity in the world. */
  vx: number; vz: number;
  s: number; d: number;
  /** Grip of its tyres now (1: warm mediums in the dry). */
  grip: number;
  damage: { front: number; rear: number };
  /** In the pit lane: metres along it, else NaN; its box, NaN when it has been there. */
  u: number; boxU: number;
  /** A stop is called: it drives into the pits. */
  call: boolean;
  /** Fastest it can go without running into the one in front, m/s (see `behind`). */
  gap: number;
}

/** The fastest that stops short of a car `ds` m ahead (middle to middle, both `long` m) and `dd` m to the side, doing `v`: no limit if it isn't in the way. */
export function behind(ds: number, dd: number, v: number, long: number, wide: number) {
  if (ds < long * 0.6 || ds > 90 || Math.abs(dd) > wide) return Infinity;
  // (At a walk it may always push past a wreck.)
  return Math.max(4, Math.max(0, v) + Math.sqrt(2 * 7 * Math.max(0, ds - long - 1.2)) + (ds < long + 1 ? -1.5 : 0.5));
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** How much of a bend it does by itself, of the grip it plans with, and of the brakes. */
const FOLLOW = 0.75, PUSH = 0.89, BRAKE = 0.66;
/** Seconds ahead it looks for the edge of the road. */
const AHEAD = 0.75;

export class DriveHelp {
  readonly plan: Plan;
  /** Fastest it lets the car go here, m/s. */
  want = Infinity;
  /** The bend it drives by itself and the tightest it allows either way, 1/m, + = left. */
  bend = 0;
  left = Infinity;
  right = -Infinity;
  /** The bend it takes to stay on the road, 1/m. More than the tyres have at this speed: then slower. */
  private must = 0;
  /** By the way into the pits, and going there. */
  private turnIn = false;
  /** 0..1: how much it has to say about the steering now. */
  hold = 0;
  private half: number;
  private leans: boolean;
  private age = 99;
  private grip = 0;
  private p;
  private l = { d: 0, v: 0 };

  constructor(private track: Track, private lane: Lane | null, id: string) {
    const def = carById(id);
    this.plan = new Plan(track, ability(id));
    this.leans = def.style === 'bike';
    this.half = def.width / 2;
    this.p = track.at(0);
  }

  /** Once a frame, before the hands (see assist.ts). `key`: -1 left .. 1 right. */
  look(dt: number, c: Helped, key: number, level: HelpLevel) {
    this.want = Infinity;
    this.hold = this.must = 0;
    this.turnIn = false;
    if (level === 'off') return;
    this.age += dt;
    const grip = c.grip * (1 - 0.38 * Math.max(c.damage.front, c.damage.rear * 0.8));
    if (this.age > 5 || (this.age > 1 && Math.abs(grip - this.grip) > 0.012)) {
      this.plan.update(grip, PUSH * (this.leans ? 0.84 : 1), BRAKE * (this.leans ? 0.4 : 1));
      this.age = 0;
      this.grip = grip;
    }
    const t = this.track, p = this.p, v = Math.max(0, c.speed);

    // (Facing back down the road, turning round, or in reverse: no help.)
    t.at(c.s, p);
    const face = c.fx * p.dx + c.fz * p.dz;
    if (Number.isNaN(c.u) && face < 0) return;

    // In the pit lane: along it, and into the box.
    if (!Number.isNaN(c.u) && this.lane) {
      this.want = this.lane.speed(c.u + v * 0.15);
      if (c.boxU > c.u - 3) this.want = Math.min(this.want, Math.sqrt(11 * Math.max(0, c.boxU - c.u - 0.15)));
      if (level !== 'full') return;
      const a = this.lane.aim(c.u + 5 + v * 0.35, c.boxU);
      this.bend = this.toward(c, a.x, a.z);
      this.left = Infinity;
      this.right = -Infinity;
      this.hold = clamp((v - 3) / 4, 0, 1);
      return;
    }

    const line = t.line(c.s + v * 0.1, this.l).d;
    // Off the racing line a bend is tighter and the road dirtier.
    this.want = this.plan.at(c.s + v * 0.12) * (1 - 0.014 * Math.min(6, Math.abs(c.d - line)));
    this.want = Math.min(this.want, c.gap);
    if (level !== 'full') return;

    // Which way it goes, seen along the road (+ = to the left of it).
    t.at(c.s, p);
    const along = c.vx * p.dx + c.vz * p.dz, side = c.vx * p.dz - c.vz * p.dx;
    // Sideways, backwards or crawling the player sorts it out himself.
    this.hold = clamp((face - 0.55) / 0.25, 0, 1) * clamp((v - 5) / 6, 0, 1);
    if (!this.hold) return;

    // The room there is: between the white lines, and on the right into the pit lane where that begins.
    const s = c.s + along * (this.leans ? 0.7 : AHEAD * 0.6);
    t.at(s, p);
    const edge = this.half + 0.35, k = p.k / (1 - clamp(p.k * c.d, -0.5, 0.5));
    let lo = -p.wr + edge, hi = p.wl - edge;
    const pit = t.delta(c.s, t.pit.enter);
    this.turnIn = !!this.lane && pit > -45 && (c.call ? pit < 260 : pit < 160 && key > 0.3);
    if (this.turnIn) lo = Math.min(lo, this.lane!.inD - 1);

    // Along the road from where it is, by and by over to the racing line while nobody steers.
    const far = clamp(7 + v * 0.62, 10, 46), to = t.at(c.s + far, p), ideal = t.line(c.s + far, this.l).d;
    let d = clamp(key ? c.d : c.d + (ideal - c.d) * 0.6, -to.wr + edge, to.wl - edge);
    // On the way to a stop: over to where the lane begins, and slow enough for it.
    if (c.call && this.turnIn) {
      d += (this.lane!.inD - d) * clamp(1 - (pit - far - 10) / 150, 0, 1);
      this.want = Math.min(this.want, Math.sqrt(this.lane!.speed(0) ** 2 + 2 * 6 * Math.max(0, pit)));
    }
    this.bend = this.toward(c, to.x + to.dz * d, to.z - to.dx * d) * (this.leans || c.call && this.turnIn ? 0.95 : FOLLOW);
    // Turning so that in a moment it is just inside the edge, and no less: from there on the road can be held.
    const T = this.leans ? 1.25 : AHEAD, q = 2 / (T * T * Math.max(36, v * v));
    this.left = k + (hi - c.d - side * T) * q;
    this.right = k + (lo - c.d - side * T) * q;
    // The turn it takes to stay on the road, or not to go further off it.
    const off = clamp(c.d, lo - 1.5, hi + 1.5);
    this.must = Math.max(0, k + (lo - off - side * T) * q, -k - (hi - off - side * T) * q);
    if (this.left < this.right) this.left = this.right = (this.left + this.right) / 2;
  }

  /** The bend that leads from the car through a point. */
  private toward(c: Helped, x: number, z: number) {
    const ex = x - c.x, ez = z - c.z;
    return (2 * (ex * c.fz - ez * c.fx)) / Math.max(4, ex * ex + ez * ez);
  }

  /** Mixes the keys in: `ask` (-1 left .. 1 right, share of the cornering there is) in, the same out. `most`: that cornering, m/s². */
  steer(ask: number, v: number, most: number) {
    const cap = most / Math.max(16, v * v), bend = this.bend / cap;
    // A key is a nudge on a straight and all the tyres have in a bend: at 200 km/h a full turn of the wheel is no way to change lanes.
    const calm = clamp((v - 9) / 14, 0, 1), into = this.turnIn ? 1 : clamp(-bend * Math.sign(ask) * 2.2, 0, 1), own = -ask * cap * (1 - 0.68 * calm * (1 - into));
    if (this.must > cap * 0.85) this.want = Math.min(this.want, Math.max(7, Math.sqrt((most * 0.8) / this.must)));
    const k = clamp(own + this.bend * (own * this.bend < 0 ? 1 - 0.8 * Math.abs(ask) : 1), this.right, this.left);
    return ask + (clamp(-k / cap, -1, 1) - ask) * this.hold;
  }

  /** The pedals for `want`: brakes when too fast, and no more engine than it takes to get there. */
  pedals(o: { throttle: number; brake: number }, v: number) {
    const over = v - this.want;
    if (over > 0.8) {
      o.throttle = 0;
      o.brake = Math.max(o.brake, clamp((over - 0.5) * (v > 40 ? 0.4 : 0.28), 0, this.leans ? 0.6 : 1));
    } else if (over > -2.5) o.throttle *= clamp(0.3 - over * 0.3, 0, 1);
  }
}
