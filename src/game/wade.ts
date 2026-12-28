import type { CarDef } from '../cars/catalog';

const G = 9.81;

/** How a vehicle takes to water. */
export interface Wade {
  /** The highest the water ever stands on it, measured up from the bottom of its wheels (m). */
  limit: number;
  /** The share of its weight the water carries once it is that deep. */
  lift: number;
  /** It floats; the others are too heavy or too narrow and keep their wheels on the bed. */
  floats: boolean;
  /** How far behind the middle its weight sits (m). */
  aft?: number;
  /** Water resistance against a saloon's. */
  drag: number;
  /** What its wheels do as paddles (m/s², flat out). */
  push: number;
}

/**
 * Up to about the bottom of the side windows, but not over the nose; the taller it is, the smaller the
 * part of it that is under. Bikes keep their seat dry, the auto its driver.
 */
export function wade(d: CarDef): Wade {
  if (d.model === 'tank') return { limit: 1.1, lift: 0.3, floats: false, drag: 0.35, push: 4 };
  if (d.model === 'gunTruck') return { limit: 0.92, lift: 0.6, floats: false, drag: 0.6, push: 5 };
  if (d.model === 'f1') return { limit: 0.42, lift: 0.96, floats: true, drag: 1.05, push: 7.6 };
  if (d.style === 'bike') return { limit: 0.46, lift: 0.4, floats: false, drag: 0.8, push: 7 };
  if (d.style === 'auto') return { limit: 0.5, lift: 0.93, floats: true, aft: 0.3, drag: 0.9, push: 7 };
  const s = d.shape, tall = 0.42 + 0.28 * d.height;
  const limit = s ? Math.min(tall, s.belt - 0.08, s.noseH + 0.06) : tall * 0.92;
  if (d.armour) return { limit, lift: 0.7, floats: false, drag: 0.6, push: 7 };
  return { limit, lift: 0.975, floats: true, drag: d.style === 'suv' ? 0.85 : 1, push: 7.4 };
}

/** From here (m/s through the water) it starts to climb onto its own bow wave, and by here it skims. */
const PLANE = [3.5, 9];
/** The share of the drag that is left behind up there, and how much higher it rides (m). */
const SKIM = 0.66, RISE = 0.2;
/** How hard its flanks hold against sliding sideways (1/s): little enough to drift, enough to carve. */
const FLANK = 0.8;

/** What the car is doing, for the water: velocity (m/s, world), heading, turning rate (rad/s, + left), front wheels (rad, + left), drive −1..1 (more with nitro), and the current. */
export interface Motion {
  vx: number;
  vz: number;
  sy: number;
  cy: number;
  yaw: number;
  steer: number;
  drive: number;
  ux: number;
  uz: number;
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/**
 * A car in water. The physics' ground is flat, so how it lies in the water is worked out here beside them:
 * a body on four corners, each held up by the bed under its wheel or by the water it pushes away, so it
 * bobs, dips its nose going in, heels in a turn and rides its own waves. The view draws the car by it. What
 * the water does to its motion (`ax`, `az`, `spin`, `front`, `rear`) goes into the physics as pushes.
 */
export class Afloat {
  /** How far the wheels stand below the surface in the middle (m); nose lower (rad); left side higher (rad). */
  y = 0;
  pitch = 0;
  roll = 0;
  vy = 0;
  private vp = 0;
  private vr = 0;
  /** 0 on its wheels .. 1 carried by the water. */
  adrift = 0;
  /** Accelerations: world x and z, about the vertical (rad/s²), and up at each axle (m/s²; both together carry the car). */
  ax = 0;
  az = 0;
  spin = 0;
  front = 0;
  rear = 0;
  /** 0 ploughing through the water .. 1 skimming over it. */
  plane = 0;
  /** Wet brakes 0..1. */
  soaked = 0;
  spec!: Wade;
  /** It comes to rest with the water this high (m), and floats from `keel` up. */
  rest = 0.7;
  private keel = 0.2;
  private arm = 1.2;
  private side = 0.75;
  private kp = 1.3;
  private kr = 0.35;
  private wheel = 0.3;
  /** Half its length, and how high its nose is: the water never closes over that. */
  private half = 2;
  nose = 0.8;
  private inert = 1.5;
  private t = 0;
  private lag = 0;
  private was = 0;

  fit(d: CarDef) {
    const w = (this.spec = wade(d));
    this.rest = w.limit - 0.06;
    this.keel = Math.min(this.rest * 0.4, 0.3);
    this.arm = d.wheelbase / 2;
    this.side = Math.max(0.3, d.width * 0.45);
    this.kp = Math.max(0.3, (d.length * 0.29) ** 2);
    this.kr = Math.max(0.12, (d.width * 0.36) ** 2);
    this.wheel = d.wheelRadius;
    this.half = d.length / 2;
    this.nose = Math.max(w.limit, d.shape ? d.shape.noseH : 0) + 0.06;
    this.inert = (d.length ** 2 + d.width ** 2) / 24 / this.arm;
  }

  /** Dry, or somewhere else altogether. */
  clear() {
    this.y = this.pitch = this.roll = this.vy = this.vp = this.vr = this.adrift = this.lag = this.was = this.plane = 0;
    this.ax = this.az = this.spin = this.front = this.rear = 0;
  }

  /** It drops onto the water at `v` m/s. */
  plunge(v: number) {
    this.vy = Math.max(this.vy, Math.min(4, v));
  }

  get wet() {
    return this.y > 0.004;
  }

  /** The height of water (m) at a corner, front +1 or rear −1. */
  at(end: number) {
    return Math.max(0, this.y + this.pitch * this.arm * end);
  }

  /** One step of `dt` s over a bed `bed` deep at each corner: front left, front right, rear left, rear right. */
  step(dt: number, bed: ArrayLike<number>, m: Motion) {
    const w = this.spec, rest = this.rest, keel = this.keel, { arm, side } = this;
    const rx = m.vx - m.ux, rz = m.vz - m.uz, along = rx * m.sy + rz * m.cy, over = Math.hypot(rx, rz), v = Math.hypot(m.vx, m.vz);
    this.t += dt;
    const t = this.t, wet = clamp(this.y / 0.25, 0, 1);
    // Fast enough, it climbs out onto the surface: less of it to drag along, and the faster for it.
    const fast = clamp((Math.abs(along) - PLANE[0]) / (PLANE[1] - PLANE[0]), 0, 1) * clamp(this.y / 0.2, 0, 1);
    this.plane += (fast * fast * (3 - 2 * fast) - this.plane) * Math.min(1, dt * 3);
    // Its own waves: the bow wave lifts the leading end, and when it slows down they catch up with it from behind.
    this.lag += (over - this.lag) * Math.min(1, dt * 0.9);
    const bow = Math.min(0.1, over * 0.014) * Math.sign(along), chop = 0.012 + Math.min(0.03, over * 0.006), late = clamp((this.lag - over) * 0.03, 0, 0.09);
    // Uphill in the water: up at a corner, by the bed or the water.
    let fy = 0, fp = 0, fr = 0, front = 0, rear = 0;
    const floats = w.floats, soft = (G * w.lift) / (rest - keel);
    for (let i = 0; i < 4; i++) {
      const e = i < 2 ? 1 : -1, s = i & 1 ? 1 : -1, c = this.y + this.pitch * arm * e + this.roll * side * s, cv = this.vy + this.vp * arm * e + this.vr * side * s;
      const wave = wet * (bow * e + chop * Math.sin(t * (3.1 + over * 0.25) + e * 1.3 + s * 0.8) + late * Math.sin(t * 4 - e) * (e < 0 ? 1 : 0.5) + 0.01 * Math.sin(t * 1.7 + s)) + RISE * this.plane;
      const u = c + wave * (floats ? 1 : 0.3);
      let up = clamp((u - keel) * soft, 0, 3 * G);
      const share = Math.min(up / G, w.lift);
      if (e > 0) front += share / 2;
      else rear += share / 2;
      // (Past its mark the hull holds hard; sinking is slowed more than rising, so it bobs.)
      if (u > rest) up += (u - rest) * 150;
      if (c > 0.02) up += cv * (cv > 0 ? 6 : 1.1) * clamp(u / rest, 0, 1);
      // The bed, or for one too heavy to float the depth at which its driver would stop.
      const b = Math.min(bed[i], floats ? 9 : rest);
      const hold = Math.max(0, G - Math.min(up, G) + (c - b) * 420 + cv * 30);
      const f = up + (c > b - 0.05 ? hold : 0);
      fy += f / 4;
      fp += (f * e) / 4;
      fr += (f * s) / 4;
    }
    // Weight carried over: nose up under power and down on the brakes, outwards in a turn.
    const swim = clamp((front + rear) / 2, 0, 1), turn = v * m.yaw * Math.sign(m.vx * m.sy + m.vz * m.cy || 1);
    this.adrift = floats ? swim / w.lift : (swim / w.lift) * 0.5;
    this.vy += (G - fy) * dt;
    this.vp += ((-fp * arm) / this.kp - (m.drive * 0.9 * this.adrift) / this.kp) * dt;
    this.vr += ((-fr * side) / this.kr + (clamp(turn, -7, 7) * 0.22 * this.adrift) / this.kr) * dt;
    const calm = 1 - (0.6 + 1.2 * this.adrift) * dt;
    this.vp *= calm;
    this.vr *= calm;
    this.y += this.vy * dt;
    this.pitch = clamp(this.pitch + this.vp * dt, -0.17, 0.17);
    this.roll = clamp(this.roll + this.vr * dt, -0.16, 0.16);
    if (this.y > w.limit) {
      this.y = w.limit;
      this.vy = Math.min(0, this.vy);
    }
    const dip = (this.nose - this.y) / this.half;
    if (this.pitch > dip) {
      this.pitch = dip;
      this.vp = Math.min(0, this.vp);
    }
    if (this.y <= 0) {
      this.y = 0;
      this.vy = Math.max(0, this.vy);
    }
    if (bed[0] + bed[1] + bed[2] + bed[3] <= 0 && this.y < 0.01) {
      this.pitch *= 1 - Math.min(1, dt * 12);
      this.roll *= 1 - Math.min(1, dt * 12);
      this.vp *= 0.9;
      this.vr *= 0.9;
    }

    // Brakes: wet through once the discs are under, dry again in some seconds.
    this.soaked = this.y > this.wheel * 0.6 ? 1 : Math.max(0, this.soaked - dt * (0.16 + Math.min(0.2, v * 0.012)));

    // Drag against the water, not the ground: that is what carries it downstream.
    const h = clamp(this.y / rest, 0, 1.1), a = Math.min(15, w.drag * h * (0.5 * over + 0.05 * over * over)) * (1 - SKIM * this.plane);
    // Water it has to throw aside on the way in.
    const slam = clamp((h - this.was) / dt, 0, 4) * 0.3 * w.drag * (1 - 0.6 * clamp((v - 10) / 12, 0, 1));
    this.was = h;
    this.ax = over > 1e-3 ? (-rx / over) * a - m.vx * slam : 0;
    this.az = over > 1e-3 ? (-rz / over) * a - m.vz * slam : 0;
    // The wheels as paddles, the front ones as a weak rudder.
    const wash = this.adrift * h, paddle = m.drive * w.push * w.drag * wash;
    this.ax += m.sy * paddle;
    this.az += m.cy * paddle;
    // (Its long sides are harder to push through than its nose.)
    const slip = (rx * m.cy - rz * m.sy) * FLANK * wash;
    this.ax -= m.cy * slip;
    this.az += m.sy * slip;
    const helm = Math.tan(clamp(m.steer, -0.7, 0.7)) * (along * 0.16 + m.drive * 0.28);
    this.spin = wash * 4 * (helm - m.yaw);
    this.front = G * front * 0.5;
    this.rear = G * rear * 0.5;
  }

  /**
   * Hands the step's pushes on to the physics: `kg` at (x, y, z), its left side raised by `lean` and its nose by
   * `rear` (rad). The water holds the low side up more, so what it carries doesn't tip over.
   */
  push(give: (ix: number, iy: number, iz: number, px: number, py: number, pz: number) => void, dt: number, kg: number, x: number, y: number, z: number, lean: number, rear: number, { sy, cy }: Motion) {
    const k = kg * dt, arm = this.arm, turn = this.spin * this.inert, ax = this.ax / 2, az = this.az / 2;
    // (The drag low down, at the wheels, where it can't tip the car either.)
    const low = y - 0.3, off = this.spec.floats ? clamp(lean * -4, -1, 1) * this.side : 0, on = (this.spec.floats ? clamp(rear * -4, -1, 1) * arm : 0) - (this.spec.aft ?? 0), ox = cy * off + sy * on, oz = -sy * off + cy * on;
    give((ax + cy * turn) * k, 0, (az - sy * turn) * k, x + sy * arm, low, z + cy * arm);
    give((ax - cy * turn) * k, 0, (az + sy * turn) * k, x - sy * arm, low, z - cy * arm);
    give(0, this.front * k, 0, x + sy * arm + ox, y, z + cy * arm + oz);
    give(0, this.rear * k, 0, x - sy * arm + ox, y, z - cy * arm + oz);
  }
}
