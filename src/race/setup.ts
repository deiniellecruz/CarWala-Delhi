/** Race-spec cars: every vehicle in the catalogue, fully upgraded, set up for the circuit. */
import type { CarDef } from '../cars/catalog';
import { applyCar, type OwnedCar } from '../cars/upgrades';
import type { RaceExtra, SimBridge } from '../sim/SimBridge';
import type { TyreKind } from './types';

/** Every part at its best, stock look in the chosen paint. No nitro in races. */
export function raceCar(def: CarDef, paint: number): { owned: OwnedCar } {
  return {
    owned: {
      upgrades: { engine: 3, turbo: 2, nitro: 0, gearbox: 2, suspension: 3, brakes: 3, tires: 3, weight: 3 },
// (As CarModel's defaultLook, which would bring three.js into the headless checks.)
      look: {
        color: paint, finish: def.model === 'gunTruck' ? 'matte' : def.price > 35000 ? 'metallic' : 'gloss', rim: 0, rimColor: def.model === 'gunTruck' ? 0x2e331c : 0xc8ccd2, spoiler: 0, ride: 0,
        underglow: -1, tint: 0.4, stripes: def.model === 'f1' ? 1 : 0, stripeColor: 0xffffff, plate: 'DL 3C AB 1234', bumper: 0, skirts: 0, horn: 0,
      },
      compound: -1,
      damage: 0,
    },
  };
}

export type RaceClass = 'f1' | 'car' | 'bike' | 'heavy';

export function classOf(def: CarDef): RaceClass {
  if (def.model === 'f1') return 'f1';
  if (def.style === 'bike' || def.style === 'auto') return 'bike';
  return def.model === 'tank' || def.model === 'gunTruck' || (def.kerb ?? 0) > 3000 ? 'heavy' : 'car';
}

/** What the circuit changes on a car beyond its upgrades. */
export interface RaceTune extends Partial<Record<RaceExtra, number>> {
  /** Average speed of a good lap, m/s: tyres warm and wear in proportion to it. */
  pace: number;
  /** Sim parameters for the race (keys as in params.rs, without the garage's limits). */
  params?: Record<string, number>;
  /** Forward gear ratios. */
  gears?: number[];
}

/** By vehicle id: average speed of a good lap, m/s (measured with scripts/race-physics-check.ts --table). */
const PACE: Record<string, number> = {
  aandhi: 41.9, arjun: 36.8, armado: 35.5, badshah: 41, beast: 44.1, bijli: 43, chhotu: 38.9, creta: 42.9, dabba: 35.8, dzire: 40.6, ertiga: 39.8,
  fortuner: 38.9, kitsune: 43.2, nexon: 40.5, raftaar: 47.9, shera: 40, thar: 39.6, toofan: 45.4, wagonr: 39.7, f1: 55.1, bullet: 33.3, tuktuk: 29.4,
};
/** How much its tyres heat (and with it wear) against the model, so that they all work at the same temperature on a good lap. */
const HEAT: Record<string, number> = { f1: 0.5, arjun: 1.8, armado: 1.7, beast: 1.35, dabba: 1.7, fortuner: 1.45, shera: 1.35, chhotu: 1.15, bullet: 1.5, tuktuk: 1.6, thar: 1.15, badshah: 1.1 };

/** Grip of a road car made ready for the circuit, times its own. */
const GRIP = 1.14;

/** An open-wheel racer: real wings, short gears up to 340 km/h, brakes for 5 g. */
const F1: Omit<RaceTune, 'pace'> = {
  params: { grip: 1.5, rear_grip: 1.08, mass: 770, downforce: 8.6, drag: 1.45, brake: 34000, brake_bias: 0.56, spring_f: 130000, spring_r: 120000, arb_f: 40000, arb_r: 26000, damp_bump: 4200, damp_rebound: 6000, final_drive: 3.6, max_steer: 24, hs_steer: 0.5, steer_rate: 3.4, esc: 0 },
  gears: [3.3, 2.6, 2.12, 1.76, 1.49, 1.28, 1.12, 1],
  aeroFront: 0.445,
  comZ: -0.29,
  openWheels: 1,
  fuel: 30,
};

export function raceTune(def: CarDef): RaceTune {
  const pace = PACE[def.id] ?? 38, heat = HEAT[def.id] ?? 1, kind = classOf(def);
  if (kind === 'f1') return { pace, heat, ...F1 };
  if (def.style === 'bike') return { pace, heat, leanMax: 0.86, fuel: 4, params: { torque: 92, final_drive: 3.95, drag: 0.46, rear_grip: 1.12 } };
  // A race motor and a lower seat: at its own 60 km/h a lap would take five minutes.
  if (def.style === 'auto') return { pace, heat, fuel: 5, params: { torque: 95, final_drive: 2.9, drag: 0.85, com_y: -0.16, max_steer: 32, brake: 1100 } };
  // (An electric motor in one gear would push the small hatch to 360 km/h.)
  return { pace, heat, fuel: kind === 'heavy' ? 40 : 15, params: def.id === 'bijli' ? { drag: 0.98 } : {} };
}

/**
 * Puts a vehicle on the grid: its body, all upgrades, the circuit's set-up and a fresh set of tyres. `sim`: the player's
 * car (game.sim) or another one in the same physics (`sim.addCar()`).
 */
export function fitRaceCar(sim: SimBridge, def: CarDef, paint: number, tyre: TyreKind, wearScale: number): OwnedCar {
  const { owned } = raceCar(def, paint);
  applyCar(sim, def, owned, 0);
  sim.setConditions(def.power ?? 1, 0);
  const tune = raceTune(def), kind = classOf(def);
  // Slicks and a lower car hold the road better than anything the garage sells. (An F1 car has its own.)
  if (kind === 'car' || kind === 'heavy') tune.params = { grip: sim.getParam(sim.paramIndex('grip')) * GRIP, ...tune.params };
  sim.setRaceTune(tune);
  sim.setRaceTyres(tyre, wearScale);
  return owned;
}
