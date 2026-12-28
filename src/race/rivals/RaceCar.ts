import type { CarDef } from '../../cars/catalog';
import { newFrame, type CarFrame } from '../link/types';
import type { Driver } from '../bots/Driver';
import type { Entry, Sight } from '../rules';
import type { RaceClass } from '../setup';
import { noDamage, type Damage, type PitPlan, type Racer } from '../types';
import type { CarSim, SimBridge } from '../../sim/SimBridge';
import type { Ground } from '../../circuit/Track';

/** Where a car is with its stop. `call`: it means to come in; `lane`: on its way to the box; `box`: worked on; `out`: on its way out. */
export interface PitStop {
  stage: 'none' | 'lane' | 'box' | 'out';
  /** Means to stop (a bot's decision; the player's by driving in). */
  call: boolean;
  /** Its box, 0..9, and where that is along the lane. */
  box: number;
  boxU: number;
  /** Metres along the lane, NaN when not in it, and off its middle. */
  u: number;
  d: number;
  /** Seconds left of the work, and in all. */
  left: number;
  total: number;
  /** The work is done; waiting for a gap. */
  hold: number;
  served: boolean;
}

/** One car of the race, whoever drives it. */
export interface RaceCar {
  id: number;
  racer: Racer;
  def: CarDef;
  cls: RaceClass;
  mass: number;
  sim: SimBridge | CarSim;
  /** Its index in the physics (0: the player's own). */
  index: number;
  /** Driven here (own car, or a bot this game runs); otherwise it follows what comes over the wire. */
  local: boolean;
  driver: Driver;
  /** The driver steers; otherwise a person's hands do. */
  auto: boolean;
  entry: Entry;
  sight: Sight;
  damage: Damage;
  plan: PitPlan;
  stop: PitStop;
  frame: CarFrame;

  x: number;
  y: number;
  z: number;
  /** Unit heading in the ground plane, and the body's own up. */
  fx: number;
  fz: number;
  up: number;
  vx: number;
  vz: number;
  speed: number;
  /** On the lap: metres along it, off its middle (+ left), and speed along it. */
  s: number;
  d: number;
  along: number;
  on: Ground;
  /** Average grip of its tyres now, smoothed. */
  grip: number;
  /** Per wheel, FL FR RL RR: wear 0..1 and surface °C, for the pictures. */
  readonly wear: Float32Array;
  /** How fast each wheel turns, rad/s. */
  readonly omega: Float32Array;
  readonly heat: Float32Array;
  /** Tow it gets from cars ahead, 0..1. */
  tow: number;
  water: number;

  /** Seconds until it is put back on the track; 0: not asked for. */
  resetIn: number;
  /** Seconds it stays see-through. */
  ghost: number;
  seeThrough: boolean;
  /** Seconds it has been lying on its roof, or going nowhere. */
  roof: number;
  stuck: number;
  /** Seconds the player has been standing off the road (in the gravel): the reset key works at once after a few. */
  bogged: number;
  /** Seconds since it retired; `gone`: taken away. */
  outFor: number;
  gone: boolean;
  /** Fire: seconds it has burned. */
  burn: number;
  limiter: boolean;
  /** Blow being added up over its few steps: velocity change (m/s) and where on the car (its own axes). */
  blow: number;
  /** The impulses of it, summed (N·s, world). */
  readonly blowJ: [number, number, number];
  blowT: number;
  blowX: number;
  blowZ: number;
  blowBy: number;
  /** World: where, and which way it pushed. */
  blowAt: [number, number, number];
  blowDir: [number, number, number];
  hitAgo: number;
}

export function newRaceCar(o: Pick<RaceCar, 'id' | 'racer' | 'def' | 'cls' | 'mass' | 'sim' | 'index' | 'local' | 'driver' | 'auto' | 'entry'>, box: number, boxU: number): RaceCar {
  return {
    ...o,
    sight: { s: 0, v: 0, off: false, inTheWay: true, pit: false, speed: 0 }, damage: noDamage(), plan: { tyre: o.racer.tyre, repair: true },
    stop: { stage: 'none', call: false, box, boxU, u: NaN, d: 0, left: 0, total: 0, hold: 0, served: false },
    frame: newFrame(), x: 0, y: 0, z: 0, fx: 0, fz: 1, up: 1, vx: 0, vz: 0, speed: 0, s: 0, d: 0, along: 0, on: 'track', grip: 1, wear: new Float32Array(4), omega: new Float32Array(4), heat: new Float32Array(4), tow: 0, water: 0,
    resetIn: 0, ghost: 0, seeThrough: false, roof: 0, stuck: 0, bogged: 0, outFor: 0, gone: false, burn: 0, limiter: false,
    blow: 0, blowJ: [0, 0, 0], blowT: 0, blowX: 0, blowZ: 0, blowBy: -1, blowAt: [0, 0, 0], blowDir: [0, 0, 0], hitAgo: 99,
  };
}
