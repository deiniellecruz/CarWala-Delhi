/**
 * Race tyres in numbers: what each compound grips, how it warms, wears, copes with water.
 *
 * The same model as `crates/carwala-sim/src/race.rs` (which the cars drive on), for the bots, the HUD and the menu.
 * `scripts/race-physics-check.ts` compares the two over the whole range, so change both or it says so.
 *
 * Where the numbers come from: Pirelli's working ranges (hardest about 110-140 °C, softest 85-115 °C at the tread; moved
 * a little cooler here so that a tyre is ready within a lap), a second or so a lap between neighbouring compounds, and
 * treads that clear about 65-85 l/s (wet) and 30 l/s (inter) at 300 km/h. What a tyre can't clear it floats on.
 */
import type { RaceSettings, TyreKind } from './types';

export interface TyreSpec {
  /** Best grip against a medium's, on a dry track, warm and new. */
  mu: number;
  /** Good temperature window, °C. */
  lo: number;
  hi: number;
  /** How readily it warms from sliding. */
  heat: number;
  /** Laps of the circuit (5125 m) until it falls off its cliff at the real wear rate, driven as in a race. */
  life: number;
  /** Fitted at this temperature (blankets), °C. */
  start: number;
  /** Millimetres of standing water a new tread clears at 300 km/h (more when slower). */
  clears: number;
  /** Water it is made for, mm: from, to. Slicks: up to `flood` it is still quicker than an inter. */
  dry: number;
  flood: number;
  /** Grip left at the depths in WATER_AT, mm. */
  wet: readonly number[];
}

/** Depths of water the `wet` rows are given at, mm. */
export const WATER_AT = [0, 0.1, 0.2, 0.3, 0.6, 1, 1.5, 2.5, 4] as const;
const SLICK = [1, 0.9, 0.79, 0.7, 0.58, 0.51, 0.46, 0.4, 0.35] as const;

export const TYRE_SPEC: Record<TyreKind, TyreSpec> = {
  soft: { mu: 1.035, lo: 82, hi: 112, heat: 1.12, life: 13, start: 75, clears: 0.1, dry: 0, flood: 0.17, wet: SLICK },
  medium: { mu: 1, lo: 88, hi: 120, heat: 1.04, life: 20.4, start: 75, clears: 0.1, dry: 0, flood: 0.17, wet: SLICK },
  hard: { mu: 0.955, lo: 90, hi: 130, heat: 0.98, life: 31.6, start: 75, clears: 0.1, dry: 0, flood: 0.17, wet: SLICK },
  inter: { mu: 1, lo: 45, hi: 82, heat: 1.05, life: 24, start: 55, clears: 1.1, dry: 0.17, flood: 1.4, wet: [0.93, 0.87, 0.835, 0.81, 0.785, 0.765, 0.73, 0.63, 0.52] },
  wet: { mu: 1, lo: 35, hi: 72, heat: 1.05, life: 30, start: 40, clears: 2.9, dry: 1.4, flood: 4, wet: [0.87, 0.82, 0.79, 0.775, 0.755, 0.745, 0.735, 0.71, 0.67] },
};

/** Wear at which grip starts to fall off. */
export const CLIFF = 0.7;
const LAP = 5125;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The temperature that decides grip and wear: the tread and the body under it. */
export const tyreTemp = (surface: number, core: number) => 0.4 * surface + 0.6 * core;

function tempGrip(t: TyreSpec, temp: number) {
  if (temp < t.lo) return 1 - 0.2 * Math.min(1.25, (t.lo - temp) / 60);
  return temp > t.hi ? 1 - 0.16 * Math.min(1.5, (temp - t.hi) / 50) : 1;
}

function wearGrip(wear: number) {
  if (wear <= CLIFF) return 1 - (0.05 * wear) / CLIFF;
  const x = Math.min(1, (wear - CLIFF) / (1 - CLIFF));
  return 0.95 - 0.32 * x * Math.sqrt(x);
}

/** 0 rolls on the road .. 1 rides on the water, at `v` m/s. */
export function aquaplaning(kind: TyreKind, wear: number, water: number, v: number) {
  if (water <= 0 || v <= 8) return 0;
  const clears = (TYRE_SPEC[kind].clears * (1 - 0.7 * wear) * 83.3) / v;
  return clamp01((water - clears) / 1.6) * clamp01((v - 8) / 30);
}

/**
 * Grip as a share of a new, warm medium's on a dry track. `temp` °C (see tyreTemp), `water` mm on the road, `v` m/s
 * (for aquaplaning; leave it out for the plain effect of a wet road).
 */
export function tyreGrip(kind: TyreKind, wear: number, temp: number, water: number, v = 0): number {
  const t = TYRE_SPEC[kind];
  let i = 1;
  while (i < WATER_AT.length - 1 && water > WATER_AT[i]) i++;
  const k = clamp01((water - WATER_AT[i - 1]) / (WATER_AT[i] - WATER_AT[i - 1]));
  const wet = t.wet[i - 1] + (t.wet[i] - t.wet[i - 1]) * k;
  return t.mu * wet * tempGrip(t, temp) * wearGrip(wear) * (1 - 0.8 * aquaplaning(kind, wear, water, v));
}

/** Extra wear of a treaded tyre on a road too dry for it. */
const dryWear = (kind: TyreKind, water: number) => (kind === 'inter' ? 1 + 5 * clamp01(1 - water / 0.17) : kind === 'wet' ? 1 + 6 * clamp01(1 - water / 0.4) : 1);

/** Wear (0..1 is a whole tyre) per metre at race pace. `push`: 1 as the bots drive, 0.7 nursing it, 1.5 sliding about. */
export function wearPerMetre(kind: TyreKind, wearScale = 1, water = 0, push = 1): number {
  return (wearScale * CLIFF * (0.35 + 0.65 * push) * dryWear(kind, water)) / (TYRE_SPEC[kind].life * LAP);
}

/** The `wearScale` for `sim.setRaceTyres`: auto makes a soft last about 35% of a race, a medium 55%, a hard 85%. */
export function wearScale(s: Pick<RaceSettings, 'wear' | 'laps'>): number {
  if (s.wear === 'off') return 0;
  if (s.wear === 'real') return 1;
  // Short races: a soft gets to the end just past its best.
  // Five laps: a stop costs a quarter of a lap, so even a hard has to fade before the end to make it a question.
  return TYRE_SPEC.soft.life / ((s.laps > 5 ? 0.35 : s.laps === 5 ? 0.232 : 0.93) * s.laps);
}

/** Laps until its grip falls off, with normal driving on a track it is made for (Infinity with wear off). */
export function tyreLaps(kind: TyreKind, s: Pick<RaceSettings, 'wear' | 'laps'>, trackLength = LAP): number {
  const t = TYRE_SPEC[kind], w = wearPerMetre(kind, wearScale(s), t.dry > 0 ? (t.dry + t.flood) / 2 : 0);
  return w > 0 ? CLIFF / (w * trackLength) : Infinity;
}

/** Seconds a lap slower than a soft, new and warm, on a dry track (about: a car as quick as 95 s a lap). */
export const tyrePace = (kind: TyreKind): number => Math.round((TYRE_SPEC.soft.mu / (TYRE_SPEC[kind].mu * TYRE_SPEC[kind].wet[0]) - 1) * 95 * 0.42 * 10) / 10;

/** One tyre's state, for cars that are not in the physics. */
export interface TyreState {
  wear: number;
  surface: number;
  core: number;
}
export const newTyre = (kind: TyreKind): TyreState => ({ wear: 0, surface: TYRE_SPEC[kind].start, core: TYRE_SPEC[kind].start });

/** What a tyre goes through. Fill one and reuse it. */
export interface TyreUse {
  /** Speed, m/s, and the vehicle's usual lap average (raceTune(def).pace). */
  v: number;
  pace: number;
  /** Work of sliding: force over the wheel's resting load × the speed it slides over the road at, m/s. A good lap averages 0.05 × v. */
  work: number;
  /** Load over the resting load. */
  load: number;
  water: number;
  track: number;
  air: number;
  wearScale: number;
}

/** The average sliding work per m/s of speed in a racing lap (what `life` is worth at). */
const WORK = 0.05;

/** Moves a tyre on by `dt` seconds, the same way as the physics does. */
export function tyreStep(kind: TyreKind, s: TyreState, u: TyreUse, dt: number): void {
  const t = TYRE_SPEC[kind], vr = Math.min(3, u.v / u.pace), wet = clamp01(u.water / 0.6);
  // A big slide heats it less than in proportion: the sliding rubber leaves with its heat, and hot rubber sheds more of it.
  const q = u.work / u.pace, slide = q / (1 + 1.2 * q);
  const shedS = 1 + Math.max(0, s.surface - 95) / 60, shedC = 1 + Math.max(0, s.core - 95) / 60;
  const ds = slide * 90 * t.heat + (s.core - s.surface) * 0.16 - ((s.surface - u.track) * 0.035 * vr + (s.surface - u.air) * (0.012 + 0.045 * vr)) * shedS - (s.surface - u.air) * 0.13 * wet * vr;
  const dc = (s.surface - s.core) * 0.05 + vr * u.load * 0.72 * t.heat - (s.core - u.air) * 0.006 * shedC;
  s.surface = Math.min(260, s.surface + ds * dt);
  s.core = Math.min(200, s.core + dc * dt);
  const temp = tyreTemp(s.surface, s.core);
  // Overheated rubber blisters, cold rubber grains.
  const hot = temp > t.hi ? 1 + Math.min(2, (temp - t.hi) / 22) : temp < t.lo - 15 ? 1.25 : 1;
  const p = u.v > 1 ? u.work / (u.v * WORK) : 0, push = (1.35 * p) / (1 + 0.35 * p);
  s.wear = Math.min(1, s.wear + wearPerMetre(kind, u.wearScale, u.water, push) * hot * u.v * dt);
}
