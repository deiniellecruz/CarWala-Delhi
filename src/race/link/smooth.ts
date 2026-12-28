/**
 * How another driver's car is drawn from what comes over the network: plain maths, no three.js, so that
 * scripts/race-net-check.ts can put it through a bad connection.
 *
 * At 300 km/h a car covers 8 m in the 100 ms its state is on the way, so cars near yours are drawn where they are
 * NOW: the newest state carried forward along its arc. When a newer state shows the guess was off, the difference
 * (in place and in speed) becomes an offset that dies away on a critically damped spring: no jump, no kink, no
 * rubber band. Cars further off, which nobody can touch, are drawn a little in the past on a curve through the
 * states that have arrived, and slide between the two as they come closer.
 */
import { newFrame, type CarFrame } from './types.ts';

const N = 16, W = 15;
// Per snapshot: t, position 3, velocity 3, turn 4, yaw rate, steer, throttle, brake (, rpm in its own array).
const T = 0, P = 1, V = 4, R = 7, YAW = 11, STEER = 12, THR = 13, BRK = 14;

/** Carried on at full speed for this long past the newest state (s); after that it rolls out over COAST. */
export const AHEAD = 0.45, COAST = 0.35;
/** Spring of the correction, 1/s: three quarters of an error is gone after 2.7 / STIFF s. */
const STIFF = 13;
/** A big error (m, times this) is taken out more slowly, so that the car never seems to be yanked along. */
const GENTLE = 25, SOFT = 10;
/** Further off than this from the guess is a jump (reset to the track), not an error. */
const JUMP = 12;
/** Metres from your car at which others are drawn in the present, and from which on in the past. */
export const NEAR = 60, FAR = 140;

export class Mover {
  readonly frame: CarFrame = newFrame();
  /** Seconds (server clock) of the newest state; -Infinity until one came. */
  newest = -Infinity;
  /** How late states come in, smoothed (s), and by how much that varies. */
  age = 0.1;
  wobble = 0.01;
  /** Drawn this far in the past (s). */
  lag = 0;
  /** What time the drawn pose stands for. */
  at = -Infinity;
  /** Largest correction since it was last read (m), for the checks. */
  off = 0;

  private snaps = new Float64Array(N * W);
  private rpm = new Float64Array(N);
  private n = 0;
  private head = -1;
  private fresh = false;
  private seen = false;
  private drawnT = 0;
  /** Drawn place, speed; offset and its speed; drawn turn; offset turn (rotation vector) and its speed. */
  private p = new Float64Array(3);
  private v = new Float64Array(3);
  private e = new Float64Array(3);
  private ev = new Float64Array(3);
  private q = new Float64Array([0, 0, 0, 1]);
  private r = new Float64Array(3);
  private rv = new Float64Array(3);
  private w = new Float64Array(3);
  // Worked out by `pose`.
  private pp = new Float64Array(3);
  private pv = new Float64Array(3);
  private pq = new Float64Array([0, 0, 0, 1]);
  private pw = new Float64Array(3);
  // How the newest state moves on: along-track and sideways turn of the velocity, spin besides the yaw.
  private push = 0;
  private bend = 0;
  private spinX = 0;
  private spinZ = 0;

  reset() {
    this.n = 0;
    this.head = -1;
    this.seen = false;
    this.newest = this.at = -Infinity;
    this.lag = 0;
  }

  /** A state that was true at `t` and arrived at `now` (server clock, s). Everything but place and speed is read at drawing time from the newest. */
  add(t: number, now: number, f: CarFrame, yawRate: number, jumped: boolean): boolean {
    if (t <= this.newest) return false;
    const late = Math.max(0, now - t);
    this.age += (late - this.age) * 0.08;
    this.wobble += (Math.abs(late - this.age) - this.wobble) * 0.08;
    const S = this.snaps, o0 = this.head * W;
    if (this.n && (jumped || Math.hypot(f.x - S[o0 + P], f.y - S[o0 + P + 1], f.z - S[o0 + P + 2]) > JUMP + 130 * (t - this.newest))) {
      this.n = 0;
      this.seen = false;
    }
    const prev = this.n ? o0 : -1;
    this.head = (this.head + 1) % N;
    this.n = Math.min(N, this.n + 1);
    const o = this.head * W;
    S[o + T] = t;
    S[o + P] = f.x; S[o + P + 1] = f.y; S[o + P + 2] = f.z;
    S[o + V] = f.vx; S[o + V + 1] = f.vy; S[o + V + 2] = f.vz;
    S[o + R] = f.qx; S[o + R + 1] = f.qy; S[o + R + 2] = f.qz; S[o + R + 3] = f.qw;
    S[o + YAW] = yawRate;
    S[o + STEER] = f.steer; S[o + THR] = f.throttle; S[o + BRK] = f.brake;
    this.rpm[this.head] = f.rpm;
    this.newest = t;
    this.fresh = true;
    this.trend(prev, o);
    return true;
  }

  /** Works out from the last two states how the car is speeding up and turning. */
  private trend(a: number, b: number) {
    const S = this.snaps, vx = S[b + V], vz = S[b + V + 2], v2 = vx * vx + vz * vz, v = Math.sqrt(v2);
    const dt = a < 0 ? 0 : S[b + T] - S[a + T];
    if (dt < 0.004 || dt > 0.4 || v < 2) {
      this.push = 0;
      this.bend = v < 2 ? 0 : S[b + YAW];
      this.spinX = this.spinZ = 0;
      return;
    }
    const ax = (vx - S[a + V]) / dt, az = (vz - S[a + V + 2]) / dt;
    // A shunt gives one huge step in speed: that is over already, not something to carry on with. (Brakes and wings manage 6 g.)
    const hard = Math.hypot(ax, az) > 62;
    const push = hard ? 0 : (ax * vx + az * vz) / v;
    // + turns left (about +y), like the yaw rate.
    const bend = hard ? 0 : clampTo((ax * vz - az * vx) / v2, 70 / v);
    const k = Math.min(1, dt * 30);
    this.push += (push - this.push) * k;
    // Gripping, the path turns with the car, and the yaw rate knows first; sliding, only the path itself tells.
    const yaw = S[b + YAW], grip = Math.abs(yaw - bend) < 0.25 + 6 / v;
    this.bend = hard ? 0 : grip ? bend * 0.4 + clampTo(yaw, 70 / v) * 0.6 : bend;
    // Pitch and roll rates, for cars going over: small ones are only the road and are left alone.
    const s = S[a + R] * S[b + R] + S[a + R + 1] * S[b + R + 1] + S[a + R + 2] * S[b + R + 2] + S[a + R + 3] * S[b + R + 3] < 0 ? -1 : 1;
    const ix = -S[a + R], iy = -S[a + R + 1], iz = -S[a + R + 2], iw = S[a + R + 3], x = S[b + R] * s, y = S[b + R + 1] * s, z = S[b + R + 2] * s, w = S[b + R + 3] * s;
    const wx = (2 * (w * ix + x * iw + y * iz - z * iy)) / dt, wz = (2 * (w * iz + x * iy - y * ix + z * iw)) / dt;
    const roll = Math.hypot(wx, wz) > 0.8;
    this.spinX = roll ? clampTo(wx, 9) : 0;
    this.spinZ = roll ? clampTo(wz, 9) : 0;
  }

  /** The pose by the data alone at time `t`, into pp, pv, pq, pw. */
  private pose(t: number) {
    const S = this.snaps, b = this.head * W, { pp, pv, pq, pw } = this;
    let h = t - S[b + T];
    if (h >= 0 || this.n === 1) {
      // Forward along the arc; when nothing comes for long, slower and slower to a stand.
      h = Math.max(0, h);
      let keep = 1;
      if (h > AHEAD) {
        const over = h - AHEAD;
        keep = Math.exp(-over / COAST);
        h = AHEAD + COAST * (1 - keep);
      }
      const vx = S[b + V], vz = S[b + V + 2], v = Math.hypot(vx, vz), stop = this.push < 0 && v > 0.1 ? Math.min(h, v / -this.push) : h;
      const gain = v > 0.1 ? this.push / v : 0;
      // Simpson over the turning, speeding velocity.
      const m = this.bend * h * 0.5, c1 = Math.cos(m), s1 = Math.sin(m), c2 = Math.cos(2 * m), s2 = Math.sin(2 * m);
      const g1 = 1 + gain * Math.min(h * 0.5, stop), g2 = 1 + gain * stop;
      const mx = (vx * c1 + vz * s1) * g1, mz = (vz * c1 - vx * s1) * g1, ex = (vx * c2 + vz * s2) * g2, ez = (vz * c2 - vx * s2) * g2;
      pp[0] = S[b + P] + ((vx + 4 * mx + ex) * h) / 6;
      pp[1] = S[b + P + 1] + S[b + V + 1] * Math.min(h, 0.3);
      pp[2] = S[b + P + 2] + ((vz + 4 * mz + ez) * h) / 6;
      pv[0] = ex * keep; pv[1] = h < 0.3 ? S[b + V + 1] : 0; pv[2] = ez * keep;
      pw[0] = this.spinX * keep; pw[1] = S[b + YAW] * keep; pw[2] = this.spinZ * keep;
      const rx = this.spinX * h, ry = S[b + YAW] * h, rz = this.spinZ * h;
      turn(pq, S[b + R], S[b + R + 1], S[b + R + 2], S[b + R + 3], rx, ry, rz);
      return;
    }
    // Between two states: a curve that leaves the one and meets the other at their own speeds.
    let i = this.head, k = 1;
    while (k < this.n && S[((i - 1 + N) % N) * W + T] > t) {
      i = (i - 1 + N) % N;
      k++;
    }
    const o1 = i * W, o0 = (k < this.n ? (i - 1 + N) % N : i) * W;
    const span = S[o1 + T] - S[o0 + T], f = span > 0 ? Math.max(0, (t - S[o0 + T]) / span) : 1, f2 = f * f, f3 = f2 * f;
    const h00 = 2 * f3 - 3 * f2 + 1, h10 = (f3 - 2 * f2 + f) * span, h01 = 3 * f2 - 2 * f3, h11 = (f3 - f2) * span;
    const d00 = span > 0 ? (6 * f2 - 6 * f) / span : 0, d10 = 3 * f2 - 4 * f + 1, d11 = 3 * f2 - 2 * f;
    for (let j = 0; j < 3; j++) {
      const p0 = S[o0 + P + j], p1 = S[o1 + P + j], v0 = S[o0 + V + j], v1 = S[o1 + V + j];
      pp[j] = h00 * p0 + h10 * v0 + h01 * p1 + h11 * v1;
      pv[j] = span > 0 ? d00 * (p0 - p1) + d10 * v0 + d11 * v1 : v1;
    }
    const s = S[o0 + R] * S[o1 + R] + S[o0 + R + 1] * S[o1 + R + 1] + S[o0 + R + 2] * S[o1 + R + 2] + S[o0 + R + 3] * S[o1 + R + 3] < 0 ? -1 : 1;
    let l = 0;
    for (let j = 0; j < 4; j++) l += (pq[j] = S[o0 + R + j] + (S[o1 + R + j] * s - S[o0 + R + j]) * f) ** 2;
    l = 1 / Math.sqrt(l || 1);
    for (let j = 0; j < 4; j++) pq[j] *= l;
    pw[0] = pw[2] = 0;
    pw[1] = S[o0 + YAW] + (S[o1 + YAW] - S[o0 + YAW]) * f;
  }

  /** Moves the car on to `now` (server clock, s) and fills `frame`. `dist`: metres from the car you drive or watch. */
  draw(now: number, dist: number): boolean {
    if (!this.n) return false;
    const S = this.snaps, f = this.frame, dt = Math.min(0.25, Math.max(0, now - this.drawnT));
    // The past suits a car nobody is near: then there are always two states to draw between.
    const far = Math.min(1, Math.max(0, (dist - NEAR) / (FAR - NEAR))), want = far * Math.min(0.35, this.age + 2.5 * this.wobble + 0.045);
    if (!this.seen) this.lag = want;
    else this.lag += clampTo(want - this.lag, dt * 0.12);
    this.drawnT = now;
    const t = now - this.lag;
    this.pose(t);
    const { p, v, e, ev, q, r, rv, w, pp, pv, pq, pw } = this;
    if (!this.seen) {
      this.seen = true;
      e.fill(0); ev.fill(0); r.fill(0); rv.fill(0);
    } else if (this.fresh) {
      // Newer data: what is on screen stays where and as fast as it is, and the difference dies away from there.
      let far2 = 0;
      for (let j = 0; j < 3; j++) {
        e[j] = p[j] + v[j] * dt - pp[j];
        ev[j] = v[j] - pv[j];
        far2 += e[j] * e[j];
      }
      this.off = Math.max(this.off, Math.sqrt(far2));
      if (far2 > JUMP * JUMP) { e.fill(0); ev.fill(0); }
      turn(q, q[0], q[1], q[2], q[3], w[0] * dt, w[1] * dt, w[2] * dt);
      between(r, pq, q);
      for (let j = 0; j < 3; j++) rv[j] = w[j] - pw[j];
    }
    this.fresh = false;
    if (dt > 0) {
      const K = Math.max(SOFT, Math.min(STIFF, GENTLE / Math.hypot(e[0], e[1], e[2]))), k = Math.exp(-K * dt);
      for (let j = 0; j < 3; j++) {
        const a = (ev[j] + K * e[j]) * dt, b = (rv[j] + K * r[j]) * dt;
        ev[j] = (ev[j] - K * a) * k;
        e[j] = (e[j] + a) * k;
        rv[j] = (rv[j] - K * b) * k;
        r[j] = (r[j] + b) * k;
      }
    }
    turn(q, pq[0], pq[1], pq[2], pq[3], r[0], r[1], r[2]);
    for (let j = 0; j < 3; j++) {
      p[j] = pp[j] + e[j];
      v[j] = pv[j] + ev[j];
      w[j] = pw[j] + rv[j];
    }
    f.x = p[0]; f.y = p[1]; f.z = p[2];
    f.vx = v[0]; f.vy = v[1]; f.vz = v[2];
    f.qx = q[0]; f.qy = q[1]; f.qz = q[2]; f.qw = q[3];
    // Pedals, wheel and engine ease towards the newest state: nobody sees a tenth of a second in those.
    const o = this.head * W, k = 1 - Math.exp(-dt * 22);
    f.steer += (S[o + STEER] - f.steer) * k;
    f.throttle += (S[o + THR] - f.throttle) * k;
    f.brake += (S[o + BRK] - f.brake) * k;
    f.rpm += (this.rpm[this.head] - f.rpm) * k;
    this.at = Math.min(t, this.newest + AHEAD);
    return true;
  }
}

const clampTo = (v: number, m: number) => (v < -m ? -m : v > m ? m : v);

/** out = the turn (x y z w) followed by the rotation vector r in world axes. */
function turn(out: Float64Array, x: number, y: number, z: number, w: number, rx: number, ry: number, rz: number) {
  const a = Math.hypot(rx, ry, rz), k = a > 1e-9 ? Math.sin(a / 2) / a : 0.5, c = Math.cos(a / 2), bx = rx * k, by = ry * k, bz = rz * k;
  out[0] = c * x + bx * w + by * z - bz * y;
  out[1] = c * y - bx * z + by * w + bz * x;
  out[2] = c * z + bx * y - by * x + bz * w;
  out[3] = c * w - bx * x - by * y - bz * z;
}

/** The rotation vector (world axes) that takes `a` to `b`. */
function between(out: Float64Array, a: Float64Array, b: Float64Array) {
  let x = -b[3] * a[0] + b[0] * a[3] - b[1] * a[2] + b[2] * a[1];
  let y = -b[3] * a[1] + b[1] * a[3] - b[2] * a[0] + b[0] * a[2];
  let z = -b[3] * a[2] + b[2] * a[3] - b[0] * a[1] + b[1] * a[0];
  let w = b[3] * a[3] + b[0] * a[0] + b[1] * a[1] + b[2] * a[2];
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.hypot(x, y, z), k = s > 1e-9 ? (2 * Math.atan2(s, w)) / s : 2;
  out[0] = x * k; out[1] = y * k; out[2] = z * k;
}
