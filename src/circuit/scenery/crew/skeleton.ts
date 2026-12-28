/**
 * The skeleton of the pit people and how it is posed (no three.js: the bake script and the checks use it too).
 *
 * Lengths are parts of stature after Drillis and Contini (as printed in Winter's Biomechanics): shoulder 0.818 of the
 * height, hip 0.530, knee 0.285, ankle 0.039, upper arm 0.186, forearm 0.146, hand 0.108, foot 0.152. The body is
 * modelled 1.72 m tall on 24 mm soles, legs straight, arms held out 45 degrees; everybody else is that, scaled.
 *
 * A pose is a row of numbers (P): where hips, feet and hands are and which way the spine, head and palms go, in the
 * metres of whoever asks (the pit box, for the crew). `solve` works the joints out from the ends inwards, as people
 * do: feet stay where they stand (the ankle gives up to 20 degrees, then the heel comes off the ground and the toes
 * bend), hands stay on what they hold, shoulder blades follow a hand that goes up or far, the head turns with neck
 * and chest behind it. Out come 37 bone matrices, some of them only halves of a joint so that a deep bend stays round.
 */
export const H0 = 1.72, SOLE = 0.024;
export const SEG = { shoulder: 0.818, hip: 0.53, knee: 0.285, ankle: 0.039, upper: 0.186, fore: 0.146, hand: 0.108, foot: 0.152, thigh: 0.245, shank: 0.246, chin: 0.87 } as const;

/** Bones; of pairs the left one, the right one is next. `...H`: half way between its neighbours' turns. */
export const B = { pelvis: 0, belly: 1, chest: 2, neck: 3, head: 4, clav: 5, armH: 7, arm: 9, elbowH: 11, fore: 13, wrist: 15, hand: 17, fingers: 19, tips: 21, thumb: 23, thighH: 25, thigh: 27, kneeH: 29, shin: 31, foot: 33, toe: 35 } as const;
export const BONES = 37;

/** The modelled legs stand this far apart (rad), so that the thighs do not touch. */
const APART = 0.12, SA = Math.sin(APART), CA = Math.cos(APART), TH = SEG.thigh * H0, SH = SEG.shank * H0;
const D = Math.SQRT1_2, UP = SEG.upper * H0, FO = SEG.fore * H0, SX = 0.18, SY = SEG.shoulder * H0 + SOLE, SZ = -0.012;
/** Where each joint is in the modelled body (left side; the right one is its mirror). */
export const REST = {
  pelvis: [0, SEG.hip * H0 + SOLE, 0], belly: [0, 1.03, -0.03], chest: [0, 1.2, -0.035], neck: [0, 1.468, -0.028], head: [0, 1.594, 0.004],
  clav: [0.022, 1.42, 0.03], sho: [SX, SY, SZ], elbow: [SX + UP * D, SY - UP * D, SZ], wrist: [SX + (UP + FO) * D, SY - (UP + FO) * D, SZ],
  hip: [0.088, SEG.hip * H0 + SOLE, 0], knee: [0.088 + TH * SA, SEG.hip * H0 + SOLE - TH * CA, 0],
  ankle: [0.088 + (TH + SH) * SA, SEG.hip * H0 + SOLE - (TH + SH) * CA, 0], ball: [0.096 + (TH + SH) * SA, SEG.hip * H0 + SOLE - (TH + SH) * CA - 0.079, 0.13],
} as const;
/** From the wrist to the middle of a grip: along the hand, and out of the palm. */
export const GRIP = 0.082, PALM = 0.034;
/** Joints of the fingers along the hand, from the wrist: knuckles, middle joints; and the thumb's root. */
export const KNUCKLE = 0.094, MIDJOINT = 0.137;
export const THUMB = [0.03, 0.028] as const;

/** A pose: indices. `foot`, `hand`: left, the right one FOOT / HAND further on. */
export const P = {
  /** Middle between the hips. */
  x: 0, y: 1, z: 2, yaw: 3, pitch: 4, roll: 5,
  /** Lumbar and thoracic: bent forward, to the left, turned to the left. */
  low: 6, lowS: 7, lowT: 8, high: 9, highS: 10, highT: 11,
  /** Which way the face points, in the frame of the pose (not of the body); pitch + is down. */
  headYaw: 12, headPitch: 13, headRoll: 14,
  /** Ball of the foot: x, height, z; yaw; heel lifted (rad); knee turned out from the foot (rad). */
  foot: 15,
  /**
   * Middle of the grip x, y, z; fingers' direction; out of the palm; how far closed 0..1; elbow points to; `loose` 0..1:
   * holds nothing, so the hand follows its forearm as far as a wrist wants it to; `swivel`: how far the hand may turn on
   * what it holds to suit the forearm, 0..1 round a bar across the palm, 0..-1 on something flat under it.
   */
  hand: 27,
} as const;
export const FOOT = 6, HAND = 15, NP = 57;

/** Someone's build. */
export interface Build {
  /** To the crown, m. */
  height: number;
  /** 0..1 each: stocky, woman's shape. */
  stocky: number; woman: number;
  /** Mass, kg. */
  mass: number;
}
/** Shoulders and hips of a woman are that much narrower and wider. */
const narrow = (b: Build) => 1 - 0.09 * b.woman + 0.03 * b.stocky, wide = (b: Build) => 1 + 0.05 * b.woman;

const len = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const LEN = { thigh: len(REST.hip, REST.knee), shin: len(REST.knee, REST.ankle), upper: UP, fore: FO } as const;

/** Joint positions and angles of the last solve, for the poses' own sums and for the checks (metres of the pose, rad). */
export const at = {
  hip: new Float64Array(6), knee: new Float64Array(6), ankle: new Float64Array(6), toe: new Float64Array(6), ball: new Float64Array(6),
  sho: new Float64Array(6), elbow: new Float64Array(6), wrist: new Float64Array(6), grip: new Float64Array(6),
  belly: new Float64Array(3), chest: new Float64Array(3), neck: new Float64Array(3), head: new Float64Array(3), crown: new Float64Array(3),
  /** Per side: hip and knee bend, ankle (+ toes up), toes, how far the hand is from where it should be (m), elbow bend, wrist, shoulder lifted. */
  hipBend: new Float64Array(2), kneeBend: new Float64Array(2), ankleBend: new Float64Array(2), toeBend: new Float64Array(2), heel: new Float64Array(2), miss: new Float64Array(2), slip: new Float64Array(2), elbowBend: new Float64Array(2), wristBend: new Float64Array(2), twist: new Float64Array(2), raise: new Float64Array(2),
  neckTurn: 0, neckBend: 0,
  com: new Float64Array(3),
};
export const LIMIT = { ankle: (20 * Math.PI) / 180, toe: 1.35, elbow: (145 * Math.PI) / 180, neckYaw: 1.2, neckPitch: 0.95 };

// --- Small sums on 3x3 turns (columns: where x, y, z go), all in place ----------------------------------------
type Num = Float64Array;
const m3 = () => new Float64Array(9);
const mul = (o: Num, a: Num, b: Num) => {
  for (let c = 0; c < 9; c += 3) {
    const x = b[c], y = b[c + 1], z = b[c + 2];
    o[c] = a[0] * x + a[3] * y + a[6] * z;
    o[c + 1] = a[1] * x + a[4] * y + a[7] * z;
    o[c + 2] = a[2] * x + a[5] * y + a[8] * z;
  }
};
/** Turn: roll about z, then pitch about x, then yaw about y. */
const euler = (o: Num, yaw: number, pitch: number, roll: number) => {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll);
  o[0] = cy * cz + sy * sx * sz; o[1] = cx * sz; o[2] = -sy * cz + cy * sx * sz;
  o[3] = -cy * sz + sy * sx * cz; o[4] = cx * cz; o[5] = sy * sz + cy * sx * cz;
  o[6] = sy * cx; o[7] = -sx; o[8] = cy * cx;
};
/** The turn that takes direction d0 with side f0 (unit, square to each other) to d with f. */
const frame = (o: Num, d0: readonly number[], f0: readonly number[], dx: number, dy: number, dz: number, fx: number, fy: number, fz: number) => {
  const hx = dy * fz - dz * fy, hy = dz * fx - dx * fz, hz = dx * fy - dy * fx;
  const h0 = d0[1] * f0[2] - d0[2] * f0[1], h1 = d0[2] * f0[0] - d0[0] * f0[2], h2 = d0[0] * f0[1] - d0[1] * f0[0];
  for (let c = 0; c < 3; c++) {
    const a = d0[c], b = f0[c], e = c === 0 ? h0 : c === 1 ? h1 : h2;
    o[c * 3] = dx * a + fx * b + hx * e;
    o[c * 3 + 1] = dy * a + fy * b + hy * e;
    o[c * 3 + 2] = dz * a + fz * b + hz * e;
  }
};
const qa = new Float64Array(4), qb = new Float64Array(4);
const quat = (q: Num, m: Num) => {
  const t = m[0] + m[4] + m[8];
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    q[3] = s / 4; q[0] = (m[5] - m[7]) / s; q[1] = (m[6] - m[2]) / s; q[2] = (m[1] - m[3]) / s;
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    q[3] = (m[5] - m[7]) / s; q[0] = s / 4; q[1] = (m[3] + m[1]) / s; q[2] = (m[6] + m[2]) / s;
  } else if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    q[3] = (m[6] - m[2]) / s; q[0] = (m[3] + m[1]) / s; q[1] = s / 4; q[2] = (m[7] + m[5]) / s;
  } else {
    const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
    q[3] = (m[1] - m[3]) / s; q[0] = (m[6] + m[2]) / s; q[1] = (m[7] + m[5]) / s; q[2] = s / 4;
  }
};
/** Part `t` of the way from turn a to turn b. */
const half = (o: Num, a: Num, b: Num, t = 0.5) => {
  quat(qa, a);
  quat(qb, b);
  const d = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3], s = d < 0 ? -t : t, r = 1 - t;
  let x = qa[0] * r + qb[0] * s, y = qa[1] * r + qb[1] * s, z = qa[2] * r + qb[2] * s, w = qa[3] * r + qb[3] * s;
  const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  x *= l; y *= l; z *= l; w *= l;
  o[0] = 1 - 2 * (y * y + z * z); o[1] = 2 * (x * y + z * w); o[2] = 2 * (x * z - y * w);
  o[3] = 2 * (x * y - z * w); o[4] = 1 - 2 * (x * x + z * z); o[5] = 2 * (y * z + x * w);
  o[6] = 2 * (x * z + y * w); o[7] = 2 * (y * z - x * w); o[8] = 1 - 2 * (x * x + y * y);
};
/** Turned about the axis (x, y, z), unit, by `a`, after `m`. */
const about = (o: Num, x: number, y: number, z: number, a: number, m: Num) => {
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  T0[0] = t * x * x + c; T0[1] = t * x * y + s * z; T0[2] = t * x * z - s * y;
  T0[3] = t * x * y - s * z; T0[4] = t * y * y + c; T0[5] = t * y * z + s * x;
  T0[6] = t * x * z + s * y; T0[7] = t * y * z - s * x; T0[8] = t * z * z + c;
  mul(o, T0, m);
};
const T0 = m3(), Rp = m3(), Rb = m3(), Rc = m3(), Rn = m3(), Rh = m3(), Rk = m3(), Ra = m3(), Rf = m3(), Rw = m3(), Rx = m3(), Ry = m3();
const V = new Float64Array(3), E = new Float64Array(3);
/** v = m times (x, y, z), added to (ox, oy, oz). */
const go = (v: Num, m: Num, x: number, y: number, z: number, ox: number, oy: number, oz: number, o = 0) => {
  v[o] = m[0] * x + m[3] * y + m[6] * z + ox;
  v[o + 1] = m[1] * x + m[4] * y + m[7] * z + oy;
  v[o + 2] = m[2] * x + m[5] * y + m[8] * z + oz;
};
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** The middle joint of a limb from A to T with parts a and b, bent towards (vx, vy, vz), into E. Too far: straight, and returns by how much. */
function bendAt(ax: number, ay: number, az: number, tx: number, ty: number, tz: number, a: number, b: number, vx: number, vy: number, vz: number) {
  let ux = tx - ax, uy = ty - ay, uz = tz - az;
  const c = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1e-6, most = (a + b) * 0.9995, d = Math.min(c, most);
  ux /= c; uy /= c; uz /= c;
  const k = vx * ux + vy * uy + vz * uz;
  vx -= k * ux; vy -= k * uy; vz -= k * uz;
  const l = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1, co = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), si = Math.sqrt(1 - co * co);
  E[0] = ax + (ux * co + (vx / l) * si) * a;
  E[1] = ay + (uy * co + (vy / l) * si) * a;
  E[2] = az + (uz * co + (vz / l) * si) * a;
  return c - d;
}

/** Shoulder to wrist with the elbow bent by 140 degrees. */
const NEAREST = Math.sqrt(UP * UP + FO * FO + 2 * UP * FO * Math.cos((140 * Math.PI) / 180));
// Where `put` writes: bone matrices of the one being solved, his size.
let OUT: Float32Array = new Float32Array(0), AT = 0, SC = 1;
/** Bone `bone` turned by m with its joint (rx, ry, rz) of the rest pose at (px, py, pz): 3 rows of 4. */
function put(bone: number, m: Num, px: number, py: number, pz: number, rx: number, ry: number, rz: number) {
  const k = AT + bone * 12, s = SC, out = OUT, a = m[0] * s, b = m[1] * s, c = m[2] * s, d = m[3] * s, e = m[4] * s, f = m[5] * s, g = m[6] * s, h = m[7] * s, i = m[8] * s;
  out[k] = a; out[k + 1] = d; out[k + 2] = g; out[k + 3] = px * s - a * rx - d * ry - g * rz;
  out[k + 4] = b; out[k + 5] = e; out[k + 6] = h; out[k + 7] = py * s - b * rx - e * ry - h * rz;
  out[k + 8] = c; out[k + 9] = f; out[k + 10] = i; out[k + 11] = pz * s - c * rx - f * ry - i * rz;
}

/** A wrist on its way past the shoulder goes round it: an elbow folds no further than 140 degrees. Where to, into V. */
function clear(ox: number, oy: number, oz: number, x: number, y: number, z: number) {
  const dx = x - ox, dy = y - oy, dz = z - oz, c = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-3;
  if (c >= NEAREST) return false;
  const k = NEAREST / c;
  V[0] = ox + dx * k; V[1] = oy + dy * k; V[2] = oz + dz * k;
  return true;
}
/** The joint of the toes is this high over the sole. */
export const BALL = 0.012;
const LEGD = [[SA, -CA, 0], [-SA, -CA, 0]], FRONT = [0, 0, 1], ARMD = [[D, -D, 0], [-D, -D, 0]];

/** Works out the bones of `b` in pose `p`, into `out` (12 numbers a bone from `o`: three rows of a 3x4 matrix, for points of the modelled body). */
export function solve(p: ArrayLike<number>, b: Build, out: Float32Array, o = 0) {
  const s = b.height / H0, q = 1 / s, nar = narrow(b), wid = wide(b);
  OUT = out;
  AT = o;
  SC = s;
  // The trunk, from the hips up (in the body's own size).
  const X = p[P.x] * q, Y = p[P.y] * q, Z = p[P.z] * q, R = REST;
  euler(Rp, p[P.yaw], p[P.pitch], p[P.roll]);
  put(B.pelvis, Rp, X, Y, Z, R.pelvis[0], R.pelvis[1], R.pelvis[2]);
  go(at.belly, Rp, 0, R.belly[1] - R.pelvis[1], R.belly[2], X, Y, Z);
  euler(T1, p[P.lowT], p[P.low], -p[P.lowS]);
  mul(Rb, Rp, T1);
  put(B.belly, Rb, at.belly[0], at.belly[1], at.belly[2], R.belly[0], R.belly[1], R.belly[2]);
  go(at.chest, Rb, 0, R.chest[1] - R.belly[1], R.chest[2] - R.belly[2], at.belly[0], at.belly[1], at.belly[2]);
  euler(T1, p[P.highT], p[P.high], -p[P.highS]);
  mul(Rc, Rb, T1);
  put(B.chest, Rc, at.chest[0], at.chest[1], at.chest[2], R.chest[0], R.chest[1], R.chest[2]);
  go(at.neck, Rc, 0, R.neck[1] - R.chest[1], R.neck[2] - R.chest[2], at.chest[0], at.chest[1], at.chest[2]);
  // The head looks where it is told, as far as a neck goes from the chest; the neck itself makes a little under half of it.
  {
    const cy = Math.atan2(Rc[6], Rc[8]), cp = -Math.asin(clamp(Rc[7], -1, 1));
    const ty = clamp(wrap(p[P.headYaw] - cy), -LIMIT.neckYaw, LIMIT.neckYaw), tp = clamp(p[P.headPitch] - cp, -LIMIT.neckPitch, LIMIT.neckPitch);
    at.neckTurn = ty;
    at.neckBend = tp;
    euler(Rh, cy + ty, cp + tp, p[P.headRoll]);
    half(Rn, Rc, Rh, 0.45);
  }
  put(B.neck, Rn, at.neck[0], at.neck[1], at.neck[2], R.neck[0], R.neck[1], R.neck[2]);
  go(at.head, Rn, 0, R.head[1] - R.neck[1], R.head[2] - R.neck[2], at.neck[0], at.neck[1], at.neck[2]);
  put(B.head, Rh, at.head[0], at.head[1], at.head[2], R.head[0], R.head[1], R.head[2]);
  go(at.crown, Rh, 0, H0 + SOLE - R.head[1], 0, at.head[0], at.head[1], at.head[2]);

  for (let i = 0; i < 2; i++) {
    const e = i ? -1 : 1, i3 = i * 3;
    // --- Leg ---
    const f = P.foot + i * FOOT, fy = p[f + 3], sf = Math.sin(fy), cf = Math.cos(fy), bx = p[f] * q, by = p[f + 1] * q + BALL, bz = p[f + 2] * q;
    go(at.hip, Rp, R.hip[0] * wid * e, 0, 0, X, Y, Z, i3);
    const hx = at.hip[i3], hy = at.hip[i3 + 1], hz = at.hip[i3 + 2], out1 = fy + p[f + 5] * e, vx = Math.sin(out1), vz = Math.cos(out1);
    let heel = p[f + 4], ax = 0, ay = 0, az = 0, dors = 0, slip = 0;
    const lx = (R.ankle[0] - R.ball[0]) * e, ly = R.ankle[1] - R.ball[1], lz = R.ankle[2] - R.ball[2];
    for (let it = 0; it < 7; it++) {
      const c = Math.cos(heel), n = Math.sin(heel), y1 = ly * c - lz * n, z1 = ly * n + lz * c;
      ax = bx + lx * cf + z1 * sf; ay = by + y1; az = bz - lx * sf + z1 * cf;
      slip = bendAt(hx, hy, hz, ax, ay, az, LEN.thigh, LEN.shin, vx, 0.12, vz);
      // The shin's lean over the sole; what the ankle does not give, and a leg that is too short, lift the heel.
      const ux = E[0] - ax, uy = E[1] - ay, uz = E[2] - az, fwd = ux * sf + uz * cf;
      dors = Math.atan2(fwd * c - uy * n, uy * c + fwd * n);
      const more = Math.max((dors - LIMIT.ankle) * 0.75, slip > 1e-3 ? 0.03 + slip * 5 : 0);
      if (more < 0.004 || heel >= 1.5) break;
      heel = Math.min(1.5, heel + more);
    }
    const kx = E[0], ky = E[1], kz = E[2];
    if (slip > 0) {
      // (Beyond reach even on tiptoe: the foot comes along rather than the shin growing.)
      const c = Math.hypot(ax - hx, ay - hy, az - hz), w = 1 - slip / c;
      ax = hx + (ax - hx) * w; ay = hy + (ay - hy) * w; az = hz + (az - hz) * w;
    }
    at.knee[i3] = kx; at.knee[i3 + 1] = ky; at.knee[i3 + 2] = kz;
    at.ankle[i3] = ax; at.ankle[i3 + 1] = ay; at.ankle[i3 + 2] = az;
    at.slip[i] = slip * s; at.heel[i] = heel; at.ankleBend[i] = dors;
    // Frames: along the bone, and the way the kneecap faces.
    let dx = (kx - hx) / LEN.thigh, dy = (ky - hy) / LEN.thigh, dz = (kz - hz) / LEN.thigh, gx = (ax - kx) / LEN.shin, gy = (ay - ky) / LEN.shin, gz = (az - kz) / LEN.shin;
    const bent = dx * gx + dy * gy + dz * gz;
    let px = bent * dx - gx, py = bent * dy - gy, pz = bent * dz - gz, pl = Math.sqrt(px * px + py * py + pz * pz);
    if (pl < 0.02) {
      const k = vx * dx + vz * dz;
      px = vx - k * dx; py = -k * dy; pz = vz - k * dz; pl = Math.sqrt(px * px + py * py + pz * pz) || 1;
    }
    px /= pl; py /= pl; pz /= pl;
    frame(Ra, LEGD[i], FRONT, dx, dy, dz, px, py, pz);
    // The shin's own front: square to it, in the plane of the bend.
    const wx = dy * pz - dz * py, wy = dz * px - dx * pz, wz = dx * py - dy * px;
    frame(Rf, LEGD[i], FRONT, gx, gy, gz, wy * gz - wz * gy, wz * gx - wx * gz, wx * gy - wy * gx);
    at.kneeBend[i] = Math.acos(clamp(bent, -1, 1));
    // (How far the thigh is from hanging straight under the pelvis, forwards.)
    at.hipBend[i] = Math.atan2(dx * Rp[6] + dy * Rp[7] + dz * Rp[8], -(dx * Rp[3] + dy * Rp[4] + dz * Rp[5]));
    put(B.thigh + i, Ra, hx, hy, hz, R.hip[0] * e, R.hip[1], R.hip[2]);
    // (The modelled legs are apart: turned back by that first, the hip's half way is what it is when standing.)
    half(Rx, Rp, Ra, 0.5);
    put(B.thighH + i, Rx, hx, hy, hz, R.hip[0] * e, R.hip[1], R.hip[2]);
    put(B.shin + i, Rf, kx, ky, kz, R.knee[0] * e, R.knee[1], R.knee[2]);
    half(Rx, Ra, Rf, 0.5);
    put(B.kneeH + i, Rx, kx, ky, kz, R.knee[0] * e, R.knee[1], R.knee[2]);
    euler(Rx, fy, heel, 0);
    put(B.foot + i, Rx, ax, ay, az, R.ankle[0] * e, R.ankle[1], R.ankle[2]);
    go(at.ball, Rx, -lx, -ly, -lz, ax, ay, az, i3);
    const toe = clamp(heel, 0, LIMIT.toe);
    at.toeBend[i] = toe;
    euler(Ry, fy, heel - toe, 0);
    put(B.toe + i, Ry, at.ball[i3], at.ball[i3 + 1], at.ball[i3 + 2], R.ball[0] * e, R.ball[1], R.ball[2]);
    go(at.toe, Ry, 0, 0, 0.08, at.ball[i3], at.ball[i3 + 1], at.ball[i3 + 2], i3);

    // --- Arm ---
    const h = P.hand + i * HAND, tx = p[h] * q, ty = p[h + 1] * q, tz = p[h + 2] * q;
    // The hand's turn: fingers' direction, and the way the palm faces (square to it).
    let ux = p[h + 3], uy = p[h + 4], uz = p[h + 5], ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    let nx = p[h + 6], ny = p[h + 7], nz = p[h + 8];
    const nk = nx * ux + ny * uy + nz * uz;
    nx -= nk * ux; ny -= nk * uy; nz -= nk * uz;
    ul = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= ul; ny /= ul; nz /= ul;
    let qx = tx - ux * GRIP - nx * PALM, qy = ty - uy * GRIP - ny * PALM, qz = tz - uz * GRIP - nz * PALM;
    // The shoulder blade: up with a raised arm (a third of it, past the first 30 degrees), round the ribs after a far hand.
    go(at.sho, Rc, (R.sho[0] * nar) * e, R.sho[1] - R.chest[1], R.sho[2] - R.chest[2], at.chest[0], at.chest[1], at.chest[2], i3);
    let rx = qx - at.sho[i3], ry = qy - at.sho[i3 + 1], rz = qz - at.sho[i3 + 2];
    const far = Math.sqrt(rx * rx + ry * ry + rz * rz), up = (rx * Rc[3] + ry * Rc[4] + rz * Rc[5]) / far, ahead = (rx * Rc[6] + ry * Rc[7] + rz * Rc[8]) / far, side = ((rx * Rc[0] + ry * Rc[1] + rz * Rc[2]) / far) * e;
    const stretch = clamp((far / (UP + FO) - 0.72) / 0.28, 0, 1.25), lift = clamp((Math.asin(clamp(up, -1, 1)) + 0.75) / 2.1, 0, 1) * 0.42 * stretch, forth = clamp(ahead, -0.5, 1) * 0.42 * stretch - clamp(side - 0.5, 0, 1) * 0.1;
    at.raise[i] = lift;
    euler(T1, -forth * e, 0, lift * e);
    mul(Rk, Rc, T1);
    const cx0 = R.clav[0] * nar * e;
    go(V, Rc, cx0, R.clav[1] - R.chest[1], R.clav[2] - R.chest[2], at.chest[0], at.chest[1], at.chest[2]);
    put(B.clav + i, Rk, V[0], V[1], V[2], cx0 / nar, R.clav[1], R.clav[2]);
    go(at.sho, Rk, R.sho[0] * nar * e - cx0, R.sho[1] - R.clav[1], R.sho[2] - R.clav[2], V[0], V[1], V[2], i3);
    const ox = at.sho[i3], oy = at.sho[i3 + 1], oz = at.sho[i3 + 2];
    const swivel = p[h + 14], loose = p[h + 13];
    if (clear(ox, oy, oz, qx, qy, qz)) { qx = V[0]; qy = V[1]; qz = V[2]; }
    let miss = bendAt(ox, oy, oz, qx, qy, qz, UP, FO, p[h + 10], p[h + 11], p[h + 12]);
    if (swivel > 0.01 || swivel < -0.01) for (let it = 0; it < 2; it++) {
      // The forearm's way without its part along the bar (or out of the flat thing): the hand turns to that.
      const bar = swivel > 0, ex = bar ? uy * nz - uz * ny : nx, ey = bar ? uz * nx - ux * nz : ny, ez = bar ? ux * ny - uy * nx : nz;
      let fx = qx - E[0], fy = qy - E[1], fz = qz - E[2];
      const k = fx * ex + fy * ey + fz * ez;
      fx -= k * ex; fy -= k * ey; fz -= k * ez;
      const l = Math.sqrt(fx * fx + fy * fy + fz * fz), c = l < 0.03 ? 0 : clamp((fx * ux + fy * uy + fz * uz) / l, -1, 1), a = l < 0.03 ? 0 : Math.acos(c), most = 1.9 * Math.abs(swivel), g = Math.min(a, most) / (a || 1) * (it ? 1 : 0.9);
      if (a > 0.02) {
        // (By the angle, so that it cannot fall through the axis.)
        const sg = (uy * fz - uz * fy) * ex + (uz * fx - ux * fz) * ey + (ux * fy - uy * fx) * ez < 0 ? -a * g : a * g, ca = Math.cos(sg), sa = Math.sin(sg);
        let vx = ey * uz - ez * uy, vy = ez * ux - ex * uz, vz = ex * uy - ey * ux;
        ux = ux * ca + vx * sa; uy = uy * ca + vy * sa; uz = uz * ca + vz * sa;
        if (bar) { vx = ey * nz - ez * ny; vy = ez * nx - ex * nz; vz = ex * ny - ey * nx; nx = nx * ca + vx * sa; ny = ny * ca + vy * sa; nz = nz * ca + vz * sa; }
      }
      qx = tx - ux * GRIP - nx * PALM; qy = ty - uy * GRIP - ny * PALM; qz = tz - uz * GRIP - nz * PALM;
      miss = bendAt(ox, oy, oz, qx, qy, qz, UP, FO, p[h + 10], p[h + 11], p[h + 12]);
    }
    if (clear(ox, oy, oz, qx, qy, qz)) { qx = V[0]; qy = V[1]; qz = V[2]; miss = bendAt(ox, oy, oz, qx, qy, qz, UP, FO, p[h + 10], p[h + 11], p[h + 12]); }
    let jx = E[0], jy = E[1], jz = E[2];
    let kx2 = qx, ky2 = qy, kz2 = qz;
    if (miss > 0) {
      const c = Math.hypot(qx - ox, qy - oy, qz - oz), w = 1 - miss / c;
      kx2 = ox + (qx - ox) * w; ky2 = oy + (qy - oy) * w; kz2 = oz + (qz - oz) * w;
    }
    at.elbow[i3] = jx; at.elbow[i3 + 1] = jy; at.elbow[i3 + 2] = jz;
    at.wrist[i3] = kx2; at.wrist[i3 + 1] = ky2; at.wrist[i3 + 2] = kz2;
    at.miss[i] = miss * s;
    let be = 0, w1 = 0, w2 = 0, w3 = 0, tw = 0;
    for (let it = 0; ; it++) {
      dx = (jx - ox) / UP; dy = (jy - oy) / UP; dz = (jz - oz) / UP;
      gx = (kx2 - jx) / FO; gy = (ky2 - jy) / FO; gz = (kz2 - jz) / FO;
      be = dx * gx + dy * gy + dz * gz;
      at.elbowBend[i] = Math.acos(clamp(be, -1, 1));
      px = gx - be * dx; py = gy - be * dy; pz = gz - be * dz;
      pl = Math.sqrt(px * px + py * py + pz * pz);
      if (pl < 0.03) {
        // (Straight: the elbow keeps pointing away from where it was asked to.)
        const vx1 = -p[h + 10], vy1 = -p[h + 11], vz1 = -p[h + 12], k = vx1 * dx + vy1 * dy + vz1 * dz;
        px = vx1 - k * dx; py = vy1 - k * dy; pz = vz1 - k * dz; pl = Math.sqrt(px * px + py * py + pz * pz) || 1;
      }
      px /= pl; py /= pl; pz /= pl;
      frame(Ra, ARMD[i], FRONT, dx, dy, dz, px, py, pz);
      w1 = dy * pz - dz * py; w2 = dz * px - dx * pz; w3 = dx * py - dy * px;
      frame(Rf, ARMD[i], FRONT, gx, gy, gz, w2 * gz - w3 * gy, w3 * gx - w1 * gz, w1 * gy - w2 * gx);
      // How far the hand is turned on the forearm; more than is easy, and the elbow swings out or in for it.
      go(V, Rf, PALMS[i][0], PALMS[i][1], PALMS[i][2], 0, 0, 0);
      const k0 = V[0] * ux + V[1] * uy + V[2] * uz, wx = V[0] - k0 * ux, wy = V[1] - k0 * uy, wz = V[2] - k0 * uz;
      tw = Math.atan2((wy * nz - wz * ny) * ux + (wz * nx - wx * nz) * uy + (wx * ny - wy * nx) * uz, wx * nx + wy * ny + wz * nz);
      if (it || loose > 0.5 || Math.abs(tw) < 1.15) break;
      const c = Math.hypot(kx2 - ox, ky2 - oy, kz2 - oz) || 1, ax1 = (kx2 - ox) / c, ay1 = (ky2 - oy) / c, az1 = (kz2 - oz) / c, d = clamp(tw - Math.sign(tw) * 1.05, -1.25, 1.25) * (1 - loose);
      // (The elbow's own direction from that line, turned about it.)
      let vx1 = jx - ox, vy1 = jy - oy, vz1 = jz - oz;
      const k = vx1 * ax1 + vy1 * ay1 + vz1 * az1;
      vx1 -= k * ax1; vy1 -= k * ay1; vz1 -= k * az1;
      const cd = Math.cos(d), sd = Math.sin(d);
      bendAt(ox, oy, oz, kx2, ky2, kz2, UP, FO, vx1 * cd + (ay1 * vz1 - az1 * vy1) * sd, vy1 * cd + (az1 * vx1 - ax1 * vz1) * sd, vz1 * cd + (ax1 * vy1 - ay1 * vx1) * sd);
      jx = E[0]; jy = E[1]; jz = E[2];
    }
    at.elbow[i3] = jx; at.elbow[i3 + 1] = jy; at.elbow[i3 + 2] = jz;
    {
      // Holding nothing: no further off the forearm than is easy, neither bent nor turned; and never past what a wrist can do.
      const c = clamp(ux * gx + uy * gy + uz * gz, -1, 1), a = Math.acos(c), ease = 1.36 - 0.91 * loose;
      if (a > ease) {
        const k = ease / a, sn = Math.sin(a), w0 = Math.sin(a * k) / (sn || 1), w1 = Math.sin(a * (1 - k)) / (sn || 1);
        if (sn > 0.02) { ux = ux * w0 + gx * w1; uy = uy * w0 + gy * w1; uz = uz * w0 + gz * w1; }
        else { ux = gx; uy = gy; uz = gz; }
      }
      go(V, Rf, PALMS[i][0], PALMS[i][1], PALMS[i][2], 0, 0, 0);
      const k0 = V[0] * ux + V[1] * uy + V[2] * uz, k1 = nx * ux + ny * uy + nz * uz;
      V[0] -= k0 * ux; V[1] -= k0 * uy; V[2] -= k0 * uz;
      nx -= k1 * ux; ny -= k1 * uy; nz -= k1 * uz;
      const l0 = Math.sqrt(V[0] * V[0] + V[1] * V[1] + V[2] * V[2]) || 1, l1 = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      V[0] /= l0; V[1] /= l0; V[2] /= l0; nx /= l1; ny /= l1; nz /= l1;
      const cx = V[1] * nz - V[2] * ny, cy = V[2] * nx - V[0] * nz, cz = V[0] * ny - V[1] * nx;
      tw = Math.atan2(cx * ux + cy * uy + cz * uz, V[0] * nx + V[1] * ny + V[2] * nz);
      const most = 1.6 - 0.45 * loose;
      if (Math.abs(tw) > most) {
        const b2 = Math.sign(tw) * most, cb = Math.cos(b2), sb = Math.sin(b2), wx1 = uy * V[2] - uz * V[1], wy1 = uz * V[0] - ux * V[2], wz1 = ux * V[1] - uy * V[0];
        nx = V[0] * cb + wx1 * sb; ny = V[1] * cb + wy1 * sb; nz = V[2] * cb + wz1 * sb;
      }
    }
    // The modelled hand points down the arm, palm to the thigh.
    frame(Rw, ARMD[i], PALMS[i], ux, uy, uz, nx, ny, nz);
    put(B.arm + i, Ra, ox, oy, oz, R.sho[0] * e, R.sho[1], R.sho[2]);
    half(Rx, Rk, Ra, 0.5);
    put(B.armH + i, Rx, ox, oy, oz, R.sho[0] * e, R.sho[1], R.sho[2]);
    put(B.fore + i, Rf, jx, jy, jz, R.elbow[0] * e, R.elbow[1], R.elbow[2]);
    half(Rx, Ra, Rf, 0.5);
    put(B.elbowH + i, Rx, jx, jy, jz, R.elbow[0] * e, R.elbow[1], R.elbow[2]);
    // The forearm's lower end turns with the hand (two bones over each other), but does not bend with it.
    {
      go(V, Rw, PALMS[i][0], PALMS[i][1], PALMS[i][2], 0, 0, 0);
      const k = V[0] * gx + V[1] * gy + V[2] * gz;
      V[0] -= k * gx; V[1] -= k * gy; V[2] -= k * gz;
      const l = Math.sqrt(V[0] * V[0] + V[1] * V[1] + V[2] * V[2]) || 1;
      frame(Ry, ARMD[i], PALMS[i], gx, gy, gz, V[0] / l, V[1] / l, V[2] / l);
      go(E, Rf, PALMS[i][0], PALMS[i][1], PALMS[i][2], 0, 0, 0);
      at.twist[i] = Math.acos(clamp((E[0] * V[0] + E[1] * V[1] + E[2] * V[2]) / l, -1, 1));
      half(Rx, Rf, Ry, 0.72);
    }
    put(B.wrist + i, Rx, kx2, ky2, kz2, R.wrist[0] * e, R.wrist[1], R.wrist[2]);
    at.wristBend[i] = Math.acos(clamp(ux * gx + uy * gy + uz * gz, -1, 1));
    put(B.hand + i, Rw, kx2, ky2, kz2, R.wrist[0] * e, R.wrist[1], R.wrist[2]);
    at.grip[i3] = (kx2 + ux * GRIP + nx * PALM) * s; at.grip[i3 + 1] = (ky2 + uy * GRIP + ny * PALM) * s; at.grip[i3 + 2] = (kz2 + uz * GRIP + nz * PALM) * s;
    // Fingers close towards the palm about the line across the hand; the thumb comes round from the side.
    const curl = clamp(p[h + 9], 0, 1), ex = uy * nz - uz * ny, ey = uz * nx - ux * nz, ez = ux * ny - uy * nx;
    about(Rx, ex, ey, ez, 0.12 + curl * 1.15, Rw);
    const f1x = kx2 + ux * KNUCKLE, f1y = ky2 + uy * KNUCKLE, f1z = kz2 + uz * KNUCKLE, a0 = ARMD[i];
    put(B.fingers + i, Rx, f1x, f1y, f1z, R.wrist[0] * e + a0[0] * KNUCKLE, R.wrist[1] + a0[1] * KNUCKLE, R.wrist[2]);
    go(V, Rx, a0[0] * (MIDJOINT - KNUCKLE), a0[1] * (MIDJOINT - KNUCKLE), 0, f1x, f1y, f1z);
    about(Ry, ex, ey, ez, 0.12 + curl * 1.35, Rx);
    put(B.tips + i, Ry, V[0], V[1], V[2], R.wrist[0] * e + a0[0] * MIDJOINT, R.wrist[1] + a0[1] * MIDJOINT, R.wrist[2]);
    // (Its root is on the front edge of the hand as it hangs: +z.)
    go(V, Rw, a0[0] * THUMB[0], a0[1] * THUMB[0], THUMB[1], kx2, ky2, kz2);
    about(Rx, ux, uy, uz, e * curl * 0.75, Rw);
    about(Rx, ex, ey, ez, curl * 0.35, Rx);
    put(B.thumb + i, Rx, V[0], V[1], V[2], R.wrist[0] * e + a0[0] * THUMB[0], R.wrist[1] + a0[1] * THUMB[0], R.wrist[2] + THUMB[1]);
  }
  if (s !== 1) for (const a of SCALED) for (let i = 0; i < a.length; i++) a[i] *= s;
}
const T1 = m3();
const SCALED = [at.hip, at.knee, at.ankle, at.toe, at.ball, at.sho, at.elbow, at.wrist, at.belly, at.chest, at.neck, at.head, at.crown];
/** Out of the palms of the modelled body: towards the thighs, square to the arm. */
const PALMS = [[-D, -D, 0], [D, -D, 0]];

/** Shares of the body's mass and where along each part its middle is (de Leva 1996): head and neck, trunk, then per side upper arm, forearm, hand, thigh, shin, foot. */
export const MASS = { head: 0.0694, trunk: 0.4346, upper: 0.0271, fore: 0.0162, hand: 0.0061, thigh: 0.1416, shin: 0.0433, foot: 0.0137 } as const;
/** Where the weight of the body posed last is, with `load` kg held at (lx, ly, lz), into at.com. */
export function centre(b: Build, load = 0, lx = 0, ly = 0, lz = 0) {
  const c = at.com;
  let sum = 0;
  c.fill(0);
  const add = (w: number, a: Num, i: number, d: Num, j: number, t: number) => {
    for (let k = 0; k < 3; k++) c[k] += w * (a[i + k] * (1 - t) + d[j + k] * t);
    sum += w;
  };
  add(MASS.head, at.neck, 0, at.crown, 0, 0.55);
  // The trunk's two halves either side of the bend.
  add(MASS.trunk * 0.5, at.belly, 0, at.chest, 0, 0.1);
  add(MASS.trunk * 0.5, at.chest, 0, at.neck, 0, 0.5);
  for (const i of [0, 3]) {
    add(MASS.upper, at.sho, i, at.elbow, i, 0.577);
    add(MASS.fore, at.elbow, i, at.wrist, i, 0.457);
    add(MASS.hand, at.wrist, i, at.wrist, i, 0);
    add(MASS.thigh, at.hip, i, at.knee, i, 0.41);
    add(MASS.shin, at.knee, i, at.ankle, i, 0.446);
    add(MASS.foot, at.ankle, i, at.toe, i, 0.45);
  }
  if (load) {
    const w = load / b.mass;
    c[0] += lx * w; c[1] += ly * w; c[2] += lz * w;
    sum += w;
  }
  c[0] /= sum; c[1] /= sum; c[2] /= sum;
  return c;
}

/** Someone standing at ease at (x, z) facing `yaw`, arms hanging, into p. */
export function stand(p: Float32Array | Float64Array, b: Build, x: number, z: number, yaw: number) {
  const s = b.height / H0, c = Math.cos(yaw), n = Math.sin(yaw);
  p.fill(0);
  p[P.x] = x; p[P.y] = (REST.hip[1] - 0.004) * s; p[P.z] = z; p[P.yaw] = p[P.headYaw] = yaw;
  p[P.low] = 0.02; p[P.high] = 0.03; p[P.headPitch] = 0.05;
  for (let i = 0; i < 2; i++) {
    const e = i ? -1 : 1, f = P.foot + i * FOOT, h = P.hand + i * HAND, fx = 0.105 * e * s, fz = 0.09 * s;
    p[f] = x + fx * c + fz * n; p[f + 2] = z - fx * n + fz * c; p[f + 3] = yaw + 0.16 * e;
    const X = 0.25 * e * s, Yh = 0.79 * s, Zh = 0.06 * s;
    p[h] = x + X * c + Zh * n; p[h + 1] = Yh; p[h + 2] = z - X * n + Zh * c;
    p[h + 3] = 0.25 * n; p[h + 4] = -1; p[h + 5] = 0.25 * c;
    p[h + 6] = -e * c; p[h + 7] = 0; p[h + 8] = e * n;
    p[h + 9] = 0.35;
    p[h + 10] = 0.45 * e * c - n; p[h + 11] = -0.1; p[h + 12] = -0.45 * e * n - c;
  }
}
