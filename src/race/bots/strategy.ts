import { PART, TYRES, type RaceSettings, type TrackWeather, type TyreKind } from '../types';
import type { RaceCar } from '../rivals/RaceCar';
import { repairTime } from '../rivals/harm';
import { CLIFF, tyreGrip, TYRE_SPEC, wearPerMetre, wearScale } from '../tyreModel';
import { Driver } from './Driver';

/** Wear of a lap in this much water: treaded tyres go in no time once the road dries. */
const wearLap = (k: TyreKind, set: RaceSettings, water: number) => wearPerMetre(k, wearScale(set), water) * 5125;

/** What a trip through the lane costs against staying out, s (without repairs). */
const PIT_LOSS = 27;
const DRY: TyreKind[] = ['soft', 'medium', 'hard'];
const bit = (t: TyreKind) => 1 << TYRES.indexOf(t);

/** Lap time against the best tyre for this much water: cornering speed goes with the root of the grip, and half a lap is corners. */
const loss = (kind: TyreKind, wear: number, water: number, lap: number) => (1 / Math.sqrt(Math.max(0.2, tyreGrip(kind, wear, (TYRE_SPEC[kind].lo + TYRE_SPEC[kind].hi) / 2, water, 50))) - 1) * lap * 0.62;

/** The set for the rest of the race: right for the water there will be, and the softest that lasts. */
export function nextTyre(set: RaceSettings, water: number, laps: number, used: number, lap: number): TyreKind {
  const must = set.mustStop && !(used & 24) && DRY.filter((k) => used & bit(k)).length < 2;
  let best: TyreKind = 'medium', cost = Infinity;
  for (const k of TYRES) {
    const lasts = 1 / Math.max(1e-4, wearLap(k, set, water));
    // Worn out before the end means another stop, or a slow finish.
    const wear = Math.min(1, (laps / lasts) * 0.5), over = Math.max(0, laps - lasts * CLIFF);
    let c = laps * loss(k, wear, water, lap) + over * 2.2;
    if (must && DRY.includes(k) && used & bit(k)) c += 30;
    if (c < cost) {
      cost = c;
      best = k;
    }
  }
  return best;
}

/** Whether to come in at the end of this lap, and for what: fills `car.plan` and says so. Asked once a lap, a little before the pit entry. */
export function shouldStop(car: RaceCar, set: RaceSettings, now: TrackWeather, soon: TrackWeather, lapTime: number, dice: number): boolean {
  const e = car.entry, left = set.laps - e.lap - 1, wear = Driver.wear(car), d = car.damage;
  if (left < 1) return false;
  const water = now.line * 0.4 + soon.line * 0.6, kind = nextTyre(set, water, left, e.used, lapTime);
  const pick = () => {
    car.plan.tyre = kind;
    car.plan.repair = repairTime(d) > 0;
    return true;
  };
  const fix = repairTime(d);
  const slow = (0.22 * Math.max(d.front, 0.8 * d.rear) * 0.5 + (d.engine > 0.15 ? d.engine * 0.3 : 0) + (d.lost & (PART.frontWing | PART.rearWing) ? 0.05 : 0)) * lapTime;
  if (slow * left > PIT_LOSS + fix) return pick();
  // Tyres: what this set loses against a fresh one over the laps left, with the wear still to come.
  const so = e.tyreAge > 0.5 ? wear / Math.max(1, e.tyreAge + 1) : 0, per = TYRE_SPEC[e.tyre].dry > 0 ? Math.max(so, wearLap(e.tyre, set, soon.line)) : so, end = Math.min(1, wear + per * left);
  const mine = (loss(e.tyre, wear, water, lapTime) + loss(e.tyre, end, water, lapTime)) / 2, theirs = loss(kind, 0.25, water, lapTime);
  if ((mine - theirs) * left > PIT_LOSS + 2 + dice * 4) return pick();
  if (wear + per > (left > 1 ? 0.86 : 1.1)) return pick();
  // The stop everyone has to make: when the first set is well used, and not on the last lap.
  if (set.mustStop && set.laps >= 5 && (!e.stops || (!(e.used & 24) && DRY.filter((k) => e.used & bit(k)).length < 2))) {
    if (wear > 0.42 + dice * 0.2 || left <= 1 || e.lap + 1 >= set.laps * (0.4 + dice * 0.35)) return pick();
  }
  return false;
}
