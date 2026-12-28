/**
 * What the people of the pits do (no three.js: the check script runs it too). Everything is in the frame of the pit
 * box: +x the car's left, +z ahead, y up from the lane.
 *
 * Tools and wheels move by the clock of the stop (`times`), worked out from its own length, so the wheels are on when
 * the car is let go however long it stands. Each man's job says where his feet should be, how he crouches and which
 * tool his hands are on; hands are then exactly on it, because the arm is solved to the tool and not the other way
 * round. Changing over from one thing to the next, what is left of the old pose fades out of the new one (`change`).
 * Feet stand still until they are too far from where they should be, then take a step, one at a time.
 */
import { centre, FOOT, H0, HAND, LEN, P, REST, SOLE, BALL, solve, stand, NP, type Build } from './skeleton.ts';

export type Act = 'none' | 'ready' | 'work' | 'go';
/** The car in the box, m: hub to hub, middle to the inside of a tyre, tyre radius and width, middle to nose and tail. */
export interface Size { base: number; half: number; r: number; w: number; nose: number; tail: number }

/** Jobs: guns 0..3 (front left, front right, rear left, rear right), jacks, board, a hand on the car, old wheels off 8..11, new wheels on 12..15, garage 16..18, pit wall 19, 20. */
export const JOB = { gun: 0, frontJack: 4, rearJack: 5, board: 6, steady: 7, off: 8, on: 12, staff: 16, wall: 19 } as const;
export const MEN = 21;
/** Things people hold or wear out here; what they look like is in props.ts. */
export const K = { gun: 1, jack: 2, board: 3, flag: 4, cheque: 5, stand: 6, hose: 7, bottle: 8, stool: 9, pad: 10 } as const;

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const ramp = (t: number, a: number, b: number) => { const k = clamp((t - a) / (b - a)); return k * k * (3 - 2 * k); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** When things happen, as parts of a brisk change of tyres. */
const T = { up: 0.14, raised: 0.24, gun: 0.08, loose: 0.26, out: 0.38, away: 0.54, bring: 0.34, front: 0.47, on: 0.57, tight: 0.76, clear: 0.81, drop: 0.86, down: 0.95 };
/** No crew takes longer than this over the wheels themselves (s); a longer stop is spent on other repairs. */
const PACE = 3.6;
/** Corners are not quite in step (parts of the change). */
const LATE = [0, 0.018, 0.035, 0.012];

export interface Stop {
  act: Act; t: number; seconds: number; bike: boolean; size: Size;
  /** How far up the car is (0..1 of 0.11 m), which wheels are off (bits FL 1, FR 2, RL 4, RR 8). */
  lift: number; off: number;
  /** The change's own clock (0..1 of it), and how long the drop is behind it. */
  k: number; pace: number;
}
export const LIFT = 0.11;
/** Works out lift, wheels and clock of a stop from its time. */
export function clock(b: Stop) {
  const pace = (b.pace = Math.min(b.seconds, PACE)), rest = b.seconds - pace;
  b.k = b.act === 'work' ? b.t / pace : b.act === 'go' ? 2 : -1;
  const end = (b.t - rest) / pace;
  b.lift = b.act === 'work' ? ramp(b.k, T.up, T.raised) - ramp(end, T.drop, T.down) : 0;
  b.off = 0;
  if (b.act === 'work') for (let i = 0; i < 4; i++) if (!(b.bike && i % 2) && b.k > T.loose + LATE[i] && b.k < T.on + LATE[i]) b.off |= 1 << i;
}
export const works = (bike: boolean, size: Size, job: number) => job < JOB.staff && (bike ? job === 7 || job === 6 || job === 5 || job === 4 || job % 2 === 0 : job !== JOB.steady || size.base > 3.2);

export interface Man {
  job: number; build: Build; seed: number;
  /** Where he stands (root), his way and speed; where he belongs in the garage. */
  x: number; z: number; yaw: number; v: number; home: [number, number, number, number];
  /** How much higher the seat and desk at the pit wall are than his ground. */
  rise: number;
  /** What he is doing: walking and segments of his job. */
  seg: number; since: number; phase: number;
  p: Float64Array; was: Float64Array; diff: Float64Array; blend: number;
  /** Feet: x, z, yaw as planted, then those of the step under way. */
  feet: Float64Array; step: Float64Array; wish: Float64Array;
  /** The kneeling leg (−1 none), leaning weight forward or back. */
  kneel: number; bal: Float64Array;
  /** Load in his hands, kg. */
  load: number; bent: Float64Array; down: number; way: number; fresh: boolean; has: boolean; hold: number; clear: number; loadAt: Float64Array;
  /** Where the wheel he looks after stands (x, z, yaw), when `has`; `hold`: 0 on the ground, 1 in his arms. */
  rest: Float64Array;
}
export const man = (job: number, build: Build, seed: number, home: [number, number, number, number]): Man => ({
  job, build, seed, x: home[0], z: home[1], yaw: home[2], v: 0, home, rise: 0, seg: -1, since: 0, phase: seed, p: new Float64Array(NP), was: new Float64Array(NP), diff: new Float64Array(NP), blend: 0,
  feet: new Float64Array(6), step: new Float64Array(24), wish: new Float64Array(6), kneel: -1, bal: new Float64Array(2), load: 0, bent: new Float64Array(4), down: 0, way: 0, fresh: true, has: false, hold: 0, clear: 0, loadAt: new Float64Array(3), rest: new Float64Array(3),
});

/** Takes what people hold: kind, place, turn (yaw, pitch, roll), scale, colour (negative: the team's). */
export type Put = (kind: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, sx: number, sy: number, sz: number, tint: number) => void;
/** Added to the kind of a wheel kept warm in its blanket. */
export const BLANKET = 10;
/** Wheels have their own: middle, turn, radius, width, compound 0..4 or 5 (the old one). */
export type PutWheel = (x: number, y: number, z: number, yaw: number, roll: number, r: number, w: number, kind: number) => void;

const p = new Float64Array(NP);
const hand = (i: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number, curl: number, ex: number, ey: number, ez: number, loose = 0, swivel = 0) => {
  const h = P.hand + i * HAND;
  p[h] = x; p[h + 1] = y; p[h + 2] = z; p[h + 3] = dx; p[h + 4] = dy; p[h + 5] = dz; p[h + 6] = nx; p[h + 7] = ny; p[h + 8] = nz; p[h + 9] = curl; p[h + 10] = ex; p[h + 11] = ey; p[h + 12] = ez; p[h + 13] = loose; p[h + 14] = swivel;
};
/** A hand, loose unless said otherwise, with everything given in his own frame (left, up, ahead of the point (x, z) he stands on, facing yaw). */
const own = (i: number, x: number, z: number, yaw: number, l: number, u: number, f: number, dl: number, du: number, df: number, nl: number, nu: number, nf: number, curl: number, el: number, eu: number, ef: number, loose = 1, swivel = 0) => {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  hand(i, x + l * c + f * s, u, z - l * s + f * c, dl * c + df * s, du, df * c - dl * s, nl * c + nf * s, nu, nf * c - nl * s, curl, el * c + ef * s, eu, ef * c - el * s, loose, swivel);
};
const foot = (i: number, x: number, z: number, yaw: number, heel = 0, open = 0) => {
  const f = P.foot + i * FOOT;
  p[f] = x; p[f + 1] = 0; p[f + 2] = z; p[f + 3] = yaw; p[f + 4] = heel; p[f + 5] = open;
};
/** Both feet round (x, z), facing yaw: half apart, `ahead` how much further forward the left one is, turned out. */
const stance = (x: number, z: number, yaw: number, apart: number, ahead = 0, out = 0.2, back = 0) => {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (let i = 0; i < 2; i++) { const e = i ? -1 : 1, l = apart * e, f = 0.075 - back + (ahead * e) / 2; foot(i, x + l * c + f * s, z - l * s + f * c, yaw + out * e, 0, 0.12); }
};
/**
 * Bends the trunk from the hips until the shoulders are within `most` of the middle of what the hands are at, and
 * no further; turns the chest to it. More than half of the bend is made in the hips, the back stays nearly straight.
 */
const bendTo = (b: Build, mx: number, my: number, mz: number, most: number, least = 0.06, hips = 0.6) => {
  const s = b.height / H0, yaw = p[P.yaw], c = Math.cos(yaw), n = Math.sin(yaw), dx = mx - p[P.x], dz = mz - p[P.z], f = dx * n + dz * c, l = dx * c - dz * n, u = my - p[P.y], L = 0.47 * s;
  const D2 = Math.max(0.05, (most * s) ** 2 - l * l * 0.6), R = Math.hypot(f, u) || 1e-3, phi = Math.atan2(f, u), q = (f * f + u * u + L * L - D2) / (2 * L * R);
  const th = clamp(q >= 1 ? phi : q <= -1 ? 0 : phi - Math.acos(q), least, 1.45), turn = clamp(Math.atan2(l, Math.max(0.12, f - L * Math.sin(th))), -0.62, 0.62);
  p[P.pitch] = th * hips; p[P.low] = th * (1 - hips) * 0.55 + 0.03; p[P.high] = th * (1 - hips) * 0.45 + 0.04;
  p[P.lowT] = turn * 0.25; p[P.highT] = turn * 0.75;
};
const look = (x: number, y: number, z: number, b: Build) => {
  const th = p[P.pitch] + p[P.low] + p[P.high], h = p[P.y] + 0.66 * (b.height / H0) * Math.cos(th * 0.8), f = 0.6 * Math.sin(th * 0.8), hx = p[P.x] + Math.sin(p[P.yaw]) * f, hz = p[P.z] + Math.cos(p[P.yaw]) * f;
  p[P.headYaw] = Math.atan2(x - hx, z - hz);
  p[P.headPitch] = Math.atan2(h - y, Math.hypot(x - hx, z - hz));
};
/** Hips; what the bend and the load take forward is given back here (`live` finds how much, a frame behind). */
const BAL = new Float64Array(2);
const pelvis = (x: number, y: number, z: number, yaw: number) => { p[P.x] = x + BAL[0]; p[P.y] = y; p[P.z] = z + BAL[1]; p[P.yaw] = yaw; };

// --- The tools' own ways ------------------------------------------------------------------------------------------
/** A corner's frame: outwards from the tyre's face (O), along the car away from its middle (f). */
const C = { x0: 0, z0: 0, side: 1, dir: 1 };
/** (New wheels of a motorcycle come from its other side: there is one wheel at an end, and three men.) */
const corner = (b: Stop, i: number, on = false) => { C.side = b.bike ? (on ? -1 : 1) : i % 2 ? -1 : 1; C.dir = i < 2 ? 1 : -1; C.x0 = b.bike ? C.side * (b.size.w / 2) : C.side * (b.size.half + b.size.w); C.z0 = (C.dir * b.size.base) / 2; };
const cx = (O: number) => C.x0 + C.side * O, cz = (f: number) => C.z0 + C.dir * f;
const W = { x: 0, y: 0, z: 0, yaw: 0, O: 0, f: 0, mx: 0, mz: 0, gx: 0 };
/** Where whoever carries a wheel stands when he is out of the way: O, f (`s`: 1 the man for the old one, −1 for the new one, in the car's middle). */
const aside = (b: Stop, s: number, o: Float64Array) => { const fm = s > 0 ? 1.0 : Math.min(1.0, b.size.base / 2 - 0.42); o[0] = 1.02 + (1 - fm) * 0.9 + (b.size.r > 0.4 ? 0.12 : 0); o[1] = fm * s; };
const A = new Float64Array(2);
/** The wheel and its man: `out` 0 on the hub .. 1 clear of it, `away` 0 .. 1 set down out of the way. Into W: middle, axle's turn, and where he stands. */
const carry = (b: Stop, s: number, out: number, away: number, held: number) => {
  const { r, w } = b.size;
  aside(b, s, A);
  const o1 = w / 2 + 0.1, len = Math.hypot(A[0] - 0.25, A[1]), ux = (0.25 - A[0]) / len, uf = -A[1] / len, reach = 0.53 + (r - 0.33) * 0.5, wo = A[0] + ux * reach, wf = A[1] + uf * reach;
  W.O = lerp(lerp(-w / 2, o1, out), wo, away);
  // (Round, not straight: the corner of the car is in the way.)
  const bow = 0.2 * Math.sin(Math.PI * away) * away;
  W.O += bow;
  W.f = lerp(0, wf, away);
  W.y = r + lerp(b.lift * LIFT, 0, away) + 0.09 * Math.sin(Math.PI * clamp(away * 0.96 + 0.04)) * held + 0.03 * out * (1 - away) * held;
  W.x = cx(W.O); W.z = cz(W.f);
  // The axle: square to the car, then towards the man.
  const ax = lerp(1, -ux, ramp(away, 0, 0.8)), af = lerp(0, -uf, ramp(away, 0, 0.8));
  W.yaw = Math.atan2(C.side * ax, C.dir * af);
  // Beside it while it is on the car, for the gun is in front of it.
  const near = 0.42 + (w - 0.26) * 0.2, bf = 0.575 + Math.max(-0.01, r - 0.33) * 0.7 + (r < 0.28 ? 0.04 : 0);
  W.mx = lerp(lerp(near, near + 0.36, out), A[0], away) + bow;
  W.mz = lerp(s * bf, A[1], away);
  W.gx = away;
};

/** He holds the wheel in W by its tread; the far hand reaches over it while it is on the car. */
const holdWheel = (m: Man, b: Stop, s: number, low: number) => {
  // (Somebody short stands nearer.)
  const { r, w } = b.size, k = m.build.height / H0, nigh = clamp((k - 1) * 1.1 - (r > 0.42 ? 0.16 : 0), -0.24, 0), x0 = cx(W.mx), z0 = cz(W.mz), d0 = Math.hypot(x0 - W.x, z0 - W.z) || 1, x = x0 + ((x0 - W.x) / d0) * nigh * ramp(W.gx, 0.1, 0.7), z = z0 + ((z0 - W.z) / d0) * nigh * 1.2, yaw = Math.atan2(W.x - x, W.z - z), ay = Math.sin(W.yaw), az = Math.cos(W.yaw), left = [Math.cos(yaw), -Math.sin(yaw)];
  const on = 1 - ramp(W.gx, 0, 0.7), hub = W.y, half = Math.min(r, 0.37);
  pelvis(x, lerp(0.8, 0.63 + Math.max(0, hub - 0.4) * 0.6, low) * k, z, yaw);
  stance(x, z, yaw, 0.2, 0, 0.42, -0.02);
  p[P.foot + 5] = p[P.foot + FOOT + 5] = 0.25;
  // In the wheel's plane, level: h; whose left side of it is whose.
  const hx = az, hz = -ay, mine = hx * left[0] + hz * left[1] > 0 ? 1 : -1;
  // The far edge is the one away from him along the car.
  const far = (hx * 0 + hz * C.dir) * s > 0 ? -1 : 1;
  for (let i = 0; i < 2; i++) {
    const e = (i ? -1 : 1) * mine, up = lerp(0.14, e === far ? 0.95 + clamp(r - 0.34, 0, 0.13) * 3.2 : -0.1, on), lift = r > half ? Math.max(up, Math.acos(half / r)) : up, ca = Math.cos(lift) * e, sa = Math.sin(lift), q = r - 0.016, sh = w * 0.16;
    const px = hx * ca, pz = hz * ca;
    // (Elbows keep out of the car: outwards and down.)
    hand(i, W.x + px * q + ay * sh, hub + sa * q, W.z + pz * q + az * sh, -ay * 0.9 + px * 0.05, -0.12 - sa * 0.1, -az * 0.9 + pz * 0.05, -px, -sa, -pz, 0.18, lerp(left[0] * (i ? -1 : 1) - Math.sin(yaw) * 0.35, C.side * 0.9, on), -0.42, lerp(left[1] * (i ? -1 : 1) - Math.cos(yaw) * 0.35, C.dir * s * 0.2, on), 0, -0.7);
  }
  bendTo(m.build, W.x, hub + 0.1, W.z, 0.57, 0.3, 0.66);
  look(W.x, hub, W.z, m.build);
  // (A big one is rolled and tilted, not carried.)
  m.load = Math.min(15, 11 + (r - 0.3) * 60) * ramp(Math.abs(W.O + w / 2), 0.02, 0.15);
  m.loadAt[0] = W.x; m.loadAt[1] = hub; m.loadAt[2] = W.z;
};
/** Both arms at rest, elbows a little bent: hands before the thighs of someone crouching or standing. */
const rest = (m: Man, knees: number) => {
  const s = m.build.height / H0, yaw = p[P.yaw], x = p[P.x], z = p[P.z];
  for (let i = 0; i < 2; i++) {
    const e = i ? -1 : 1;
    // On the knees when crouching, else hanging.
    own(i, x, z, yaw, lerp(0.25, 0.2, knees) * e * s, lerp(0.8 * s - (REST.hip[1] * s - p[P.y]), p[P.y] + 0.09, knees), lerp(0.07, 0.36, knees), -0.1 * e * knees, lerp(-1, -0.5, knees), lerp(0.2, 0.8, knees), lerp(-e, 0, knees), lerp(0, -1, knees), lerp(0, -0.3, knees), 0.35, 0.6 * e, -0.2, -0.8);
  }
};
/** Done at `k0`: arm up for all to see, down again while others are still busy with a long repair, and up once more before the car drops. */
const shows = (b: Stop, k: number, k0: number) => b.act === 'go' ? b.t < 0.8 : (k - k0) * b.pace < 1.1 || b.t > b.seconds - 0.8;
/** One arm up, palm ahead: done here. */
const raise = (m: Man, i: number, wave: number) => {
  const s = m.build.height / H0, e = i ? -1 : 1, th = (p[P.pitch] + p[P.low] + p[P.high]) * 0.5, y = p[P.y] + 0.49 * s * Math.cos(th);
  own(i, p[P.x], p[P.z], p[P.yaw], (0.27 + 0.1 * wave) * e * s, y + 0.55 * s, (0.12 + 0.35 * Math.sin(th)) * s, 0.12 * e + 0.3 * wave * e, 1, 0.05, 0, 0, 1, 0.04, e, -0.25, 0.1);
};

// --- Jobs -----------------------------------------------------------------------------------------------------------
/** Gun: its nose's distance from the hub's face outwards, and how hard it is running. */
function gunner(m: Man, b: Stop, put: Put, s: Float64Array) {
  const i = m.job, { r, w } = b.size, k = b.k - LATE[i], H = m.build.height / H0;
  corner(b, i);
  const back = w + 0.17, pull = ramp(k, T.loose + 0.015, T.out);
  const tip = b.act === 'ready' ? 0.12 : k < 0 ? 0.03 : k < T.loose + 0.015 ? lerp(0.12, -0.03, ramp(k, 0, T.gun)) : k < T.on ? lerp(-0.03, back, pull) : k < T.tight ? lerp(back, -0.03, ramp(k, T.on - 0.055, T.on + 0.02)) : lerp(-0.03, 0.34, ramp(k, T.tight, T.clear));
  const tip2 = k >= T.on - 0.055 && k < T.on ? lerp(back, -0.03, ramp(k, T.on - 0.055, T.on + 0.02)) : tip;
  const run = Math.max(ramp(k, T.gun - 0.01, T.gun + 0.01) - ramp(k, T.loose - 0.01, T.loose + 0.02), ramp(k, T.on + 0.01, T.on + 0.03) - ramp(k, T.tight - 0.03, T.tight));
  const done = b.act === 'go' || k > T.clear, inward = Math.atan2(-C.side, 0);
  if (b.act === 'go' && b.t > 0.7 + m.seed * 0.5) return after(m, b, C.side * 1);
  // On his right knee, left foot beside the wheel, a little to the side the new wheel comes from.
  const lx = Math.cos(inward), lz = -Math.sin(inward), O = 0.72 + Math.max(0, w - 0.26) * 0.5, kneeO = O, q = LEN.shin * 0.977 * H + 0.05 * H, side = 0.13;
  foot(1, cx(kneeO + q) - lx * side, cz(0) - lz * side, inward - 0.1, KNEELING * ramp(m.down, 0, 0.8));
  foot(0, cx(O - 0.27) + lx * 0.17, cz(0) + lz * 0.17, inward + 0.22, 0, 0.1);
  m.kneel = 1;
  p[P.yaw] = inward;
  kneelAt(m, 0.16 - 0.12 * run + 0.1 * ramp(tip2, 0.1, 0.4));
  const buzz = run > 0 ? run * Math.sin(m.phase * 190) * 0.0035 : 0, kick = run * 0.05 * Math.sin(Math.min(1, run) * 3) * (k > T.on ? -1 : 1);
  let gx = cx(tip2), gy = r + b.lift * LIFT + buzz, gz = cz(0), gyaw = inward, gp = 0;
  if (b.act === 'ready') { gy = Math.max(r + 0.02, 0.42); gx = cx(0.16 + 0.01 * Math.sin(m.phase * 0.9)); }
  if (done) { const u = b.act === 'go' ? 1 : ramp(k, T.clear, T.clear + 0.08); gy = lerp(gy, 0.42, u); gx = lerp(gx, cx(0.42), u); gp = 0.5 * u; }
  // Held in front of the chest: right hand on the grip, left on the barrel.
  const sy = Math.sin(gyaw), cy = Math.cos(gyaw), cp = Math.cos(gp), sp = Math.sin(gp), G = (l: number, u: number, f: number) => { const ff = f * cp + u * sp, uu = u * cp - f * sp; V[0] = gx + l * cy + ff * sy; V[1] = gy + uu; V[2] = gz - l * sy + ff * cy; };
  put(K.gun, gx, gy, gz, gyaw, gp, kick, 1, 1, 1, -1);
  G(0, -0.115, -0.262);
  hand(1, V[0], V[1], V[2], sy * cp, -sp - 0.25, cy * cp, cy, 0, -sy, 0.86, -cy - sy * 0.4, -0.55, sy - cy * 0.4, 0, 0.5);
  s[0] = V[0]; s[1] = V[1] - 0.07; s[2] = V[2]; s[3] = 1;
  const up = done && shows(b, k, T.clear);
  if (up) raise(m, 0, 0); else { G(0, 0.022, -0.13); hand(0, V[0], V[1], V[2], sy * 0.72 - cy * 0.6, -0.1, cy * 0.72 + sy * 0.6, 0, -1, 0, 0.5, cy * 0.9 - sy * 0.2, -0.5, -sy * 0.9 - cy * 0.2, 0, -0.8); }
  bendTo(m.build, gx - sy * 0.2, gy, gz - cy * 0.2, 0.42, 0.12, 0.45);
  if (b.act === 'ready') look(cx(0.4), 0.7, C.z0 - 9, m.build); else if (done) look(cx(0.6), 1.5, b.size.nose + 2, m.build); else look(cx(0), r + 0.1, cz(0), m.build);
  m.load = 4;
  return b.act === 'ready' ? 10 : up ? 13 : done ? 14 : 11;
}
const V = new Float64Array(3);

function wheelOff(m: Man, b: Stop, _put: Put, wheel: PutWheel) {
  const i = m.job - JOB.off, k = b.k - LATE[i], { r, w } = b.size;
  corner(b, i);
  if (b.act === 'ready' || (b.act === 'work' && k < T.loose - 0.1)) {
    // Crouched beside where the wheel will be, hands ready.
    carry(b, 1, 0, 0, 0);
    if (b.act === 'ready') { W.mx += 0.22; W.mz += 0.05; }
    holdWheel(m, b, 1, b.act === 'ready' ? 0.55 : 0.85);
    m.load = 0;
    if (b.act === 'ready') { rest(m, 1); p[P.pitch] = 0.42; p[P.low] = 0.12; p[P.high] = 0.12; p[P.highT] = p[P.lowT] = 0; look(cx(0.4), 0.7, C.z0 - 9, m.build); }
    return b.act === 'ready' ? 20 : 21;
  }
  const out = ramp(k, T.loose, T.out), away = ramp(k, T.out - 0.03, T.away);
  if (b.act === 'work' && k < T.away + 0.02) {
    carry(b, 1, out, away, 1);
    holdWheel(m, b, 1, lerp(0.95, 0.62, away));
    if (k > T.loose) wheel(W.x, W.y, W.z, W.yaw, 0, r, w, 5);
    else m.load = 0;
    return 21;
  }
  // Stood on the ground before him: a hand on top, the other up.
  carry(b, 1, 1, 1, 0);
  m.rest[0] = W.x; m.rest[1] = W.z; m.rest[2] = Math.atan2(W.x - cx(W.mx), W.z - cz(W.mz)); m.has = true; m.hold = 0;
  const x = cx(W.mx), z = cz(W.mz), yaw = Math.atan2(W.x - x, W.z - z), H = m.build.height / H0;
  wheel(W.x, r, W.z, W.yaw, 0, r, w, 5);
  pelvis(x, 0.83 * H, z, yaw);
  stance(x, z, yaw, 0.17, 0, 0.3);
  own(0, W.x, W.z, yaw, 0.02, 2 * r + 0.016, -w * 0.1, -0.2, -0.12, 1, 0, -1, 0, 0.3, 0.8, 0, -0.5, 0, -1);
  bendTo(m.build, W.x, 2 * r + 0.1, W.z, 0.5, 0.12);
  const up = shows(b, k, T.away);
  if (up) raise(m, 1, 0); else own(1, x, z, yaw, -0.25, 0.78 * H, 0.1, 0, -1, 0.25, 1, 0, 0, 0.3, -0.5, -0.1, -0.8);
  look(0, 0.9, b.act === 'go' ? b.size.nose + 4 + b.t * 9 : 0, m.build);
  m.load = 0;
  return up ? 23 : 25;
}
function wheelOn(m: Man, b: Stop, _put: Put, wheel: PutWheel, kind: number) {
  const i = m.job - JOB.on, k = b.k - LATE[i], { r, w } = b.size, S = b.bike ? 1 : -1;
  corner(b, i, true);
  if (b.act === 'go' || k > T.on + 0.05) {
    // Off he goes backwards, hands free, one up.
    m.has = false; m.hold = 0;
    if (b.act === 'go' && b.t > 0.6 + m.seed * 0.7) return after(m, b, C.side);
    carry(b, S, 1, b.act === 'go' ? 1 : ramp(k, T.on + 0.04, T.on + 0.34), 0);
    const x = cx(W.mx), z = cz(W.mz), yaw = Math.atan2(C.x0 - x, C.z0 - z), H = m.build.height / H0, u = b.act === 'go' ? 1 : ramp(k, T.on + 0.06, T.on + 0.34);
    pelvis(x, lerp(0.6, 0.86, u) * H, z, yaw);
    stance(x, z, yaw, 0.18, 0, 0.3);
    p[P.pitch] = lerp(0.5, 0.14, u); p[P.low] = 0.1; p[P.high] = 0.08; p[P.lowT] = p[P.highT] = 0;
    rest(m, 0);
    const up = u > 0.4 && shows(b, k, T.on + 0.1);
    if (up) raise(m, C.side * C.dir * S < 0 ? 1 : 0, 0);
    look(cx(-0.1), r, cz(0), m.build);
    m.load = 0;
    return up ? 33 : u > 0.4 ? 34 : 32;
  }
  const u = b.act === 'ready' ? 0 : ramp(k, T.bring, T.front), on = ramp(k, T.front - 0.02, T.on), wait = b.act === 'ready' || k < T.bring;
  carry(b, S, 1 - on, 1 - u, 1);
  if (wait) W.y = r + 0.05 + 0.006 * Math.sin(m.phase * 1.7);
  holdWheel(m, b, S, lerp(0.75, 0.95, u));
  // (On the car itself it is the car's own wheel again.)
  if (k < T.on) wheel(W.x, W.y, W.z, W.yaw, 0, r, w, kind);
  if (b.act === 'ready') look(cx(0.3), 0.7, C.z0 - 9, m.build);
  else if (wait) look(C.x0, r, C.z0, m.build);
  return 30;
}
/** Lever jacks and paddock stands: a pivot on wheels at the car's end, the bar pressed down lifts it. */
const LEVER = 1.32, HIGH = 0.9, LOW = 0.46;
export const PIVOT = 0.085;
function jack(m: Man, b: Stop, put: Put) {
  const front = m.job === JOB.frontJack, d = front ? 1 : -1, k = b.k, { nose, tail } = b.size, end = front ? nose : -tail, H = m.build.height / H0;
  const wait = b.act === 'ready' || (b.act === 'work' && k < 0), since = b.act === 'go' ? b.t : b.act === 'work' ? b.t - b.seconds : -9, left = ramp(since, -b.pace * (1 - T.drop), 0.3);
  if (b.act === 'go' && b.t > 0.9) return after(m, b, -1, true);
  // The front one swings the bar aside once the car is up, so that the way ahead is free; the rear one comes in from the side.
  const inn = front ? 1 : b.act === 'ready' ? 0 : b.act === 'go' ? 1 : ramp(k, 0, T.up + 0.05), turn = front ? (b.bike ? 0 : 0.85) * ramp(b.act === 'go' ? 9 : k, T.raised + 0.02, T.raised + 0.5) : 0.26 * (1 - inn), press = b.lift;
  const WX = b.bike ? 0.4 : b.size.half + b.size.w - 0.15, jx = -(1 - inn) * WX - left * (front ? 0.75 : 0.25), jz = end + d * (0.1 + (front && wait ? 0.32 : 0) + left * (front ? 0.55 : 0.7));
  const slide = front && b.act === 'work' ? 0.32 * (1 - ramp(k, 0, T.up)) : 0, a = lerp(HIGH, LOW, press) + (left > 0 ? 0.1 * left : 0), yaw = d > 0 ? -turn : Math.PI + turn;
  const Jz = jz + d * slide, sy = Math.sin(yaw), cy = Math.cos(yaw), ca = Math.cos(a), sa = Math.sin(a), bx = jx + sy * ca * LEVER, by = PIVOT + sa * LEVER, bz = Jz + cy * ca * LEVER;
  put(b.bike ? K.stand : K.jack, jx, PIVOT, Jz, yaw, -a, 0, 1, 1, 1, -1);
  // He faces the car over the bar: arms long and his weight behind it, hips back as it goes down.
  const face = yaw + Math.PI, away = lerp(0.36, 0.5, press), x = bx + sy * away, z = bz + cy * away, lx = Math.cos(face), lz = -Math.sin(face);
  pelvis(x, lerp(0.86, 0.76, press) * H, z, face);
  stance(x, z, face, 0.15, 0.34, 0.16, 0.06 - 0.1 * press);
  bendTo(m.build, bx, by, bz, 0.5, 0.1, 0.66);
  for (let i = 0; i < 2; i++) { const e = i ? -1 : 1; hand(i, bx + lx * 0.16 * e, by, bz + lz * 0.16 * e, -sy * 0.75 - lx * 0.1 * e, -0.35, -cy * 0.75 - lz * 0.1 * e, sy * 0.35, -1, cy * 0.35, 0.85, lx * e * 0.8 + sy * 0.4, -0.3, lz * e * 0.8 + cy * 0.4, 0, 0.8); }
  m.load = press * -14;
  m.loadAt[0] = bx; m.loadAt[1] = by; m.loadAt[2] = bz;
  if (wait) look(front ? 0 : 0.3, 0.8, front ? -9 : -9, m.build); else look(jx * 0.5, 0.35, end, m.build);
  return front ? 40 : wait ? 41 : 42;
}
/** He stands this far ahead of the nose, past the front jack's man. */
const BOARD = 2.5;
function board(m: Man, b: Stop, put: Put) {
  const { half, w, nose } = b.size, go = b.act === 'go' ? ramp(b.t, -0.05, 0.3) : b.act === 'work' ? ramp(b.t, b.seconds - 0.12, b.seconds) * 0.3 : 0, H = m.build.height / H0;
  if (b.act === 'go' && b.t > 1.6) return after(m, b, -1);
  // Beside the car's nose on the garage side, the board on its pole before the driver.
  const x = -(half + w + 0.85), z = nose + BOARD, yaw = 1.75, sway = 0.008 * Math.sin(m.phase * 1.3);
  pelvis(x, 0.925 * H, z, yaw);
  stance(x, z, yaw, 0.16, 0.2, 0.2);
  p[P.pitch] = 0.02; p[P.low] = 0.02; p[P.high] = 0.05;
  const pi = -0.1 - go * 1.0 + sway, gy = 1.12 * H + 0.1 * go, sx = Math.sin(yaw), cx1 = Math.cos(yaw), px = x + sx * 0.2 - cx1 * 0.05, pz = z + cx1 * 0.2 + sx * 0.05, cp = Math.cos(pi), sp = -Math.sin(pi);
  put(K.board, px, gy, pz, yaw, pi, 0, 1, 1, 1, go > 0.35 ? 0x22b04c : 0xd8202a);
  const g = (f: number) => { V[0] = px + sx * cp * f; V[1] = gy + sp * f; V[2] = pz + cx1 * cp * f; };
  g(0.03);
  hand(1, V[0], V[1], V[2], -cx1 * -0.35 + sx * 0.6 * cp, 0.55, sx * -0.35 + cx1 * 0.6 * cp, cx1, 0.2, -sx, 0.9, -cx1 - sx * 0.5, -0.5, sx - cx1 * 0.5, 0, 0.8);
  g(0.36);
  hand(0, V[0], V[1], V[2], sx * 0.7 * cp - cx1 * 0.5, 0.35, cx1 * 0.7 * cp + sx * 0.5, -cx1 * 0.5, 0.85, sx * 0.5, 0.88, cx1 * 0.8, -0.7, -sx * 0.8, 0, 0.8);
  if (b.act === 'ready') look(0, 0.9, -12, m.build); else if (b.act === 'work') look(0, 0.8, Math.sin(m.phase * 1.1) > 0 ? b.size.base / 2 : -b.size.base / 2, m.build); else look(3, 1, -14, m.build);
  return 50;
}
/** Both hands on the car, holding it straight on its jacks (a motorcycle: from the right, by bar and seat). */
function steady(m: Man, b: Stop) {
  const { half, w, base } = b.size, H = m.build.height / H0, f1 = base > 3.4 && w > 0.3 && !b.bike, sd = b.bike ? -1 : 1, T1 = b.act === 'go' ? b.seconds + b.t : b.t;
  if (b.act === 'go' && b.t > 1.0 + m.seed) return after(m, b, sd);
  // In at once when it stands; his hands leave it just before it drops, and by the time it moves he is a step away.
  const near = b.act === 'ready' ? 0 : ramp(T1, 0, 0.45) * (1 - ramp(T1, b.seconds - 0.38, b.seconds + 0.55)), on = b.act === 'work' && b.t > 0.3 && b.t < b.seconds - 0.34;
  const face = sd * (b.bike ? 0.4 : f1 ? half + w - 0.42 : half + w), x = face + sd * lerp(0.95, (b.bike ? 0.36 : f1 ? 0.42 : 0.56) - (1 - H) * 0.4, near), yaw = Math.atan2(-sd, 0);
  pelvis(x, lerp(0.9, 0.84, near) * H, 0, yaw);
  stance(x, 0, yaw, 0.17, 0.24, 0.15, 0.02);
  if (on) {
    const hy = b.bike ? 0.9 : f1 ? 0.92 : 1.0, hx = b.bike ? -0.16 : f1 ? sd * 0.31 : face + sd * 0.045, flat = b.bike || f1;
    for (let i = 0; i < 2; i++) { const e = (i ? -1 : 1) * sd; hand(i, hx, hy, e * (b.bike ? 0.3 : 0.23), flat ? -sd : -sd * 0.35, flat ? -0.2 : 0.95, flat ? -0.05 * e : -0.35 * e, flat ? 0 : -sd, flat ? -1 : -0.25, 0, b.bike ? 0.8 : 0.05, sd * 0.25, -0.6, e * 0.8, 0, -0.8); }
    bendTo(m.build, hx, hy, 0, 0.55, 0.1);
  } else { p[P.pitch] = lerp(0.12, 0.3, near); p[P.low] = 0.05; p[P.high] = 0.05; rest(m, 0); if (b.act === 'go' && b.t > 0.3) raise(m, 1, 0); }
  look(0, 0.9, b.act === 'ready' ? -12 : 0.4, m.build);
  return on ? 61 : b.act === 'go' && b.t > 0.3 ? 62 : 60;
}
/** The car is away: up, a step back, watching it go; one claps, one waves, one pats his neighbour. */
function after(m: Man, _b: Stop, side: number, inPlace = false) {
  const H = m.build.height / H0;
  if (m.clear === 0) { m.clear = 1; m.way = m.x + (inPlace ? 0 : side * 0.35); }
  const x = m.way, z = m.z, yaw = side > 0 ? -0.7 : 0.7, kind = Math.floor(m.seed * 40) % 4, t = m.since;
  pelvis(x, 0.925 * H, z, yaw);
  stance(x, z, yaw, 0.14, 0.06, 0.2);
  p[P.pitch] = 0.03; p[P.low] = 0.03; p[P.high] = 0.05;
  rest(m, 0);
  if (kind === 0) {
    const c = 0.045 + 0.09 * Math.abs(Math.sin(t * 9));
    for (let i = 0; i < 2; i++) { const e = i ? -1 : 1; own(i, x, z, yaw, c * e, 1.2 * H, 0.33 * H, -0.12 * e, 0.75, 0.65, -e, 0, 0, 0.05, 0.8 * e, -0.7, -0.1); }
  } else if (kind === 1) raise(m, 1, Math.sin(t * 8) * 0.8);
  else if (kind === 2) { const u = 0.5 + 0.5 * Math.sin(t * 5); own(1, x, z, yaw, -0.24 * H, (1.2 + 0.1 * u) * H, 0.3 * H, 0, 0.8, 0.4, 0.7, 0, -0.5, 1, -0.7, -0.8, -0.2); }
  look(1, 1, 30, m.build);
  m.load = 0;
  return 70 + kind;
}
/**
 * A wheel before him, hands under its sides: `u` 0 on the ground, 1 up against the belly. It is lifted the way one lifts
 * a weight: down with the knees and hips, back straight, and close to the body all the way up.
 */
function tote(m: Man, b: Stop, wheel: PutWheel, kind: number, u: number) {
  const { r, w } = b.size, H = m.build.height / H0, x = p[P.x], z = p[P.z], yaw = p[P.yaw], s = Math.sin(yaw), c = Math.cos(yaw), k = ramp(u, 0, 1), f = lerp(0.4, 0.21, k) + w / 2, y = lerp(r, 1.17 * H, k), q = r - 0.016, half = Math.min(r, 0.4), a0 = -Math.max(0.12, Math.acos(half / r)) * lerp(0.2, 1, k);
  wheel(x + s * f, y, z + c * f, yaw, 0, r, w, kind);
  for (let i = 0; i < 2; i++) { const e = i ? -1 : 1, ca = Math.cos(a0) * e, sa = Math.sin(a0); own(i, x, z, yaw, ca * q, y + sa * q, f - w * 0.1, 0, 0.1, 1, -ca, -sa, 0, 0.3, 0.9 * e, -0.3, -0.7, 0, -0.8); }
  if (k < 0.995) {
    p[P.y] = lerp(0.68 * H, p[P.y], k);
    bendTo(m.build, x + s * f, y, z + c * f, r > 0.42 ? 0.44 : 0.48, lerp(0.3, 0, k), 0.72);
  } else { p[P.pitch] = -0.04; p[P.low] = 0.02; p[P.high] = 0.06; }
  m.load = (11 + (Math.min(r, 0.4) - 0.3) * 60) * k;
  m.loadAt[0] = x + s * f; m.loadAt[1] = y; m.loadAt[2] = z + c * f;
}
/** Lifts it, or puts it down, on the spot. */
function shoulderIt(m: Man, b: Stop, wheel: PutWheel, kind: number, up: boolean, dt: number) {
  m.hold = clamp(m.hold + (up ? dt : -dt) * 1.7);
  pelvis(m.x, 0.9 * (m.build.height / H0), m.z, m.yaw);
  stance(m.x, m.z, m.yaw, 0.17, 0.05, 0.25, 0.02);
  tote(m, b, wheel, kind, m.hold);
  look(m.loadAt[0], m.loadAt[1], m.loadAt[2], m.build);
  return 26;
}

// --- In the garage -----------------------------------------------------------------------------------------------------
/** What someone does in the garage: 0 arms folded, 1 hands on hips, 2 notes on a pad, 3 sitting, 4 hands behind, 5 pointing at the screens to a mate. */
/** At ease in the garage: x, z, facing, what he does there. Clear of the racks, chests and the pillar between the doors. */
export const HOMES: [number, number, number, number][] = [
  [-5.7, -5.2, 1.5, 0], [-5.9, 4.5, 1.7, 1], [-7.1, -3.6, 1.2, 1], [-7.4, 3.1, 1.9, 0], [-6.3, -2.5, 1.4, 4], [-8.2, -5.3, 1.6, 0], [-5.8, 2.2, 1.3, 1], [-8.8, 1.2, 1.6, 4],
  [-9.6, -2.2, 1.5, 0], [-9.3, 4.3, 1.5, 1], [-10.6, -4.6, 1.3, 1], [-10.8, 2.6, 1.8, 0], [-8, -1.1, 1.57, 1], [-7.3, 5.3, 1.57, 0], [-9.7, -0.4, 1.57, 4], [-9.4, 5.9, 1.57, 1],
  // Over the screens at the back; notes by the door; the one with the wheels. Two at the pit wall.
  [-12.55, 0.45, -1.57, 3], [-5.4, 1.3, 1.2, 2], [-10.2, -3.4, 1.57, 1], [8.6, -0.5, 1.57, 6], [8.6, 0.5, 1.57, 6],
];
const HOME = new Float64Array(4);
function idle(m: Man, put: Put, home: ArrayLike<number>) {
  const H = m.build.height / H0, x = home[0], z = home[1], yaw = home[2], what = home[3], t = m.phase, breath = Math.sin(t * 1.5) * 0.012, shiftW = Math.sin(t * 0.23 + m.seed * 9), over = 0.035 * clamp(shiftW * 2.2, -1, 1);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  pelvis(x + c * over, (0.925 - Math.abs(over) * 0.25) * H, z - s * over, yaw);
  stance(x, z, yaw, 0.125, what === 1 ? 0.1 : 0.03, 0.24);
  p[P.roll] = over * 1.3; p[P.lowS] = over * 1.6; p[P.high] = 0.05 + breath; p[P.low] = 0.02; p[P.pitch] = 0.02;
  p[P.headYaw] = yaw + 0.35 * Math.sin(t * 0.31 + m.seed * 20) * clamp(Math.sin(t * 0.13) * 3, -1, 1); p[P.headPitch] = -0.05 + 0.05 * Math.sin(t * 0.4);
  const px = p[P.x], pz = p[P.z], O = (i: number, l: number, u: number, f: number, dl: number, du: number, df: number, nl: number, nu: number, nf: number, curl: number, el: number, eu: number, ef: number) => own(i, px, pz, yaw, l * H, u * H + breath * 0.5, f * H, dl, du, df, nl, nu, nf, curl, el, eu, ef);
  if (what === 0) { O(0, -0.1, 1.14, 0.215, -1, 0.12, 0.1, 0, 0.1, -1, 0.35, 0.6, -0.7, 0.35); O(1, 0.125, 1.2, 0.2, 1, 0.2, 0.05, 0, 0, -1, 0.3, -0.6, -0.7, 0.4); }
  else if (what === 1) for (let i = 0; i < 2; i++) { const e = i ? -1 : 1; O(i, 0.185 * e, 1.04, 0.045, -0.55 * e, -0.45, 0.6, -0.8 * e, 0.0, -0.45, 0.3, 0.9 * e, 0, -0.55); }
  else if (what === 2) {
    const w = 0.012 * Math.sin(t * 9) * clamp(Math.sin(t * 0.5) * 4, 0, 1), y = 1.13 * H + breath * 0.5, f = 0.29 * H;
    put(K.pad, px + c * 0.06 + s * f, y, pz - s * 0.06 + c * f, yaw, 0.7, 0, 1, 1, 1, 0xffffff);
    O(0, 0.115, 1.078, 0.265, -0.4, 0.15, 0.8, -0.5, 0.8, -0.2, 0.55, 0.7, -0.8, -0.1);
    O(1, 0.0 + w, 1.175, 0.3, 0.6, -0.25, 0.65, 0.2, -0.9, -0.2, 0.7, -0.7, -0.6, -0.2);
    if (Math.sin(t * 0.5) > -0.35) { p[P.headYaw] = yaw - 0.05; p[P.headPitch] = 0.62; p[P.high] += 0.08; }
  } else if (what === 3) {
    const seat = 0.47;
    put(K.stool, x, 0, z, yaw, 0, 0, 1, 1, 1, -1);
    pelvis(x, seat + 0.085 * H, z, yaw);
    for (let i = 0; i < 2; i++) { const e = i ? -1 : 1; foot(i, x + c * 0.17 * e + s * (0.5 - 0.06 * e), z - s * 0.17 * e + c * (0.5 - 0.06 * e), yaw + 0.22 * e, 0, 0.1); }
    p[P.pitch] = 0.14; p[P.low] = 0.2; p[P.high] = 0.16 + breath; p[P.roll] = p[P.lowS] = 0;
    for (let i = 0; i < 2; i++) { const e = i ? -1 : 1; own(i, x, z, yaw, (0.13 - 0.03 * e) * e, seat + 0.24 * H, 0.38 * H, -0.45 * e, -0.35, 0.8, -0.25 * e, -0.9, -0.3, 0.3, 0.8 * e, 0.1, -0.5); }
  } else if (what === 6) {
    // On a high stool at the pit wall's desk, over the screens.
    const seat = 0.62 + m.rise, lean = 0.05 * Math.sin(t * 0.21 + m.seed * 7);
    pelvis(x, seat + 0.085 * H, z, yaw);
    for (let i = 0; i < 2; i++) { const e = i ? -1 : 1; foot(i, x + c * 0.15 * e + s * 0.36, z - s * 0.15 * e + c * 0.36, yaw + 0.15 * e, 0, 0.1); }
    p[P.pitch] = 0.1 + lean; p[P.low] = 0.14; p[P.high] = 0.16 + breath; p[P.roll] = p[P.lowS] = 0;
    for (let i = 0; i < 2; i++) { const e = i ? -1 : 1; own(i, x, z, yaw, (0.17 + (i ? 0.03 * Math.sin(t * 1.9) : 0)) * e, 1.135 + m.rise, 0.41, -0.35 * e, -0.1, 0.9, 0, -1, 0, 0.25, 0.8 * e, -0.5, -0.4); }
    p[P.headYaw] = yaw + 0.3 * Math.sin(t * 0.37 + m.seed * 20); p[P.headPitch] = 0.05 + 0.2 * clamp(Math.sin(t * 0.29) * 3, 0, 1);
  } else if (what === 4) for (let i = 0; i < 2; i++) { const e = i ? -1 : 1; O(i, 0.035 * e, 0.95 + 0.03 * i, -0.17, -0.85 * e, -0.3, -0.25, 0, 0.1, -1, 0.5, 0.75 * e, 0.1, -0.6); }
  else { const u = clamp(Math.sin(t * 0.7) * 3, 0, 1); O(1, lerp(-0.25, -0.22, u), lerp(0.8, 1.42, u), lerp(0.07, 0.56, u), 0.05, lerp(-1, 0.12, u), lerp(0.2, 1, u), lerp(1, 0.3, u), lerp(0, -1, u), 0, 0.3, -0.7, -0.6, -0.3); O(0, 0.185, 1.04, 0.045, -0.55, -0.45, 0.6, -0.8, 0, -0.45, 0.3, 0.9, 0, -0.55); }
  m.load = 0;
  return 100 + what;
}

/**
 * A marshal at his post: at ease with his flag rolled or a fire bottle, or waving `flag`. The wave is a figure of eight
 * made with the whole body: hips and chest turn into it, the free arm keeps the balance.
 */
export function marshal(m: Man, flag: number, dt: number, put: Put) {
  m.phase += dt;
  p.fill(0);
  m.kneel = -1;
  BAL[0] = m.bal[0]; BAL[1] = m.bal[1];
  if (m.fresh) { m.fresh = false; standNow(m); }
  const H = m.build.height / H0, t = m.phase, yaw = m.home[2], c = Math.cos(yaw), s = Math.sin(yaw), bottle = m.job === 1;
  let seg: number;
  if (flag) {
    const a = t * 4.6, side = Math.sin(a), up = Math.sin(a * 2);
    pelvis(m.home[0] + c * 0.03 * side, 0.91 * H, m.home[1] - s * 0.03 * side, yaw + 0.1 * side);
    stance(m.home[0], m.home[1], yaw, 0.2, 0.16, 0.25);
    p[P.pitch] = 0.05; p[P.low] = 0.03; p[P.high] = 0.06; p[P.lowT] = 0.1 * side; p[P.highT] = 0.22 * side; p[P.roll] = -0.03 * side;
    p[P.headYaw] = yaw; p[P.headPitch] = 0.02;
    const l = (-0.2 + 0.28 * side) * H, u = (1.42 + 0.11 * up) * H, f = (0.46 + 0.04 * side) * H, tilt = -0.95 * Math.cos(a) * 0.55 - 0.75 * side;
    // The stick: in the fist, leaning after the hand.
    own(1, m.home[0], m.home[1], yaw, l, u, f, 0, 0, 1, Math.cos(tilt), Math.sin(tilt), 0, 0.92, -0.8, -0.8, 0, 0, 1);
    own(0, m.home[0], m.home[1], yaw, 0.27 * H, 0.86 * H, 0.05, -0.1, -1, 0.3, -1, 0, 0, 0.35, 0.7, 0, -0.7);
    const h = P.hand + HAND;
    put(flag, p[h], p[h + 1], p[h + 2], yaw, 0.12, tilt, clamp(Math.cos(a) * 3.5, -1, 1) || 0.01, 1, 1, 0);
    seg = 120;
  } else {
    seg = idle(m, put, m.home);
    if (bottle) {
      own(1, m.home[0], m.home[1], yaw, -0.27 * H, 0.8 * H, 0.05, 0, -1, 0.12, 1, 0, 0, 0.9, -0.5, 0, -0.8, 0.3);
      own(0, m.home[0], m.home[1], yaw, 0.25 * H, 0.8 * H, 0.06, -0.1, -1, 0.2, -1, 0, 0, 0.35, 0.6, -0.1, -0.8);
      const h = P.hand + HAND;
      put(K.bottle, p[h], p[h + 1], p[h + 2], yaw, 0, 0, 1, 1, 1, 0);
      seg = 121;
    }
  }
  m.load = 0;
  settle(m, dt);
  finish(m, seg, dt, 0.5);
  return seg;
}

// --- Walking ---------------------------------------------------------------------------------------------------------------
/** The body over legs that walk or run at m.v; the feet have their own beat (walkFeet). */
function gait(m: Man) {
  const H = m.build.height / H0, v = m.v, run = ramp(v, 2, 3.2), a = m.way, c = Math.cos(m.yaw), s = Math.sin(m.yaw), sw = Math.sin(a), bob = Math.cos(a * 2);
  pelvis(m.x + c * 0.018 * sw, (lerp(0.89, 0.84, run) + bob * lerp(0.013, 0.025, run)) * H, m.z - s * 0.018 * sw, m.yaw + 0.1 * Math.cos(a) * (0.5 + run * 0.5));
  p[P.pitch] = 0.03 + 0.1 * run; p[P.low] = 0.03 + 0.04 * run; p[P.high] = 0.05 + 0.03 * run; p[P.highT] = -0.2 * Math.cos(a) * (0.6 + 0.6 * run); p[P.lowT] = 0;
  p[P.headYaw] = m.yaw; p[P.headPitch] = 0.06;
  for (let i = 0; i < 2; i++) {
    const e = i ? -1 : 1, g = -Math.cos(a) * e * lerp(0.17, 0.27, run) * clamp(v / 1.2, 0, 1);
    own(i, m.x, m.z, m.yaw, lerp(0.235, 0.21, run) * e * H, (lerp(0.83, 1.04, run) + Math.abs(g) * 0.12 + Math.max(0, g) * 0.45 * run) * H, (0.08 + 0.1 * run + g) * H, -0.1 * e * run, lerp(-1, 0.1, run), lerp(0.25, 1, run) + g, -e, 0, 0, lerp(0.35, 0.75, run), 0.35 * e, -0.15, -1);
  }
  m.load = 0;
}
const beatOf = (a: number, i: number) => ((((a + (i ? Math.PI : 0)) / (Math.PI * 2)) % 1) + 1) % 1;
/** Somebody slow still steps as if he went at this, m/s. */
let CADENCE = 0.75;
/** Feet of someone walking: each lands ahead of the hips by half of what they travel while it stands, and stays there. */
function walkFeet(m: Man, dt: number) {
  const H = m.build.height / H0, v = m.v, stride = lerp(0.6, 1.02, clamp((v - 1.2) / 2.8)) * H * lerp(0.6, 1, ramp(m.since, 0.1, 0.8)), beat = (Math.PI * Math.max(v, CADENCE)) / stride;
  m.way += beat * dt;
  const duty = lerp(0.62, 0.38, ramp(v, 1.4, 3));
  for (let i = 0; i < 2; i++) {
    // A foot left too far behind (he turned, or has just set off) goes now, if the other one stands.
    const u = beatOf(m.way, i), back = (m.x - m.feet[i * 3]) * Math.sin(m.yaw) + (m.z - m.feet[i * 3 + 1]) * Math.cos(m.yaw);
    if (u <= duty && (back > 0.37 * H || Math.hypot(m.x - m.feet[i * 3], m.z - m.feet[i * 3 + 1]) > (m.step[(1 - i) * 8] ? 0.33 : 0.47) * H)) { m.way += m.step[(1 - i) * 8] ? Math.min(beat * dt * 1.8, (duty + 0.01 - u) * Math.PI * 2) : (duty + 0.01 - u) * Math.PI * 2; break; }
  }
  const a = m.way, c = Math.cos(m.yaw), s = Math.sin(m.yaw);
  for (let i = 0; i < 2; i++) {
    const e = i ? -1 : 1, u = beatOf(a, i), S = m.step, o = i * 8, swing = u > duty, q = (u - duty) / (1 - duty);
    if (swing) {
      if (!S[o]) { S[o] = 1; S[o + 1] = m.feet[i * 3]; S[o + 2] = m.feet[i * 3 + 1]; S[o + 3] = m.feet[i * 3 + 2]; }
      const left = ((1 - q) * (1 - duty) * Math.PI * 2) / beat, ahead = v * left + stride * duty + 0.03 * H, tx = m.x + s * ahead + c * 0.085 * e * H, tz = m.z + c * ahead - s * 0.085 * e * H, w = q * q * (3 - 2 * q);
      m.feet[i * 3] = lerp(S[o + 1], tx, w); m.feet[i * 3 + 1] = lerp(S[o + 2], tz, w); m.feet[i * 3 + 2] = S[o + 3] + wrap(m.yaw + 0.1 * e - S[o + 3]) * w;
      const f = P.foot + i * FOOT;
      p[f + 1] = Math.sin(Math.PI * q) * lerp(0.06, 0.16, ramp(v, 1.5, 3.5)); p[f + 4] = lerp(0.75, -0.16, ramp(q, 0, 0.85));
    } else { S[o] = 0; p[P.foot + i * FOOT + 1] = 0; p[P.foot + i * FOOT + 4] = u < 0.08 ? -0.16 * (1 - u / 0.08) * 0.0 : 0; }
  }
}
/** From standing: the foot in the air, or else the one further behind, goes first. */
function setOff(m: Man, dx: number, dz: number) {
  const F = m.feet, S = m.step, behind = (F[0] - F[3]) * dx + (F[1] - F[4]) * dz, i = S[0] ? 0 : S[8] ? 1 : behind < 0 ? 0 : 1;
  m.way = Math.PI * 2 * 0.625 - (i ? Math.PI : 0);
  S.fill(0);
}
/** The walk is over: a foot still in the air finishes its step from where it is. */
function arrive(m: Man) {
  for (let i = 0; i < 2; i++) { const o = i * 8, up = m.step[o] > 0; m.step[o] = 0; if (up) lift(m, i, 0.24, m.p[P.foot + i * FOOT + 1]); }
}
function lift(m: Man, i: number, time: number, from: number) {
  const S = m.step, F = m.feet, o = i * 8;
  S[20 + i * 2] = 0; S[o] = 1e-6; S[o + 1] = F[i * 3]; S[o + 2] = F[i * 3 + 1]; S[o + 3] = F[i * 3 + 2]; S[o + 4] = time; S[o + 7] = 0.3; S[16 + i] = from; S[18 + i] = from ? m.p[P.foot + i * FOOT + 4] : 0;
}
/** Where he stands, and his feet to where the pose wants them. */
function settle(m: Man, dt: number) {
  m.x = p[P.x] - (m.kneel < 0 ? BAL[0] : 0); m.z = p[P.z] - (m.kneel < 0 ? BAL[1] : 0);
  stepFeet(m, dt);
  if (m.kneel >= 0) { if (E2[0] + E2[1] < 0.12 && !m.step[0] && !m.step[8]) m.down = Math.min(1, m.down + dt * 2.6); kneeling(m); } else m.down = 0;
  m.x = m.kneel >= 0 ? p[P.x] : m.x; m.z = m.kneel >= 0 ? p[P.z] : m.z;
  m.yaw = p[P.yaw];
}
/** How far each foot is from where it should be. */
const E2 = new Float64Array(2);
/** Feet of someone at work: planted till they are out of place, one step at a time. */
function stepFeet(m: Man, dt: number) {
  const S = m.step, F = m.feet, w = m.wish;
  let going = S[0] || S[8];
  const err = E2;
  for (let i = 0; i < 2; i++) {
    const f = P.foot + i * FOOT, o = i * 3, vx = (p[f] - w[o]) / Math.max(dt, 1e-3), vz = (p[f + 2] - w[o + 1]) / Math.max(dt, 1e-3);
    const q = Math.min(1, 5 / (Math.hypot(vx, vz) + 1e-6));
    S[i * 8 + 5] = vx * q; S[i * 8 + 6] = vz * q;
    w[o] = p[f]; w[o + 1] = p[f + 2]; w[o + 2] = p[f + 3];
    err[i] = Math.hypot(p[f] - F[o], p[f + 2] - F[o + 1]) + Math.abs(wrap(p[f + 3] - F[o + 2])) * 0.16;
  }
  // One at a time; in a hurry the second leaves before the first is down.
  const hurry = going && !(S[0] && S[8]) && (S[0] || S[8]) > 0.4 && err[S[0] ? 1 : 0] > 0.28;
  if (!going || hurry) { const i = hurry ? (S[0] ? 1 : 0) : err[0] >= err[1] ? 0 : 1; if (err[i] > 0.085) { lift(m, i, clamp(0.3 - err[i] * 0.16, 0.16, 0.3), 0); S[i * 8 + 7] = err[i]; going = 1; } }
  for (let i = 0; i < 2; i++) {
    const o = i * 8, f = P.foot + i * FOOT, heel = p[f + 4];
    if (S[o]) {
      S[o] = Math.min(1, S[o] + dt / S[o + 4]);
      const u = S[o], k = u * u * (3 - 2 * u), left = (1 - u) * S[o + 4] + 0.05, lead = Math.min(1, 0.4 / (Math.hypot(S[o + 5], S[o + 6]) * left + 1e-6)), T = 20 + i * 2;
      // Where to is settled a good moment before he puts it down.
      if (u < 0.7 || !S[T]) { S[T] = p[f] + S[o + 5] * left * lead; S[T + 1] = p[f + 2] + S[o + 6] * left * lead; }
      const tx = S[T], tz = S[T + 1];
      F[i * 3] = lerp(S[o + 1], tx, k); F[i * 3 + 1] = lerp(S[o + 2], tz, k); F[i * 3 + 2] = S[o + 3] + wrap(p[f + 3] - S[o + 3]) * k;
      p[f + 1] = Math.sin(Math.PI * u) * clamp(0.02 + S[o + 7] * 0.16, 0.03, 0.12) + S[16 + i] * (1 - k); p[f + 4] = Math.max(heel * k, Math.sin(Math.PI * Math.min(1, u * 1.25)) * 0.45) + S[18 + i] * (1 - k);
      if (u >= 1) S[o] = 0;
    } else p[f + 1] = 0;
    p[f] = F[i * 3]; p[f + 2] = F[i * 3 + 1]; p[f + 3] = F[i * 3 + 2];
  }
}
/** How far the heel is up under someone kneeling, toes bent under him. */
const KNEELING = 1.34;
/** Hips of someone on one knee, from where the toes of that leg are: shin level, thigh over it leaning `back`. */
function kneelAt(m: Man, back: number) { m.bent[0] = back; kneeling(m); }
function kneeling(m: Man) {
  const i = m.kneel, H = m.build.height / H0, f = P.foot + i * FOOT, yaw = p[f + 3], s = Math.sin(yaw), c = Math.cos(yaw), heel = KNEELING, e = i ? -1 : 1;
  const ly = REST.ankle[1] - REST.ball[1], lz = REST.ankle[2] - REST.ball[2], lx = (REST.ankle[0] - REST.ball[0]) * e, ay = (BALL + ly * Math.cos(heel) - lz * Math.sin(heel)) * H, az = (ly * Math.sin(heel) + lz * Math.cos(heel)) * H;
  const ky = 0.062 * H, run = Math.sqrt((LEN.shin * H) ** 2 - (ay - ky) ** 2), kx = p[f] + (lx * c) * H + s * (az + run), kz = p[f + 2] - lx * s * H + c * (az + run), th = LEN.thigh * H * 0.999, b = m.bent[0];
  const yw = p[P.yaw], hx = REST.hip[0] * H * e;
  // (Getting down: from between his feet, once they are where they should be.)
  const u = ramp(m.down, 0, 1), F = P.foot;
  p[P.x] = lerp((p[F] + p[F + FOOT]) / 2, kx - s * Math.sin(b) * th - Math.cos(yw) * hx, u); p[P.y] = lerp(0.72 * H, ky + Math.cos(b) * th, u); p[P.z] = lerp((p[F + 2] + p[F + FOOT + 2]) / 2, kz - c * Math.sin(b) * th + Math.sin(yw) * hx, u);
}

/** Where a job is done: where he goes to when the car is called in. Into O3: x, z, yaw. */
export const O3 = new Float64Array(3);
export function post(m: Man, b: Stop) {
  const { half, w, nose, tail, base } = b.size, j = m.job;
  if (j >= JOB.on && j < JOB.staff) { corner(b, j - JOB.on, true); aside(b, b.bike ? 1 : -1, A); O3[0] = cx(A[0]); O3[1] = cz(A[1]); O3[2] = Math.atan2(C.x0 - O3[0], C.z0 - O3[1]); }
  else if (j >= JOB.off && j < JOB.on) { corner(b, j - JOB.off); O3[0] = cx(0.33 + 0.22); O3[1] = cz(0.6); O3[2] = Math.atan2(C.x0 - O3[0], C.z0 - O3[1]); }
  else if (j < 4) { corner(b, j); O3[0] = cx(0.82); O3[1] = cz(0); O3[2] = Math.atan2(-C.side, 0); }
  else if (j === JOB.frontJack) { O3[0] = 0; O3[1] = nose + 0.42 + LEVER * Math.cos(HIGH) + 0.36; O3[2] = Math.PI; }
  else if (j === JOB.rearJack) { const y = Math.PI + 0.26, L = LEVER * Math.cos(HIGH) + 0.36; O3[0] = -(b.bike ? 0.4 : half + w - 0.15) + Math.sin(y) * L; O3[1] = -tail - 0.1 + Math.cos(y) * L; O3[2] = 0.26; }
  else if (j === JOB.board) { O3[0] = -(half + w + 0.85); O3[1] = nose + BOARD; O3[2] = 1.75; }
  else { const s = b.bike ? -1 : 1; O3[0] = s * ((b.bike ? 0.4 : base > 3.4 && w > 0.3 ? half + w - 0.42 : half + w) + 0.95); O3[1] = 0; O3[2] = Math.atan2(-s, 0); }
}

const G4 = new Float64Array(4);
/** Moves somebody on by dt and leaves the pose in m.p. `aim`: hose ends (gunners). Returns whether he holds a gun, its hose end in `hose`. */
export function live(m: Man, b: Stop, dt: number, put: Put, wheel: PutWheel, kind: number, hose: Float64Array) {
  m.phase += dt;
  const work = works(b.bike, b.size, m.job), out = work && b.act !== 'none';
  hose[3] = 0;
  // Where to: his place at the car, or home, by the nearer door (a pillar stands between the two).
  let tx: number, tz: number, ty: number;
  if (out) { post(m, b); tx = O3[0]; tz = O3[1]; ty = O3[2]; } else { tx = m.home[0]; tz = m.home[1]; ty = m.home[2]; }
  // Wheels in people's arms: new ones on their way out, old ones home, and the garage's man who is never done with them.
  const porter = m.job === JOB.staff + 2, brings = work && b.act === 'ready' && m.job >= JOB.on && m.job < JOB.staff, takes = work && b.act === 'none' && m.job >= JOB.off && m.job < JOB.on && m.has;
  if (work && b.act === 'ready' && m.job < JOB.on) m.has = false;
  // (The next set stands ready in the garage, each wheel before its man.)
  const next = work && m.job >= JOB.on && m.job < JOB.staff;
  if (next && b.act === 'none' && !m.has && m.seg < 200 && Math.hypot(tx - m.x, tz - m.z) < 0.3) { const f = 0.4 + b.size.w / 2; m.has = true; m.hold = 0; m.rest[0] = tx + Math.sin(ty) * f; m.rest[1] = tz + Math.cos(ty) * f; m.rest[2] = ty; }
  if (porter) { const there = Math.floor((m.phase + m.seed * 30) / 17) % 2; tx = there ? m.home[0] + 3.4 : m.home[0]; tz = there ? m.home[1] + 6 : m.home[1]; ty = there ? 1.2 : -1.2; if (!m.has) { m.has = true; m.rest[0] = NaN; } }
  const carries = brings || takes || porter;
  if (m.fresh) { m.fresh = false; if (!out || b.act !== 'ready' || b.t > 3.5) { m.down = 1; m.x = tx; m.z = tz; } m.yaw = ty; m.seg = -1; m.v = 0; m.hold = brings && b.t > 3.5 ? 1 : 0; standNow(m); }
  const inside = m.x < DOOR, to = tx < DOOR;
  let gx = tx, gz = tz;
  if (inside !== to) { const side = Math.abs(m.z) > 1.4 ? Math.sign(m.z) : Math.sign(tz) || 1; if (inside ? m.x < DOOR - 0.15 || Math.abs(m.z) < 1.2 : m.x > DOOR + 0.15) { gx = DOOR + (inside ? 0.3 : -0.3); gz = side * clamp(Math.abs(inside ? m.z : tz), 1.9, 5.6); } }
  const far = Math.hypot(tx - m.x, tz - m.z), going = (b.act === 'none' || b.act === 'ready' || !work) && far > (m.seg >= 200 ? 0.12 : 0.6);
  let seg: number;
  p.fill(0);
  m.kneel = -1;
  BAL[0] = going ? 0 : m.bal[0]; BAL[1] = going ? 0 : m.bal[1];
  if (going && carries && m.hold < 1 && m.seg < 200) {
    // First he picks it up.
    if (m.has && m.hold === 0 && m.rest[0] === m.rest[0]) { m.yaw += clamp(wrap(m.rest[2] - m.yaw), -4 * dt, 4 * dt); }
    m.v = 0;
    seg = shoulderIt(m, b, wheel, takes ? 5 : kind, true, dt);
    settle(m, dt);
  } else if (going) {
    const dx = gx - m.x, dz = gz - m.z;
    if (m.seg < 200) setOff(m, dx, dz);
    const d = Math.hypot(dx, dz) || 1, top = b.act === 'ready' ? (m.job >= JOB.on ? 2.7 : 3.3) + m.seed * 0.5 : 1.35 + m.seed * 0.2, want = Math.min(top, Math.sqrt(2 * 3.2 * Math.max(0.01, far)) + 0.15), turn = wrap(Math.atan2(dx, dz) - m.yaw);
    // (Slower into a corner; and nobody walks away from the foot he stands on, or turns on it further than a hip goes.)
    const corner = gx === tx && gz === tz ? 9 : Math.sqrt(5 * d) + 0.9, legs = m.build.height / H0;
    let leash = 1, twist = 1;
    for (let i = 0; i < 2; i++) if (!m.step[i * 8]) {
      const q = i * 3, off = Math.hypot(m.x + (dx / d) * 0.03 - m.feet[q], m.z + (dz / d) * 0.03 - m.feet[q + 1]), t = wrap(m.yaw - m.feet[q + 2]);
      if ((m.x - m.feet[q]) * dx + (m.z - m.feet[q + 1]) * dz > 0) leash = Math.min(leash, clamp((0.51 * legs - off) / 0.2));
      if (t * turn > 0) twist = Math.min(twist, clamp((0.95 - Math.abs(t)) / 0.35));
    }
    m.v += clamp(Math.min(want, corner) * Math.max(0.15, Math.cos(clamp(turn, -1.5, 1.5))) - m.v, -7 * dt, 4.5 * dt);
    CADENCE = m.v > 3.5 * leash ? Math.max(1.35, m.v * 1.5) : 0.75;
    m.v = Math.max(Math.min(m.v, 3.5 * leash), m.v - 22 * dt);
    m.yaw += clamp(turn, -7 * dt, 7 * dt) * twist;
    // (He walks the way he faces, and what is left of the turn sideways.)
    m.x += (dx / d) * Math.min(d, m.v * dt); m.z += (dz / d) * Math.min(d, m.v * dt);
    gait(m);
    walkFeet(m, dt);
    for (let i = 0; i < 2; i++) { const f = P.foot + i * FOOT; p[f] = m.feet[i * 3]; p[f + 2] = m.feet[i * 3 + 1]; p[f + 3] = m.feet[i * 3 + 2]; }
    // New wheels go out with their men, old ones come home.
    if (carries) { m.hold = 1; m.has = true; tote(m, b, wheel, takes ? 5 : kind, 1); }
    if (work && b.act === 'ready' && m.job < 4) {
      // The gun in his right hand, by his side.
      const h = P.hand + HAND, s = Math.sin(m.yaw), c = Math.cos(m.yaw);
      own(1, m.x, m.z, m.yaw, -0.25, 0.82 * (m.build.height / H0), 0.1, 0, -0.75, 0.6, 1, 0, 0, 0.86, -0.4, 0, -1);
      put(K.gun, p[h] + s * 0.23, p[h + 1] - 0.04, p[h + 2] + c * 0.23, m.yaw, 0.55, 0, 1, 1, 1, -1);
    }
    seg = carries ? 201 : 200;
  } else {
    m.v = Math.max(0, m.v - 9 * dt);
    if (m.seg >= 200) arrive(m);
    if (!out && m.has && m.hold > 0) {
      // Home with it: down it goes, and there it stays till the next stop.
      m.yaw += clamp(wrap(ty - m.yaw), -4 * dt, 4 * dt);
      seg = shoulderIt(m, b, wheel, takes ? 5 : kind, false, dt);
      const f = 0.4 + b.size.w / 2;
      m.rest[0] = m.x + Math.sin(m.yaw) * f; m.rest[1] = m.z + Math.cos(m.yaw) * f; m.rest[2] = m.yaw;
    } else if (!out) {
      m.clear = 0;
      HOME[0] = m.x; HOME[1] = m.z; HOME[2] = m.yaw; HOME[3] = porter ? 1 : m.home[3];
      if (!m.has) { HOME[0] = tx; HOME[1] = tz; HOME[2] = ty; }
      else if (m.rest[0] === m.rest[0]) { const f = 0.4 + b.size.w / 2; HOME[2] = m.rest[2]; HOME[0] = m.rest[0] - Math.sin(HOME[2]) * f; HOME[1] = m.rest[1] - Math.cos(HOME[2]) * f; }
      seg = idle(m, put, HOME);
      if (m.has && m.rest[0] === m.rest[0]) wheel(m.rest[0], b.size.r, m.rest[1], m.rest[2], 0, b.size.r, b.size.w, m.job >= JOB.off && m.job < JOB.on ? 5 : next ? kind + BLANKET : kind);
    }
    else if (m.job < 4) { seg = gunner(m, b, put, G4); if (G4[3] && seg < 20) { hose[0] = G4[0]; hose[1] = G4[1]; hose[2] = G4[2]; hose[3] = 1; } G4[3] = 0; }
    else if (m.job === JOB.frontJack || m.job === JOB.rearJack) seg = jack(m, b, put);
    else if (m.job === JOB.board) seg = board(m, b, put);
    else if (m.job === JOB.steady) seg = steady(m, b);
    else if (m.job < JOB.on) seg = wheelOff(m, b, put, wheel);
    else seg = wheelOn(m, b, put, wheel, kind);
    if (b.act !== 'go') m.clear = 0;
    settle(m, dt);
  }
  finish(m, seg, dt, b.act === 'work' ? (seg === 23 || seg === 25 || seg === 33 || seg === 13 || seg === 14 || seg === 34 ? 0.52 : 0.23) : b.act === 'go' || seg === 10 || (seg >= 70 && seg < 200) || seg === 26 ? 0.6 : 0.4);
  return seg;
}
const DOOR = -4.4;
/** The pose is made: evens out what changed, and keeps it. */
function finish(m: Man, seg: number, dt: number, blend: number) {
  // Something else now: carry the difference over and let it fade.
  if (seg !== m.seg) {
    m.blend = m.seg < 0 ? 0 : m.seg >= 200 || seg >= 200 ? 0.5 : blend;
    for (let k = 0; k < NP; k++) m.diff[k] = m.was[k] - p[k];
    m.diff[P.yaw] = wrap(m.diff[P.yaw]); m.diff[P.headYaw] = wrap(m.diff[P.headYaw]);
    m.seg = seg;
    m.since = 0;
  }
  m.since += dt;
  if (m.since < m.blend) {
    const u = m.since / m.blend, w = 1 - u * u * u * (10 - 15 * u + 6 * u * u);
    for (let k = 0; k < NP; k++) if (k < P.foot || k >= P.hand) p[k] += m.diff[k] * w;
    // (A hand on its way up or down goes round before him, not through his shoulder.)
    for (let h = P.hand; h < NP; h += HAND) { const q = Math.min(0.24, Math.abs(m.diff[h + 1]) * 0.36) * Math.sin(Math.PI * u); p[h] += Math.sin(p[P.yaw]) * q; p[h + 2] += Math.cos(p[P.yaw]) * q; }
  }
  legsReach(m);
  m.p.set(p);
  m.was.set(p);
}
/** Hips no higher and no further from the feet than legs are long: a foot that stands, stands, and the hips give way. */
function legsReach(m: Man) {
  if (m.kneel >= 0) return;
  const H = m.build.height / H0, most = (LEN.thigh + LEN.shin) * 0.995 * H, wd = (1 + 0.05 * m.build.woman) * REST.hip[0] * H, cy = Math.cos(p[P.yaw]), sy = Math.sin(p[P.yaw]), ly = REST.ankle[1] - REST.ball[1], lz = REST.ankle[2] - REST.ball[2], low = p[P.y] - (m.seg >= 200 ? 0.07 : 0.12) * H;
  for (let q = 0; q < 4; q++) {
    const i = q & 1, e = i ? -1 : 1, f = P.foot + i * FOOT;
    // (A foot coming down has its say little by little.)
    const say = clamp(1 - (p[f + 1] - 0.004) / 0.07);
    if (say <= 0) continue;
    // The ankle, with the heel up as far as a foot left behind has it.
    const sf = Math.sin(p[f + 3]), cf = Math.cos(p[f + 3]), hx = p[P.x] + cy * wd * e, hz = p[P.z] - sy * wd * e, past = (hx - p[f]) * sf + (hz - p[f + 2]) * cf, heel = Math.max(p[f + 4], clamp((past - 0.1 * H) * 4.5, 0, 1.15)), ch = Math.cos(heel), sh = Math.sin(heel), back = (ly * sh + lz * ch) * H;
    const ay = (BALL + ly * ch - lz * sh) * H, dx = p[f] + sf * back - hx, dz = p[f + 2] + cf * back - hz, d = Math.hypot(dx, dz), top = ay + Math.sqrt(Math.max(0, most * most - d * d));
    if (p[P.y] > top) p[P.y] += (Math.max(top, low) - p[P.y]) * say;
    const rise = p[P.y] - ay, wide = Math.sqrt(Math.max(0.01, most * most - rise * rise));
    if (d > wide) { const k = ((d - wide) / d) * say; p[P.x] += dx * k; p[P.z] += dz * k; }
  }
}
/** Puts him on his two feet where he is, at once. */
function standNow(m: Man) {
  stand(m.p, m.build, m.x, m.z, m.yaw);
  m.was.set(m.p);
  for (let i = 0; i < 2; i++) { const f = P.foot + i * FOOT; m.feet[i * 3] = m.wish[i * 3] = m.p[f]; m.feet[i * 3 + 1] = m.wish[i * 3 + 1] = m.p[f + 2]; m.feet[i * 3 + 2] = m.wish[i * 3 + 2] = m.p[f + 3]; }
  m.step.fill(0);
  m.bal.fill(0);
}
/** Solves his bones into `out`; then notes how his weight stands over his feet, for the next frame. */
export function bones(m: Man, dt: number, out: Float32Array, o = 0) {
  solve(m.p, m.build, out, o);
  if (m.seg >= 200 || m.kneel >= 0) { m.bal[0] *= 0.9; m.bal[1] *= 0.9; return; }
  const c = centre(m.build, m.load, m.loadAt[0], m.loadAt[1], m.loadAt[2]), F = m.feet;
  // Middle of what he stands on: between the two feet, a little behind the balls.
  const mx = (F[0] + F[3]) / 2 - (Math.sin(F[2]) + Math.sin(F[5])) * 0.035, mz = (F[1] + F[4]) / 2 - (Math.cos(F[2]) + Math.cos(F[5])) * 0.035, k = Math.min(1, dt * 7);
  // (In the middle of a step he is falling into it, as one does.)
  if (m.step[0] || m.step[8]) { m.bal[0] *= 1 - dt * 2; m.bal[1] *= 1 - dt * 2; return; }
  m.bal[0] = clamp(m.bal[0] + (mx - c[0]) * k, -0.145, 0.145);
  m.bal[1] = clamp(m.bal[1] + (mz - c[2]) * k, -0.145, 0.145);
}
void SOLE;
