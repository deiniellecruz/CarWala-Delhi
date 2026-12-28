import type { WaterMap } from './WaterMap';

/** On foot people go in up to the shins; deeper than this (m) they stop at the bank. */
const PADDLE = 0.28;
/** Anyone higher than this above the flat ground is on a bridge, not in the water below it. */
const BRIDGE = 0.9;
/** The deepest anyone stands in it: chest high, from there on they swim. */
const CHEST = 1.12;

/**
 * Water, as everybody but the player's own car meets it (that one is in game/Wading.ts): people, traffic, gangs,
 * rivals and animals. The ground they move on is flat everywhere, water included, so
 *
 *  - whoever walks asks `stops` before each step and stays on the bank;
 *  - whoever is in it anyway is drawn `person` or `vehicle` metres lower, and the water sheet hides the rest;
 *  - vehicles are slowed by `drag`.
 *
 * One per city, at `RoadGraph.shallows`. There is no water until `map` is set (it is built after loading), and
 * all of it costs one table lookup for those with no water within some 256 m.
 */
export class Shallows {
  map: WaterMap | null = null;
  /** Something fell in at (x, z): 0..1, from a person to a bus at speed. */
  onSplash: ((x: number, z: number, power: number) => void) | null = null;

  /** Metres of water at a point, for someone at height `y`. */
  depth(x: number, z: number, y = 0) {
    const m = this.map;
    return !m || y > BRIDGE || !m.wide(x, z) ? 0 : m.depth(x, z);
  }

  /** Whether someone on foot won't take this step: too deep, and no way out of it. */
  stops(x: number, z: number, mx: number, mz: number, y = 0) {
    const d = this.depth(x + mx, z + mz, y);
    return d > PADDLE && d >= this.depth(x, z, y);
  }

  /** How far below the flat ground a person is drawn. `up`: 1 on his feet .. 0 lying (he floats on his back). */
  person(x: number, z: number, y: number, up: number, size: number) {
    const d = this.depth(x, z, y);
    return d <= 0 ? 0 : Math.min(d, (0.16 + (CHEST - 0.16) * up) * size);
  }

  /** The same for a vehicle or an animal that is `half` × 2 high: it floats with its windows above the water, and bobs. */
  vehicle(x: number, z: number, y: number, half: number) {
    const d = this.depth(x, z, y);
    return d <= 0 ? 0 : Math.min(d, half * 0.78 + Math.sin(performance.now() * 0.0031 + x) * 0.025);
  }

  /** What water `d` m deep takes off a vehicle at `v` m/s (m/s²): nothing at a crawl, a wall at speed. */
  drag(d: number, v: number) {
    return Math.min(1, d / 0.6) * Math.min(16, 0.5 * v + 0.06 * v * v);
  }
}
