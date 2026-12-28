/**
 * The shapes of the pit crew, in the pose of src/circuit/scenery/crew/skeleton.ts (metres; +x their left, +z ahead):
 * one-piece overalls over a body with the muscles that show through them, gloves with fingers, boots, helmets. All as
 * distance functions, so that a stocky man and a woman are the same shapes with other numbers and share one mesh.
 */
import { B, KNUCKLE, MIDJOINT, REST, SOLE, THUMB } from '../../../src/circuit/scenery/crew/skeleton.ts';
import { clamp, noise, ramp } from '../geom.ts';
import { ball, block, curve, cut, join, loft, rod, type Sdf, type V3 } from '../sdf.ts';

export interface Fig { stocky: number; woman: number }
export const LEAN: Fig = { stocky: 0, woman: 0 }, STOCKY: Fig = { stocky: 1, woman: 0 }, WOMAN: Fig = { stocky: 0, woman: 1 };
const D = Math.SQRT1_2, S = REST.sho, HIP = REST.hip, KNEE = REST.knee, ANK = REST.ankle;
export const LEGL = Math.hypot(ANK[0] - HIP[0], ANK[1] - HIP[1]), LX = (ANK[0] - HIP[0]) / LEGL, LY = (ANK[1] - HIP[1]) / LEGL;
/** Sole of the boots as modelled (legs apart: a little above 0). */
export const GROUND = REST.ball[1] - 0.012;
export const BELT = [1.028, 1.072] as const;

/** Arm's own coordinates: along from the shoulder, across (+ outwards and up), ahead. */
export const armAt = (x: number, y: number, z: number): V3 => [(x - S[0]) * D - (y - S[1]) * D, (x - S[0]) * D + (y - S[1]) * D, z - S[2]];
/** Leg's: down from the hip, across (+ outwards), ahead. */
export const legAt = (x: number, y: number, z: number): V3 => [(x - HIP[0]) * LX + (y - HIP[1]) * LY, -(x - HIP[0]) * LY + (y - HIP[1]) * LX, z];

// [along, half width across, half depth, ahead by] of the sleeve, the trouser leg.
const SLEEVE = [[-0.06, 0.05, 0.058, 0], [0.03, 0.057, 0.066, 0], [0.12, 0.057, 0.065, 0.003], [0.2, 0.053, 0.058, 0.002], [0.28, 0.048, 0.05, 0], [0.32, 0.0475, 0.05, -0.002], [0.375, 0.049, 0.05, 0.002], [0.44, 0.045, 0.044, 0.002], [0.5, 0.041, 0.0375, 0], [0.535, 0.043, 0.038, 0], [0.555, 0.037, 0.032, 0], [0.585, 0.035, 0.029, 0]];
const TROUSER = [[-0.02, 0.076, 0.098, -0.002], [0.06, 0.083, 0.101, -0.002], [0.14, 0.086, 0.099, 0.002], [0.24, 0.079, 0.089, 0.004], [0.34, 0.071, 0.077, 0.005], [0.42, 0.066, 0.071, 0.006], [0.48, 0.064, 0.067, -0.002], [0.55, 0.066, 0.071, -0.012], [0.63, 0.061, 0.065, -0.011], [0.71, 0.056, 0.059, -0.007], [0.76, 0.061, 0.064, -0.004], [0.795, 0.058, 0.062, -0.002], [0.82, 0.062, 0.067, 0.002]];
export const HEM = 0.815;
/** The trunk: [y, half width, ahead, behind, middle]. */
const TRUNK = [[0.86, 0.13, 0.085, 0.1, -0.004], [0.9, 0.158, 0.1, 0.118, -0.004], [0.95, 0.17, 0.104, 0.126, -0.006], [1.0, 0.161, 0.101, 0.115, -0.006], [1.05, 0.146, 0.096, 0.1, -0.006], [1.085, 0.153, 0.106, 0.106, -0.008], [1.15, 0.16, 0.112, 0.11, -0.01], [1.23, 0.169, 0.121, 0.117, -0.012], [1.31, 0.178, 0.127, 0.124, -0.014], [1.37, 0.176, 0.12, 0.124, -0.018], [1.41, 0.156, 0.102, 0.113, -0.022], [1.44, 0.122, 0.084, 0.096, -0.026], [1.475, 0.08, 0.067, 0.077, -0.024], [1.52, 0.066, 0.06, 0.066, -0.016]];
const row = (t: number[][], f: Fig, w: (y: number) => [number, number, number][]) => t.map((r) => { const o = [...r]; w(r[0]).forEach(([, s, m], i) => { o[i + 1] += s * f.stocky + m * f.woman; }); return o; });
const bump = (y: number, c: number, r: number) => Math.exp(-(((y - c) / r) ** 2));

export function figure(f: Fig) {
  const trunk = row(TRUNK, f, (y) => {
    const b = bump(y, 1.09, 0.12), h = bump(y, 0.93, 0.08), c = bump(y, 1.31, 0.1), w = bump(y, 1.1, 0.07);
    return [[0, 0.028 * b + 0.012 * h + 0.01 * c, -0.013 * w + 0.01 * h - 0.012 * c], [0, 0.05 * b + 0.01 * h + 0.012 * c, -0.012 * w + 0.006 * c], [0, 0.016 * b + 0.012 * h + 0.01 * c, -0.01 * w + 0.008 * h - 0.012 * c]];
  });
  const sleeve = SLEEVE.map(([a, x, z, o]) => { const g = 0.008 * f.stocky * ramp(a, 0.6, 0.4) - 0.007 * f.woman * ramp(a, 0.6, 0.4); return [a, x + g, z + g, o]; });
  const leg = TROUSER.map(([a, x, z, o]) => { const g = (0.012 * f.stocky + 0.004 * f.woman) * ramp(a, 0.7, 0.1) - 0.004 * f.woman * ramp(a, 0.3, 0.5); return [a, x + g, z + g, o]; });
  const limb = (t: number[][], a: number, c: number, z: number) => {
    const rx = curve(t, a, 1), rz = curve(t, a, 2), q = z - curve(t, a, 3), k = Math.hypot(c / rx, q / rz);
    return (k - 1) * Math.min(rx, rz);
  };
  const arm: Sdf = (x, y, z) => { const [a, c, b] = armAt(x, y, z); return Math.max(join(cut(limb(sleeve, a, c, b), a + 0.012, 0.03), ball(x, y, z, [S[0] - 0.006, S[1] - 0.02, S[2]], [0.052, 0.05, 0.062]), 0.02), a - 0.585); };
  const trouser: Sdf = (x, y, z) => { const [a, c, b] = legAt(x, y, z); return Math.max(limb(leg, a, c, b), -a - 0.03, a - HEM); };
  const torso: Sdf = (x, y, z) => {
    let d = Math.max(loft(x, y, z, trunk, 2.45), 0.87 - y, y - 1.5);
    // Seat, chest, shoulder blades: what lies under the cloth pushes it out.
    d = join(d, ball(x, y, z, [0.074, 0.905, -0.066 - 0.004 * f.woman], [0.078 + 0.008 * f.stocky, 0.085, 0.07 + 0.006 * f.woman + 0.008 * f.stocky]), 0.05);
    d = join(d, ball(x, y, z, [0.076, 1.335 - 0.02 * f.woman, 0.05 + 0.012 * f.woman], [0.078, 0.066, 0.06 + 0.012 * f.woman]), f.woman > 0.5 ? 0.035 : 0.05);
    d = join(d, ball(x, y, z, [0.085, 1.34, -0.085], [0.066, 0.09, 0.045]), 0.05);
    // The slope from neck to shoulder.
    d = join(d, rod(x, y, z, [0.03, 1.462, -0.03], [0.165, 1.412, -0.014], 0.042, 0.042), 0.035);
    return d;
  };
  const collar: Sdf = (x, y, z) => { const t = (y - 1.47) / 0.05, r = 0.069 - 0.006 * clamp(t) + 0.005 * f.stocky - 0.006 * f.woman, zc = -0.018 + 0.006 * t; return Math.max(Math.hypot(x, (z - zc) * 0.96) - r, 1.45 - y, y - 1.522 + 0.012 * ramp(z, 0, 0.06)); };
  /** All of the overalls. */
  const suit: Sdf = (X, y, z) => {
    const x = Math.abs(X);
    let d = torso(x, y, z);
    const a = arm(x, y, z), l = trouser(x, y, z);
    d = join(d, a, 0.045);
    d = join(d, l, 0.05);
    // Under the arm and between the legs the cloth hangs a little.
    d = join(d, ball(x, y, z, [0.175, 1.315, -0.012], [0.03, 0.06, 0.05]), 0.05);
    if (x < 0.06) d = join(d, ball(x, y, z, [0, 0.872, 0.0], [0.04, 0.03, 0.06]), 0.05);
    d = join(d, collar(x, y, z), 0.008);
    // The belt, sewn on; the cloth blouses over it.
    const belt = Math.max(loft(x, y, z, trunk, 2.45) - 0.004, BELT[0] - y, y - BELT[1]);
    d = Math.min(d, belt);
    // Knee pads.
    const [la, lc, lb] = legAt(x, y, z);
    d = join(d, Math.max(ball(la, lc, lb, [0.425, 0.002, 0.03], [0.085, 0.055, 0.05])), 0.012);
    // Cuffs.
    const [aa, ac, ab] = armAt(x, y, z);
    d = Math.min(d, Math.max(Math.hypot(ac / 1.1, ab) - 0.0325, 0.545 - aa, aa - 0.592));
    return d;
  };
  return { suit, torso, arm, trouser };
}

// --- Gloves -------------------------------------------------------------------------------------------------------
/** The hand's own coordinates: along from the wrist, out of the palm, towards the thumb. */
export const handAt = (x: number, y: number, z: number): V3 => [(x - REST.wrist[0]) * D - (y - REST.wrist[1]) * D, -(x - REST.wrist[0]) * D - (y - REST.wrist[1]) * D, z - REST.wrist[2]];
const FINGERS: [t: number, l: number, r: number][] = [[0.031, 0.076, 0.0102], [0.0105, 0.084, 0.0106], [-0.0105, 0.079, 0.0102], [-0.03, 0.06, 0.0092]];
export const glove: Sdf = (x, y, z) => {
  const [a, n, t] = handAt(x, y, z);
  let d = block(a, n, t, [0.05, 0, -0.001], [0.05, 0.0155, 0.0415 - 0.006 * ramp(a, 0.05, 0)], 0.015);
  // Ball of the thumb, and the back of the hand's pad.
  d = join(d, ball(a, n, t, [0.036, 0.009, 0.024], [0.032, 0.015, 0.02]), 0.014);
  d = join(d, ball(a, n, t, [0.06, -0.012, 0], [0.034, 0.009, 0.034]), 0.008);
  d = join(d, rod(a, n, t, [-0.028, 0, 0], [0.02, 0, 0], 0.031, 0.026), 0.02);
  let f = Infinity;
  for (const [ft, l, r] of FINGERS) f = Math.min(f, rod(a, n, t, [KNUCKLE - 0.012, -0.001, ft * 0.98], [KNUCKLE + l, 0.003, ft * 1.12], r + 0.0012, r - 0.0012));
  d = join(d, f, 0.007);
  const th = join(rod(a, n, t, [THUMB[0], 0.004, THUMB[1]], [THUMB[0] + 0.034, 0.012, THUMB[1] + 0.03], 0.0135, 0.0125), rod(a, n, t, [THUMB[0] + 0.034, 0.012, THUMB[1] + 0.03], [THUMB[0] + 0.064, 0.016, THUMB[1] + 0.038], 0.0125, 0.0098), 0.006);
  return join(d, th, 0.01);
};
export function gloveBones(x: number, y: number, z: number): [number, number][] {
  const [a, n, t] = handAt(x, y, z);
  const th = ramp(rod(a, n, t, [THUMB[0] + 0.006, 0.006, THUMB[1] + 0.006], [THUMB[0] + 0.064, 0.016, THUMB[1] + 0.038], 0.013), 0.007, -0.002) * ramp(t, 0.026, 0.042);
  if (th > 0.02) return [[B.thumb, th], [B.hand, 1 - th]];
  const w = ramp(a, 0.02, -0.02), f = ramp(a, KNUCKLE - 0.012, KNUCKLE + 0.012), g = ramp(a, MIDJOINT - 0.01, MIDJOINT + 0.01);
  return [[B.wrist, w], [B.hand, (1 - w) * (1 - f)], [B.fingers, f * (1 - g)], [B.tips, g]];
}

// --- Boots --------------------------------------------------------------------------------------------------------
const BX = REST.ankle[0];
export const bootAt = (x: number, y: number, z: number): V3 => [x - BX - 0.012 * ramp(z, 0, 0.18), y - GROUND, z];
const UPPER = [[-0.078, 0.022, 0.02, 0.05, 0.05], [-0.065, 0.033, 0.045, 0.05, 0.05], [-0.03, 0.038, 0.07, 0.05, 0.055], [0.02, 0.0395, 0.07, 0.05, 0.05], [0.06, 0.042, 0.048, 0.04, 0.045], [0.1, 0.0475, 0.032, 0.035, 0.04], [0.14, 0.05, 0.024, 0.035, 0.037], [0.175, 0.045, 0.02, 0.03, 0.034], [0.2, 0.034, 0.015, 0.026, 0.031], [0.212, 0.018, 0.008, 0.02, 0.028]];
export const boot: Sdf = (x, y, z) => {
  const [a, h, b] = bootAt(x, y, z), w = curve(UPPER, b, 1), top = curve(UPPER, b, 2), mid = curve(UPPER, b, 4), q = h - mid;
  let d = (Math.hypot(Math.abs(a / w) ** 1.25, Math.abs(q / (q > 0 ? top : 0.05)) ** 1.25) ** 0.8 - 1) * Math.min(w, top, 0.03);
  d = Math.max(d, -0.078 - b, b - 0.212, 0.008 - h);
  // Shaft, up into the trouser leg.
  d = join(d, Math.max(Math.hypot(a, (b + 0.004) * 0.86) - 0.043, 0.06 - h, h - 0.175), 0.02);
  // The sole, a rim wider than the upper.
  return d;
};
export const sole: Sdf = (x, y, z) => {
  const [a, h, b] = bootAt(x, y, z), w = curve(UPPER, b, 1);
  return Math.max((Math.abs(a / (w + 0.0045)) - 1) * w, -0.084 - b, b - 0.217, h - SOLE - 0.006 * ramp(b, 0.14, 0.21), -h + 0.007 * ramp(b, 0.15, 0.215));
};
export function bootBones(x: number, y: number, z: number): [number, number][] {
  const [, h] = bootAt(x, y, z), t = ramp(z, REST.ball[2] - 0.02, REST.ball[2] + 0.022), s = ramp(h, 0.085, 0.14);
  return [[B.toe, t], [B.foot, (1 - t) * (1 - s)], [B.shin, (1 - t) * s]];
}

// --- Heads --------------------------------------------------------------------------------------------------------
/** Closed helmet of human size: 0.245 m wide, 0.3 long; the skull inside it 0.15 by 0.19. */
const SHELL = [[1.49, 0.07, 0.1, 0.075, 0.012], [1.512, 0.094, 0.136, 0.1, 0.012], [1.55, 0.109, 0.147, 0.124, 0.01], [1.6, 0.1195, 0.147, 0.142, 0.008], [1.65, 0.1225, 0.142, 0.15, 0.006], [1.7, 0.1165, 0.13, 0.144, 0.004], [1.74, 0.099, 0.108, 0.121, 0], [1.768, 0.071, 0.077, 0.087, -0.003], [1.785, 0.036, 0.038, 0.043, -0.005], [1.791, 0.006, 0.006, 0.008, -0.006]];
const shellLoft: Sdf = (x, y, z) => Math.max(loft(x, y, z, SHELL, 2.15), 1.492 - y, y - 1.7905);
/** Which way a point of the helmet faces round it (0 ahead), rad. */
export const round = (x: number, z: number) => Math.atan2(Math.abs(x), z - 0.006);
/** + inside the visor's opening, m. */
export const visor = (x: number, y: number, z: number) => { const a = round(x, z), lift = 0.012 * (a / 1.3) ** 2; return Math.min(0.035 - Math.abs(y - 1.638 - lift) * (1 + 0.1 * a), (1.32 - a) * 0.12) ; };
/** (The visor and the vents are paint and gloss: bake-crew.ts lays its grid along the visor's edges.) */
export const helmet: Sdf = (X, y, z) => {
  const x = Math.abs(X), r = round(x, z);
  // A soft lip at the back, the chin a little forward.
  return shellLoft(x, y, z) - 0.009 * bump(y, 1.702 - 0.02 * ramp(r, 3.1, 2.3), 0.02) * ramp(r, 2.1, 2.8) - 0.004 * bump(y, 1.55, 0.022) * ramp(r, 0.7, 0.2);
};
/** Upper and lower edge of the visor, going round (r rad from ahead), and where it ends at the sides. */
export const VISOR_END = 1.27;
export const visorEdge = (r: number): [number, number] => { const q = Math.min(r, VISOR_END), m = 1.638 + 0.012 * (q / 1.3) ** 2, h = 0.035 / (1 + 0.1 * q); return [m + h, m - h]; };
/** Fireproof hood under the helmets: neck, and round the face. */
export const hood: Sdf = (X, y, z) => {
  const x = Math.abs(X);
  let d = rod(x, y, z, [0, 1.46, -0.026], [0, 1.58, -0.004], 0.062, 0.062);
  d = join(d, ball(x, y, z, [0, 1.632, 0.004], [0.087, 0.118, 0.106]), 0.03);
  return cut(d, Math.max(Math.hypot(x / 0.056, (y - 1.612) / 0.056) * 0.05 - 0.05, 0.04 - z), 0.006);
};
export const neckHood: Sdf = (x, y, z) => Math.max(rod(x, y, z, [0, 1.44, -0.028], [0, 1.585, -0.004], 0.0625, 0.062), y - 1.565);
export const headset: Sdf = (X, y, z) => {
  const x = Math.abs(X);
  let d = ball(x, y, z, [0.092, 1.617, 0.0], [0.024, 0.041, 0.034]);
  d = join(d, Math.max(Math.abs(Math.hypot(x * 0.99, (y - 1.617) * 0.7) - 0.0935) - 0.0045, Math.abs(z + 0.002) - 0.011, 1.62 - y), 0.006);
  if (X > 0) d = Math.min(d, rod(X, y, z, [0.1, 1.6, 0.02], [0.062, 1.558, 0.105], 0.0035), ball(X, y, z, [0.055, 1.556, 0.112], [0.013, 0.008, 0.009]));
  return d;
};
export const cap: Sdf = (X, y, z) => {
  const x = Math.abs(X), h = y - 1.672 - 0.012 * ramp(z, 0, -0.08);
  let d = Math.max(ball(x, y, z, [0, 1.672, -0.004], [0.0905, 0.092, 0.11]), -h);
  d = cut(d, ball(x, y, z, [0, 1.662, -0.004], [0.084, 0.09, 0.103]), 0.002);
  return d;
};
export const brim: Sdf = (X, y, z) => {
  const x = Math.abs(X), f = z - 0.088;
  return Math.max(Math.abs(y - 1.678 + 1.6 * x * x + 0.18 * Math.max(0, f)) - 0.0035, Math.hypot(x / 0.074, f / 0.088) * 0.07 - 0.07, -f - 0.01);
};
/** Goggles pushed on over the open helmet's opening. */
export const goggles: Sdf = (X, y, z) => {
  const x = Math.abs(X);
  return Math.max(block(x, y, z, [0, 1.628, 0.085 - 2.4 * x * x], [0.071, 0.029, 0.022], 0.018), -block(x, y, z, [0, 1.6, 0.06], [0.014, 0.022, 0.06], 0.01));
};

// --- What moves the overalls --------------------------------------------------------------------------------------
type Key = [at: number, bone: number];
const chain = (t: Key[], v: number): [number, number][] => {
  if (v <= t[0][0]) return [[t[0][1], 1]];
  for (let k = 1; k < t.length; k++) if (v <= t[k][0]) { const u = ramp(v, t[k - 1][0], t[k][0]) * 0.6 + 0.4 * clamp((v - t[k - 1][0]) / (t[k][0] - t[k - 1][0])); return [[t[k - 1][1], 1 - u], [t[k][1], u]]; }
  return [[t[t.length - 1][1], 1]];
};
const THIGH_L = Math.hypot(KNEE[0] - HIP[0], KNEE[1] - HIP[1]);
/** Bones of a point of the overalls and how much of each. Left ones only for x > 0; the caller turns them over. */
export function suitBones(X: number, y: number, z: number): [number, number][] {
  const s = X >= 0 ? 0 : 1, x = Math.abs(X), w = new Map<number, number>(), add = (b: number, v: number) => { if (v > 1e-4) w.set(b, (w.get(b) ?? 0) + v); };
  const [a, c] = armAt(x, y, z), [l] = legAt(x, y, z);
  // Arm: only what is round its axis, not the flank below it.
  const inArm = y > 0.8 ? ramp(a, -0.075, 0.045) * ramp(-c, 0.125, 0.07) : 0;
  if (inArm > 0) for (const [b, v] of chain([[-0.03, B.clav], [0.03, B.armH], [0.12, B.arm], [0.265, B.arm], [0.32, B.elbowH], [0.38, B.fore], [0.46, B.fore], [0.55, B.wrist]], a)) add(b + s, v * inArm);
  const rest = 1 - inArm;
  if (rest > 0) {
    // Leg against trunk: the fold of the groin in front, under the seat behind.
    const inLeg = ramp(y - 0.02 * ramp(z, 0.04, -0.06), 1.005, 0.89);
    const spine = chain([[0.985, B.pelvis], [1.085, B.belly], [1.15, B.belly], [1.25, B.chest]], y), blade = ramp(x, 0.03, 0.15) * ramp(y, 1.24, 1.42) * 0.75, nk = ramp(y, 1.5, 1.54) * 0.3;
    for (const [b, v] of spine) { const q = rest * (1 - inLeg) * v; add(b, q * (1 - blade) * (1 - nk)); add(B.clav + s, q * blade * (1 - nk)); add(B.neck, q * nk); }
    if (inLeg > 0) {
      // Between the legs both pull on it.
      const mine = 0.5 + 0.5 * ramp(x, 0, 0.035 + 0.02 * ramp(y, 0.86, 0.94));
      for (const [b, v] of chain([[0.0, B.thighH], [0.11, B.thigh], [THIGH_L - 0.068, B.thigh], [THIGH_L, B.kneeH], [THIGH_L + 0.075, B.shin]], l)) { add(b + s, rest * inLeg * v * mine); add(b + 1 - s, rest * inLeg * v * (1 - mine)); }
    }
  }
  return [...w];
}

// --- Folds, seams, colours ----------------------------------------------------------------------------------------
/** A fold's profile: round on top, sharp in the valley; -0.5..0.5. */
const fold = (p: number) => Math.abs(Math.sin(p)) ** 0.75 - 0.62;
const n3 = (x: number, y: number, z: number, k: number) => noise(x * k, y * k, z * k);
/** How far the cloth stands out from its smooth shape (m) at a point: `bent` 0 as it hangs, 1 with the joints bent hard. */
export function crease(X: number, y: number, z: number, bent: number, seams = true) {
  const x = Math.abs(X), [a, c, b] = armAt(x, y, z), [l, lc, lb] = legAt(x, y, z);
  let h = 0;
  const arm = ramp(a, 0.0, 0.05) * ramp(-c, 0.12, 0.08) * ramp(y, 0.85, 0.95), leg = ramp(l, 0.03, 0.1) * (1 - arm), body = (1 - arm) * (1 - leg);
  const wob = n3(X, y, z, 9), wob2 = n3(X + 7, y, z, 21);
  h += 0.0012 * n3(X, y, z, 26) + 0.0022 * wob;
  if (arm > 0) {
    // Elbow: folds meet on the inside of the bend and run out round it; round the sleeve above and below, slack twisted a little.
    const inside = 0.5 + 0.5 * (b / Math.hypot(c, b)), d = a - 0.32, fan = d / (0.011 + 0.017 * (1 - inside)) + wob * 1.6;
    h += arm * (0.0026 + 0.0052 * bent) * fold(fan * 1.55) * Math.exp(-((d / (0.05 + 0.035 * bent)) ** 2)) * (0.25 + 0.75 * inside);
    h += arm * 0.0026 * (1 - 0.5 * bent) * fold(a * 38 + Math.atan2(c, b) * 1.3 + wob * 3.4) * ramp(a, 0.04, 0.12) * ramp(a, 0.5, 0.4) * (0.4 + 0.6 * ramp(wob2, -0.3, 0.4));
    h += arm * 0.0034 * fold(a * 175 + wob * 2.4) * bump(a, 0.52, 0.026);
  }
  if (leg > 0) {
    const behind = 0.5 - 0.5 * (lb / Math.hypot(lc, lb)), d = l - THIGH_L, fan = d / (0.014 + 0.022 * (1 - behind)) + wob * 1.7;
    h += leg * (0.0026 + 0.0075 * bent) * fold(fan * 1.5) * Math.exp(-((d / (0.07 + 0.05 * bent)) ** 2)) * (0.12 + 0.88 * behind);
    // Long folds hanging off the knee and the seat; a stack over the boot.
    h += leg * 0.0032 * (1 - 0.6 * bent) * fold(l * 22 + Math.atan2(lc, lb) * 1.6 + wob * 3.6) * ramp(l, 0.06, 0.16) * ramp(l, 0.76, 0.62) * (0.3 + 0.7 * ramp(wob2, -0.35, 0.35));
    h += leg * 0.006 * fold(l * 118 + Math.sin(Math.atan2(lc, lb) * 2) * 0.9 + wob * 2.6) * ramp(l, 0.66, 0.75) * ramp(l, 0.83, 0.8);
    // Drawn tight over the thigh from the groin when the hip is bent.
    h += leg * 0.0045 * bent * fold((l - lc * 0.8) * 60 + wob * 2) * ramp(l, 0.22, 0.06) * ramp(lb, 0, 0.05);
  }
  if (body > 0) {
    // Crotch: folds fan out from it to the hips.
    const gx = x + 0.004, gy = y - 0.868, gr = Math.hypot(gx, gy), ga = Math.atan2(gy, gx);
    h += body * (0.0034 + 0.004 * bent) * fold(ga * 8 + wob * 1.8) * ramp(gr, 0.02, 0.06) * ramp(gr, 0.2, 0.1) * ramp(Math.abs(z), 0, 0.05);
    // Waist: gathered into the belt, bagging over it.
    const an = Math.atan2(X, z), over = y - BELT[1], under = BELT[0] - y;
    h += body * 0.004 * fold(an * 9 + wob * 2.6 + over * 9) * (over > 0 ? Math.exp(-over / 0.05) : 0) + body * 0.003 * fold(an * 8 + wob * 2) * (under > 0 ? Math.exp(-under / 0.03) : 0);
    h += body * (0.0018 + 0.005 * bent) * fold((y - 1.13) * 62 + wob * 3 + x * 5) * bump(y, 1.13, 0.045) * ramp(z, -0.02, 0.06);
    // From under the arms across chest and back.
    const px = 0.17 - x, py = y - 1.33, pr = Math.hypot(px, py);
    h += body * 0.0034 * fold(Math.atan2(py, px) * 6.5 + wob * 1.8) * ramp(pr, 0.015, 0.05) * ramp(pr, 0.17, 0.08);
    h += body * 0.002 * fold(y * 30 + X * 14 + wob * 3) * ramp(y, 1.08, 1.16) * ramp(y, 1.4, 1.3) * ramp(-z, 0, 0.05);
  }
  if (seams) {
    const groove = (d: number, w = 0.0016) => -0.0016 * Math.exp(-((d / w) ** 2)), flap = (d: number) => 0.0014 * ramp(d, -0.0012, 0.0012);
    // Zip under a flap, side seams, shoulder seam, armhole, pockets, belt edges and buckle, pads at the knees quilted.
    if (z > 0 && y > BELT[1] && body > 0) h += body * (flap(0.02 - Math.abs(X)) + groove(Math.abs(X) - 0.016));
    if (z > 0 && y < BELT[0] && body > 0) h += body * groove(X);
    h += body * groove(z + 0.01) * ramp(x, 0.1, 0.13);
    h += groove(a - 0.03 + 0.15 * c) * ramp(y, 1.2, 1.3) * ramp(-c, 0.1, 0.07);
    for (const e of [BELT[0], BELT[1]]) h += body * groove(y - e, 0.0022) * 1.5;
    if (z > 0 && Math.abs(y - 1.05) < 0.022 && x < 0.034) h += 0.0025 * ramp(Math.max(x - 0.03, Math.abs(y - 1.05) - 0.018), 0.001, -0.001);
    const box = (u: number, v: number, w: number, k: number) => { const q = Math.max(Math.abs(u) - w, Math.abs(v) - k); return flap(-q) + groove(q + 0.006, 0.0012); };
    if (leg > 0.5 && lc > 0.02) h += leg * box(lb - 0.005, l - 0.24, 0.05, 0.075);
    if (leg > 0.5) h += leg * groove(lc > 0 ? lb : 1) * 0.8;
    if (leg > 0.5 && lb > 0.02) { const k = ((l - THIGH_L - 0.004) / 0.082) ** 2 + (lc / 0.052) ** 2; h += leg * (0.003 * ramp(k, 1.04, 0.96) + (k < 1 ? groove(((l * 1000) % 27) / 1000 - 0.0135) : 0)); }
    if (arm > 0.5) h += arm * groove(b > 0 ? 1 : c + 0.0) * 0.6;
  }
  return h;
}

/** Signed distances (m, + inside) of the second colour in the two cuts of the overalls. */
export function panels(X: number, y: number, z: number): [number, number] {
  const x = Math.abs(X), [a, c, b] = armAt(x, y, z), [l, lc, lb] = legAt(x, y, z), arm = a > 0.03 - 0.15 * c && c > -0.1 && y > 0.9, leg = y < 0.93 && !arm;
  const outArm = Math.atan2(Math.abs(b), c) * 0.052, outLeg = Math.atan2(Math.abs(lb), lc) * 0.07;
  // One: shoulders and the outside of the sleeves, a panel down each flank and leg.
  let one: number;
  if (arm) one = Math.min(0.036 - outArm, 0.62 - a);
  else if (leg) one = 0.03 - outLeg;
  else one = Math.max(y - 1.385 - 0.28 * Math.max(0, 0.11 - x) + (z < 0 ? 0.02 : 0), Math.min(0.036 + 0.05 * ramp(y, 1.05, 1.3) - Math.abs(z + 0.005), x - 0.09));
  // Two: from the chest up at a slant, forearms, and below the knee.
  let two: number;
  if (arm) two = Math.max(Math.min(0.13 - a, y - 1.25 - x * 0.35), a - 0.37);
  else if (leg) two = l - THIGH_L - 0.11 - lb * 0.35;
  else two = y - 1.25 - x * 0.35;
  // (The belt is of the second colour in both, the cuffs dark: see dark().)
  if (!arm && !leg) { const b = 0.022 - Math.abs(y - 1.05); one = Math.max(one * ramp(b, 0, -0.012), b); two = Math.max(two, b); }
  return [one, two];
}
/** Parts of the overalls that are of another stuff: knitted cuffs, the buckle. */
export const dark = (X: number, y: number, z: number) => { const a = armAt(Math.abs(X), y, z)[0]; return y > 0.8 && a > 0.545 && Math.abs(X) > 0.4 ? 0.22 : Math.max(Math.abs(X) - 0.03, Math.abs(y - 1.05) - 0.018) < 0 && z > 0 ? 1.25 : 1; };
