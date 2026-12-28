import type { RaceClass } from '../setup';
import { PART, type Damage, type RaceSettings } from '../types';

/**
 * What a blow does to a car. Pure: `dv` is how much its speed changed (m/s), `lx`/`lz` where it was hit as a share of
 * half its width (+ left) and half its length (+ front). A road car crumples from about 3 m/s; from 14 (a wall
 * at 50 km/h) things break off; past 24 there is not much left. An F1 car is stiff but its wings stand out.
 * Nothing takes a car out of the race: at the worst it is slow and hard to hold, wheels and tyres stay on.
 */
export interface Harm {
  /** PART bits that came off just now. */
  lost: number;
  fire: boolean;
}

/** How much a vehicle takes: the speed change that ruins the side it lands on. */
const TOUGH: Record<RaceClass, number> = { f1: 21, car: 23, bike: 30, heavy: 38 };
const out: Harm = { lost: 0, fire: false };

/**
 * Two cars in one crash share it: both are hurt as by the mean of what each of them felt, whoever drives and whoever is
 * the lighter. Only trucks and the tank keep their weight's advantage. `dv` and `mass` are one's own.
 */
export function shared(dv: number, cls: RaceClass, mass: number, by: { cls: RaceClass; mass: number }): number {
  if (cls === 'heavy' || by.cls === 'heavy') return dv;
  return dv * (1 + mass / by.mass) * 0.5 * (TOUGH[cls] / ((TOUGH[cls] + TOUGH[by.cls]) / 2));
}

export function harm(d: Damage, cls: RaceClass, mode: RaceSettings['damage'], dv: number, lx: number, lz: number, dice: () => number): Harm {
  out.lost = 0;
  out.fire = false;
  const x = dv / TOUGH[cls];
  if (dv < 1.6) return out;
  const light = mode !== 'full', most = light ? 0.6 : 1;
  // Which sides take it: a corner hit goes to two.
  const n = Math.hypot(lx, lz) || 1, ax = Math.abs(lx) / n, az = Math.abs(lz) / n, bend = 1.15 * x ** 1.25;
  if (lz > 0) d.front = Math.min(most, d.front + bend * az);
  else d.rear = Math.min(most, d.rear + bend * az);
  if (lx > 0) d.left = Math.min(most, d.left + bend * ax);
  else d.right = Math.min(most, d.right + bend * ax);
  // (The same at either end: whoever is run into loses as much as whoever did it.)
  const deep = 0.6;
  if (x > 0.28) d.engine = Math.min(light ? 0.4 : 1, d.engine + deep * (x - 0.28) ** 1.1);

  // Parts work loose with the damage of their side, or go at once in a big one.
  const drop = (bit: number, has: number, at: number) => {
    if (!(d.lost & bit) && has > at) {
      d.lost |= bit;
      out.lost |= bit;
    }
  };
  if (cls === 'f1') {
    drop(PART.frontWing, d.front, 0.2);
    drop(PART.rearWing, d.rear, 0.32);
  } else if (cls === 'car') {
    drop(PART.bumperF, d.front, 0.3);
    drop(PART.bonnet, d.front, 0.58);
    drop(PART.bumperR, d.rear, 0.32);
    drop(PART.doorL, d.left, 0.62);
    drop(PART.doorR, d.right, 0.62);
  }
  if (cls !== 'bike') {
    drop(PART.mirrorL, d.left, 0.14);
    drop(PART.mirrorR, d.right, 0.14);
  }
  // (A sick engine only catches fire in another real knock.)
  if (!light && !d.fire && ((x > 0.85 && dice() < 0.45) || (d.engine >= 1 && x > 0.28 && dice() < 0.5))) out.fire = d.fire = true;
  return out;
}

/** Seconds of repairs in the pits, up to 8. */
export function repairTime(d: Damage) {
  const worst = Math.max(d.front, d.rear, d.left, d.right), sum = d.front + d.rear + 0.5 * (d.left + d.right) + 1.4 * d.engine;
  const wings = d.lost & (PART.frontWing | PART.rearWing) ? 1.5 : 0;
  return worst < 0.06 && !wings && d.engine < 0.03 ? 0 : Math.min(8, 1 + sum * 2.6 + wings);
}

export function mend(d: Damage) {
  d.front = d.rear = d.left = d.right = d.engine = d.lost = 0;
  d.fire = false;
}
